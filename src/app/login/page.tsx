import type { Metadata } from "next";
import { Brand } from "@/components/workspace/brand";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="sign-in-heading">
        <Brand />
        <div>
          <h1 id="sign-in-heading">Sign in</h1>
          <p>Open your personal knowledge workspace.</p>
        </div>
        <SignInForm />
      </section>
    </main>
  );
}
