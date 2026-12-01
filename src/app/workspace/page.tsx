import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { privateMetadata } from "@/lib/public-site";
import { ensurePersonalWorkspace } from "@/server/auth";
import { AppError } from "@/server/errors";

export const metadata = { title: "Workspace", ...privateMetadata };

export default async function WorkspaceEntryPage() {
  const access = await ensurePersonalWorkspace(await headers()).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 401) redirect("/login");
    throw error;
  });
  redirect(`/w/${access.workspace.id}/chat`);
}
