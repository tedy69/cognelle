"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorText, json, request } from "./client-api";
import { readTheme, setTheme, type Theme } from "./theme";
import type { WorkspaceSettings } from "@/lib/contracts";

const themes = { system: "System", light: "Light", dark: "Dark" } satisfies Record<Theme, string>;

export default function SettingsView({
  api, settings, error, onReload, onSaved,
}: {
  api: (path: string) => string;
  settings?: WorkspaceSettings;
  error?: string;
  onReload: () => void;
  onSaved: (name: string) => void;
}) {
  const router = useRouter();
  const [theme, changeTheme] = useState(() => typeof window === "undefined" ? "system" : readTheme());
  const [nameDraft, setNameDraft] = useState<string>();
  const [pending, setPending] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const name = nameDraft ?? settings?.workspace.name ?? "";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || pending) return;
    setPending(true);
    setActionError("");
    setNotice("");
    try {
      const updated = await request<WorkspaceSettings>(api("/api/workspace"), json("PATCH", { name }));
      setNameDraft(updated.workspace.name);
      onSaved(updated.workspace.name);
      onReload();
      setNotice("Workspace name saved.");
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    setActionError("");
    try {
      await request("/api/auth/sign-out", json("POST", {}));
      router.replace("/login");
      router.refresh();
    } catch (error) {
      setActionError(errorText(error));
      setSigningOut(false);
    }
  }

  return (
    <section className="view settings-view">
      <header className="view-heading"><div><h1>Settings</h1><p>Manage your account, workspace and appearance.</p></div></header>
      {(error || actionError) && <p className="form-error" role="alert">{actionError || error}
        {error && <button className="button-text" onClick={onReload}>Try again</button>}
      </p>}
      {notice && <p className="metadata settings-notice" role="status">{notice}</p>}
      {settings ? <>
        <section className="settings-section">
          <h2>Account</h2>
          <div className="settings-group">
            <div className="settings-row"><div><strong>{settings.user.name}</strong><p className="metadata">{settings.user.email}</p></div>
              <Button variant="ghost" onClick={() => void signOut()} disabled={signingOut}><LogOut /> {signingOut ? "Signing out…" : "Sign out"}</Button>
            </div>
          </div>
        </section>
        <section className="settings-section">
          <h2>Workspace</h2>
          <form className="settings-group settings-row" onSubmit={save}>
            <label className="field">Workspace name
              <input required disabled={settings.role !== "owner"} value={name} maxLength={80} onChange={({ target }) => setNameDraft(target.value)} />
            </label>
            {settings.role === "owner" && <Button type="submit" disabled={pending || !name.trim() || name.trim() === settings.workspace.name}>
              {pending ? "Saving…" : "Save changes"}
            </Button>}
          </form>
        </section>
      </> : !error ? <div className="skeleton" aria-label="Loading settings" /> : null}
      <section className="settings-section">
        <h2>Appearance</h2>
        <fieldset className="settings-group settings-row">
          <legend className="sr-only">Appearance</legend>
          <p>Color theme</p>
          <div className="segmented" role="radiogroup" aria-label="Appearance" suppressHydrationWarning>
            {(Object.keys(themes) as Theme[]).map((id) => (
              <label key={id}><input type="radio" name="theme" checked={theme === id} onChange={() => { setTheme(id); changeTheme(id); }} />
                <span>{themes[id]}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>
      {settings && <>
        <section className="settings-section">
          <h2>Intelligence</h2>
          <dl className="settings-group">
            <div className="settings-row"><dt>Provider</dt><dd>{settings.intelligence.provider === "gemini" ? "Google Gemini" : "Deterministic test provider"}</dd></div>
            <div className="settings-row"><dt>Configuration</dt><dd>{settings.intelligence.configured ? "Configured" : "API key required"}</dd></div>
            <div className="settings-row"><dt>Answer model</dt><dd>{settings.intelligence.chatModel}</dd></div>
            <div className="settings-row"><dt>Embedding model</dt><dd>{settings.intelligence.embeddingModel} ({settings.intelligence.dimensions} dimensions)</dd></div>
          </dl>
        </section>
        <section className="settings-section">
          <h2>Usage</h2>
          <dl className="settings-group tabular">
            <div className="settings-row"><dt>Messages today</dt><dd>{settings.usage.messagesUsed} / {settings.usage.dailyMessageLimit}</dd></div>
            <div className="settings-row"><dt>Embedding batches today</dt><dd>{settings.usage.embeddingsUsed} / {settings.usage.dailyEmbeddingLimit}</dd></div>
          </dl>
          <p className="metadata">Daily usage resets at 00:00 UTC.</p>
        </section>
        <section className="settings-section">
          <h2>Data handling</h2>
          <div className="settings-group settings-data">
            {settings.intelligence.provider === "gemini" && <p>Google Gemini processes extracted text and queries for embeddings, and selected passages and conversation context for answers.</p>}
            <p>Source files are stored on this Cognelle server. Deleting a document makes its past citations unavailable. Backups may retain deleted files until their configured retention expires.</p>
          </div>
        </section>
      </>}
    </section>
  );
}
