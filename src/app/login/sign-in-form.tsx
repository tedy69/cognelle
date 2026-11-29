"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

const authClient = createAuthClient();
const subscribe = () => () => {};

export function SignInForm() {
  const router = useRouter();
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const result = await authClient.signIn.email({
        email: String(data.get("email")).trim(),
        password: String(data.get("password")),
      });
      if (result.error) {
        setError(result.error.status === 429 ? "Too many attempts. Try again in a minute." : "Check your email and password and try again.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Cognelle could not sign you in. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} aria-busy={pending}>
      <label className="field">Email<input name="email" type="email" autoComplete="username" autoCapitalize="none" required /></label>
      <label className="field">Password<input name="password" type="password" autoComplete="current-password" required /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button type="submit" variant="default" disabled={!hydrated || pending}>{pending ? "Signing in…" : "Sign in"}</Button>
    </form>
  );
}
