import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getConfig } from "./config";
import { getDb, getPool } from "./db";
import { workspaceMembers, workspaces } from "./db/schema";
import { AppError, missing } from "./errors";

function createAuth() {
  const config = getConfig();
  return betterAuth({
    appName: "Cognelle",
    database: getPool(),
    baseURL: config.BETTER_AUTH_URL,
    secret: config.BETTER_AUTH_SECRET,
    emailAndPassword: {
      enabled: true,
      disableSignUp: !config.COGNELLE_PUBLIC_SIGNUP,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email" || !config.COGNELLE_PUBLIC_SIGNUP) return;
        const name = z.string().trim().min(1).max(100).safeParse(ctx.body?.name);
        if (!name.success) throw new APIError("BAD_REQUEST", { message: "Enter a name of 1–100 characters." });
        return { context: { body: { ...ctx.body, name: name.data } } };
      }),
    },
    advanced: {
      database: { generateId: "uuid" },
      useSecureCookies: new URL(config.BETTER_AUTH_URL).protocol === "https:",
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 80,
      customRules: {
        "/sign-up/email": { window: 60, max: 5 },
        ...(config.RAG_PROVIDER === "test" && { "/sign-in/email": { window: 60, max: 30 } }),
      },
    },
    telemetry: { enabled: false },
  });
}

let instance: ReturnType<typeof createAuth> | undefined;
export function getAuth() {
  instance ??= createAuth();
  return instance;
}

export async function requireSession(headers: Headers) {
  const session = await getAuth().api.getSession({ headers });
  if (!session) throw new AppError("UNAUTHENTICATED", "Sign in to continue.", 401);
  return session;
}

export async function requireWorkspace(headers: Headers, workspaceId: string) {
  const { user } = await requireSession(headers);
  if (!z.uuid().safeParse(workspaceId).success) throw missing("Workspace");
  const [row] = await getDb().select({ workspace: workspaces, role: workspaceMembers.role })
    .from(workspaces)
    .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(and(eq(workspaces.id, workspaceId), eq(workspaceMembers.userId, user.id)))
    .limit(1);
  if (!row) throw missing("Workspace");
  return { user, ...row };
}

export async function ensurePersonalWorkspace(headers: Headers) {
  const { user } = await requireSession(headers);
  const workspace = await getDb().transaction(async (tx) => {
    const [created] = await tx.insert(workspaces)
      .values({ name: "Personal Workspace", ownerId: user.id })
      .onConflictDoNothing({ target: workspaces.ownerId })
      .returning();
    const result = created ?? (await tx.select().from(workspaces).where(eq(workspaces.ownerId, user.id)).limit(1))[0];
    if (!result) throw missing("Workspace");
    await tx.insert(workspaceMembers).values({
      workspaceId: result.id,
      userId: user.id,
      role: "owner",
    }).onConflictDoNothing();
    return result;
  });
  return { user, workspace, role: "owner" as const };
}

export async function renameWorkspace(workspaceId: string, name: string) {
  const [updated] = await getDb().update(workspaces).set({ name }).where(eq(workspaces.id, workspaceId)).returning();
  if (!updated) throw missing("Workspace");
  return updated;
}

export function assertMutationOrigin(request: Request) {
  const { BETTER_AUTH_URL } = getConfig();
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== new URL(BETTER_AUTH_URL).origin)) {
    throw new AppError("INVALID_ORIGIN", "This request came from an unexpected site.", 403);
  }
}
