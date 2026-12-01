"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

const authClient = createAuthClient();
const subscribe = () => () => {};

export function AccountForm({ creating = false }: { creating?: boolean }) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const failure = creating
    ? "Could not create your account. Check your details or try signing in."
    : "Check your email and password and try again.";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const credentials = {
        email: String(data.get("email")).trim(),
        password: String(data.get("password")),
      };
      const result = creating
        ? await authClient.signUp.email({ ...credentials, name: String(data.get("name")).trim() })
        : await authClient.signIn.email(credentials);
      if (result.error) {
        setError(result.error.status === 429 ? "Too many attempts. Try again in a minute." : failure);
        return;
      }
      router.replace("/workspace");
      router.refresh();
    } catch {
      setError("Could not reach Cognelle. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} aria-busy={pending}>
      {creating && <label className="field">Name<input name="name" autoComplete="name" maxLength={100} required /></label>}
      <label className="field">Email<input name="email" type="email" autoComplete="username" autoCapitalize="none" required /></label>
      <div className="field">
        <label className="field">Password<input name="password" type="password" autoComplete={creating ? "new-password" : "current-password"}
          minLength={creating ? 12 : undefined} maxLength={128} aria-describedby={creating ? "password-help" : undefined} required />
        </label>
        {creating && <span className="metadata" id="password-help">Use at least 12 characters.</span>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button type="submit" variant="default" disabled={!hydrated || pending}>
        {creating ? (pending ? "Creating account…" : "Create account") : (pending ? "Signing in…" : "Sign in")}
      </Button>
    </form>
  );
}
