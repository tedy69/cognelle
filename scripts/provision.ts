import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { getPool, transaction } from "../src/server/db";

async function main() {
  const result = z.object({
    email: z.email().transform((value) => value.toLowerCase()),
    name: z.string().trim().min(1).max(100),
    password: z.string().min(12).max(128),
  }).safeParse({
    email: process.env.COGNELLE_ACCOUNT_EMAIL,
    name: process.env.COGNELLE_ACCOUNT_NAME,
    password: process.env.COGNELLE_ACCOUNT_PASSWORD,
  });
  if (!result.success) {
    throw new Error("Set COGNELLE_ACCOUNT_EMAIL, COGNELLE_ACCOUNT_NAME, and a 12–128-character COGNELLE_ACCOUNT_PASSWORD.");
  }
  const { email, name, password } = result.data;
  const passwordHash = await hashPassword(password);
  try {
    await transaction(async (client) => {
      const id = randomUUID();
      const user = await client.query(
        'INSERT INTO "user"(id,name,email) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING',
        [id, name, email],
      );
      if (!user.rowCount) throw new Error("An account with this email already exists.");
      await client.query(
        'INSERT INTO "account"(id,"accountId","providerId","userId",password) VALUES ($1,$2,\'credential\',$3,$4)',
        [randomUUID(), id, id, passwordHash],
      );
    });
    console.log("Cognelle account provisioned.");
  } finally {
    await getPool().end();
  }
}

main().catch((error: unknown) => {
  const safeMessage = error instanceof Error && (
    error.message.startsWith("Set COGNELLE_") ||
    error.message === "An account with this email already exists."
  ) ? error.message : "Cognelle account provisioning failed.";
  console.error(safeMessage);
  process.exitCode = 1;
});
