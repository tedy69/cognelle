"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { EmbeddingSettings } from "@/components/providers/embedding-settings";
import { ModelSettings } from "@/components/providers/model-settings";
import { unavailableModelReason } from "@/components/providers/provider-labels";
import { ProviderSettings } from "@/components/providers/provider-settings";
import { errorText, json, request } from "./client-api";
import { settingsSections, type SettingsSection } from "./settings-sections";
import { readGlass, readMotion, readTheme, setGlass, setMotion, setTheme, subscribeAppearance, type GlassPreference, type MotionPreference, type Theme } from "./theme";
import { useRemote } from "./use-remote";
import type { AiPreferences, IntelligenceSettings } from "@/lib/ai-providers";
import type { DocumentItem, IntelligenceMode, UsageSummary, WorkspaceSettings } from "@/lib/contracts";

const themes = { system: "System", light: "Light", dark: "Dark" } as const;
const glasses = { clear: "Clear", frosted: "Frosted", solid: "Reduced transparency" } as const;
const motions = { system: "Follow system", reduced: "Reduced motion" } as const;

type SettingsViewProps = {
  base: string;
  section: SettingsSection;
  highlightModel: string | null;
  api: (path: string) => string;
  settings?: WorkspaceSettings;
  catalog?: IntelligenceSettings;
  catalogLoading: boolean;
  catalogError?: string;
  documents: DocumentItem[];
  error?: string;
  onReload: () => void;
  onReloadCatalog: () => Promise<void>;
  onSaved: (name: string) => void;
  onNavigate: (id: SettingsSection) => void;
};

