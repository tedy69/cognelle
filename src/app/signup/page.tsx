import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AccountForm } from "@/components/auth/account-form";
import { Brand } from "@/components/workspace/brand";
import { getConfig } from "@/server/config";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage() {
  await connection();
  if (!getConfig().COGNELLE_PUBLIC_SIGNUP) notFound();

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="sign-up-heading">
        <Brand />
        <div>
          <h1 id="sign-up-heading">Create an account</h1>
          <p>Set up a personal workspace and connect your own AI provider.</p>
        </div>
        <AccountForm creating />
        <p className="auth-alternate">Already have an account? <Link className="button-text" href="/login">Sign in</Link></p>
      </section>
    </main>
  );
}
