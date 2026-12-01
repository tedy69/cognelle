import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { AccountForm } from "@/components/auth/account-form";
import { Brand } from "@/components/workspace/brand";
import { privateMetadata } from "@/lib/public-site";
import { getConfig } from "@/server/config";

export const metadata: Metadata = { title: "Sign in", ...privateMetadata };

export default async function SignInPage() {
  await connection();
  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="sign-in-heading">
        <Link href="/" aria-label="About Cognelle"><Brand /></Link>
        <div>
          <h1 id="sign-in-heading">Sign in</h1>
          <p>Open your personal knowledge workspace.</p>
        </div>
        <AccountForm />
        {getConfig().COGNELLE_PUBLIC_SIGNUP && (
          <p className="auth-alternate">New to Cognelle? <Link className="button-text" href="/signup">Create an account</Link></p>
        )}
      </section>
    </main>
  );
}