export default function SettingsView(props: SettingsViewProps) {
  const { base, section, catalog, catalogLoading, catalogError, onNavigate } = props;
  const needsCatalog = section === "providers" || section === "models" || section === "intelligence";
  const available = !needsCatalog || catalog;
  return (
    <section className="view settings-view">
      <h1 className="sr-only">Settings</h1>
      <div className="settings-layout">
        <nav className="settings-navigation" aria-label="Settings sections">
          {settingsSections.map(({ id, label, icon: Icon }) => (
            <Link className="nav-row" href={`${base}/settings?section=${id}`} key={id}
              aria-current={id === section ? "page" : undefined}>
              <Icon aria-hidden="true" /><span>{label}</span>
            </Link>
          ))}
        </nav>
        <label className="settings-mobile-nav">
          <span className="sr-only">Settings section</span>
          <select className="input" value={section} onChange={({ target }) => {
            const selected = settingsSections.find(({ id }) => id === target.value);
            if (selected) onNavigate(selected.id);
          }}>
            {settingsSections.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <div className="settings-content">
          {needsCatalog && catalogError && <p className="form-error" role="alert">{catalogError}
            <button className="button-text" onClick={() => void props.onReloadCatalog()}>Try again</button>
          </p>}
          {needsCatalog && catalogLoading && <div className="skeleton" aria-label="Loading AI settings" />}
          {available && (
            <>
              {section === "general" && <GeneralSettings {...props} />}
              {section === "appearance" && <AppearanceSettings />}
              {section === "providers" && catalog && <ProviderSettings api={props.api} catalog={catalog} onChanged={props.onReloadCatalog} />}
              {section === "models" && catalog && <ModelSettings api={props.api} catalog={catalog}
                highlightModel={props.highlightModel} onChanged={props.onReloadCatalog} />}
              {section === "intelligence" && catalog && <IntelligencePreferences
                key={JSON.stringify(catalog.preferences)}
                api={props.api} catalog={catalog} onChanged={props.onReloadCatalog} onManageModels={() => onNavigate("models")} />}
              {section === "embeddings" && <EmbeddingSettings api={props.api} catalog={catalog} documents={props.documents}
                owner={props.settings?.role === "owner"} onManageModels={() => onNavigate("models")} />}
              {section === "usage" && <UsageSettings api={props.api} settings={props.settings} />}
              {section === "privacy" && (
                <section className="settings-panel">
                  <header className="settings-panel-heading"><div><h2>Privacy &amp; Security</h2><p>See where your data is stored and processed.</p></div></header>
                  <div className="settings-group settings-data">
                    <p>Provider keys are encrypted on this server. Only masked credential information is shown in Settings.</p>
                    <p>Cognelle sends conversation context to the selected chat provider. The embedding provider receives Library passages and retrieval queries. Grounded responses also include selected excerpts in the chat request.</p>
                    <p>Source files and conversation history are stored on this Cognelle server. Removing a source makes its citations unavailable. Backups may retain removed data until their retention period ends.</p>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function GeneralSettings({ api, settings, error, onReload, onSaved }: Pick<SettingsViewProps,
  "api" | "settings" | "error" | "onReload" | "onSaved">) {
  const router = useRouter();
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
    } catch (failure) {
      setActionError(errorText(failure));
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
    } catch (failure) {
      setActionError(errorText(failure));
      setSigningOut(false);
    }
  }

  return (
    <section className="settings-panel">
      <header className="settings-panel-heading"><div><h2>General</h2><p>Manage your account and workspace.</p></div></header>
      {(error || actionError) && <p className="form-error" role="alert">{actionError || error}
        {error && <button className="button-text" onClick={onReload}>Try again</button>}
      </p>}
      {notice && <p className="metadata settings-feedback" role="status">{notice}</p>}
      {settings ? <>
        <section className="settings-section">
          <h3>Account</h3>
          <div className="settings-group">
            <div className="settings-row"><div><strong>{settings.user.name}</strong><p className="metadata">{settings.user.email}</p></div>
              <Button variant="ghost" onClick={() => void signOut()} disabled={signingOut}><LogOut /> {signingOut ? "Signing out…" : "Sign out"}</Button>
            </div>
          </div>
        </section>
        <section className="settings-section">
          <h3>Workspace</h3>
          <form className="settings-group settings-row" onSubmit={save}>
            <label className="field">Workspace name
              <input required disabled={settings.role !== "owner"} value={name} maxLength={80} onChange={({ target }) => setNameDraft(target.value)} />
            </label>
            {settings.role === "owner" && <Button type="submit" disabled={pending || !name.trim() || name.trim() === settings.workspace.name}>
              {pending ? "Saving…" : "Save changes"}
            </Button>}
          </form>
        </section>
      </> : !error && <div className="skeleton" aria-label="Loading settings" />}
    </section>
  );
}

function AppearanceSettings() {
  const theme = useSyncExternalStore<Theme>(subscribeAppearance, readTheme, () => "system");
  const glass = useSyncExternalStore<GlassPreference>(subscribeAppearance, readGlass, () => "frosted");
  const motion = useSyncExternalStore<MotionPreference>(subscribeAppearance, readMotion, () => "system");
  return (
    <section className="settings-panel">
      <header className="settings-panel-heading"><div><h2>Appearance</h2><p>Choose your theme and how the interface uses glass and motion.</p></div></header>
      <div className="settings-group appearance-group">
        <PreferenceRow label="Appearance" name="theme" displayLabel="Color theme" values={themes} value={theme} onChange={setTheme} />
        <PreferenceRow label="Glass material" name="glass" displayLabel="Glass material" values={glasses} value={glass} onChange={setGlass} />
        <PreferenceRow label="Motion" name="motion" displayLabel="Motion" values={motions} value={motion} onChange={setMotion} />
      </div>
    </section>
  );
}

function PreferenceRow<T extends string>({ name, label, displayLabel, values, value, onChange }: {
  name: string;
  label: string;
  displayLabel: string;
  values: Record<T, string>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="settings-row">
      <p>{displayLabel}</p>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {(Object.keys(values) as T[]).map((id) => (
          <label key={id}><input type="radio" name={name} checked={value === id} onChange={() => onChange(id)} />
            <span>{values[id]}</span></label>
        ))}
      </div>
    </div>
  );
}

function IntelligencePreferences({ catalog, api, onChanged, onManageModels }: {
  catalog: IntelligenceSettings;
  api: (path: string) => string;
  onChanged: () => Promise<void>;
  onManageModels: () => void;
}) {
  const current = catalog.preferences;
  const [mode, setMode] = useState(current.defaultIntelligenceMode);
  const [output, setOutput] = useState(current.maxOutputTokens?.toString() ?? "");
  const [budget, setBudget] = useState(current.dailyTokenBudget?.toString() ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const personal = catalog.models.find(({ id }) => id === current.defaultChatModelId);
  const defaultName = personal
    ? unavailableModelReason(personal, catalog.connections) === null ? personal.displayName : `${personal.displayName} (unavailable)`
    : current.useInstallationDefault !== false ? catalog.installation?.displayName ?? "No default selected" : "No default selected";
  const unchanged = mode === current.defaultIntelligenceMode &&
    output === (current.maxOutputTokens?.toString() ?? "") && budget === (current.dailyTokenBudget?.toString() ?? "");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || unchanged) return;
    setPending(true);
    setError("");
    const changes: Partial<AiPreferences> = {
      defaultIntelligenceMode: mode, maxOutputTokens: output ? Number(output) : null, dailyTokenBudget: budget ? Number(budget) : null,
    };
    try {
      await request(api("/api/intelligence/preferences"), json("PATCH", changes));
      await onChanged();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="settings-panel">
      <header className="settings-panel-heading"><div><h2>Intelligence</h2><p>Set defaults for new conversations and limit token use.</p></div></header>
      <div className="settings-group settings-row">
        <div><strong>Default chat model</strong><p className="metadata">{defaultName}</p></div>
        <Button onClick={onManageModels}>Manage models</Button>
      </div>
      <form className="settings-group settings-form" onSubmit={save}>
        <label className="field">Default intelligence mode
          <select value={mode} onChange={({ target }) => setMode(target.value as IntelligenceMode)}>
            <option value="auto">Auto</option><option value="general">General</option><option value="knowledge">Knowledge</option>
          </select>
        </label>
        <label className="field">Maximum answer tokens
          <input type="number" min={16} max={6000} value={output} placeholder="Installation limit" onChange={({ target }) => setOutput(target.value)} />
        </label>
        <label className="field">Daily token budget
          <input type="number" min={100} max={1_000_000_000} value={budget} placeholder="No personal budget" onChange={({ target }) => setBudget(target.value)} />
          <small>This limits usage in Cognelle. Your provider manages billing limits.</small>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button type="submit" disabled={pending || unchanged}>{pending ? "Saving…" : "Save preferences"}</Button>
      </form>
    </section>
  );
}

const formatNumber = new Intl.NumberFormat();
function number(value: number | null | undefined) {
  return value == null ? "Unavailable" : formatNumber.format(value);
}

function UsageSettings({ api, settings }: Pick<SettingsViewProps, "api" | "settings">) {
  const usage = useRemote<UsageSummary>(api("/api/intelligence/usage"));
  const today = usage.data?.today;

  return (
    <section className="settings-panel">
      <header className="settings-panel-heading"><div><h2>Usage</h2><p>Daily usage resets at 00:00 UTC.</p></div></header>
      {usage.error && <p className="form-error" role="alert">{usage.error}<button className="button-text" onClick={() => void usage.reload()}>Try again</button></p>}
      {usage.loading && <div className="skeleton" aria-label="Loading usage" />}
      {(today || settings) && (
        <dl className="settings-group tabular">
          {settings && <>
            <div className="settings-row"><dt>Messages today</dt><dd>{settings.usage.messagesUsed} / {settings.usage.dailyMessageLimit}</dd></div>
            <div className="settings-row"><dt>Embedding batches today</dt><dd>{settings.usage.embeddingsUsed} / {settings.usage.dailyEmbeddingLimit}</dd></div>
          </>}
          {today && <>
            <div className="settings-row"><dt>Input tokens</dt><dd>{number(today.inputTokens)}</dd></div>
            <div className="settings-row"><dt>Output tokens</dt><dd>{number(today.outputTokens)}</dd></div>
            {today.cachedTokens != null && <div className="settings-row"><dt>Cached tokens</dt><dd>{number(today.cachedTokens)}</dd></div>}
            {today.reasoningTokens != null && <div className="settings-row"><dt>Reasoning tokens</dt><dd>{number(today.reasoningTokens)}</dd></div>}
            {today.dailyTokenBudget != null && <div className="settings-row"><dt>Daily token budget</dt><dd>{number(today.totalTokens)} / {number(today.dailyTokenBudget)}</dd></div>}
          </>}
        </dl>
      )}
      {usage.data && (
        <section className="settings-section">
          <h3>Recent generations</h3>
          {usage.data.recent.length > 0 ? (
            <ul className="settings-group usage-list">
              {usage.data.recent.map((entry) => (
                <li className="settings-row usage-row" key={entry.id}>
                  <div><strong>{entry.model?.name ?? "Model unavailable"}</strong>
                    <p className="metadata"><time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time> · {entry.status}</p></div>
                  <p className="metadata mono">{entry.usage?.totalTokens != null ? `${number(entry.usage.totalTokens)} tokens` : "Token usage unavailable"}
                    {entry.latencyMs != null && ` · ${number(entry.latencyMs)} ms`}<br />Provider cost unknown</p>
                </li>
              ))}
            </ul>
          ) : <p className="metadata">No generation usage for this workspace yet.</p>}
        </section>
      )}
    </section>
  );
}
