"use client";

import { Cable, CircleCheck, CircleMinus, Ellipsis, ExternalLink, KeyRound, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { errorText, json, request } from "@/components/workspace/client-api";
import type { IntelligenceSettings, ProviderConnection, ProviderType } from "@/lib/ai-providers";
import { keyLinks, providerLabels, providerStatuses, unavailableModelReason } from "./provider-labels";

type EditAction = { kind: "create" } | { kind: "edit" | "replace" | "disconnect"; connection: ProviderConnection };

export function ProviderSettings({ catalog, api, onChanged }: {
  catalog: IntelligenceSettings;
  api: (path: string) => string;
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<EditAction>();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function action(connection: ProviderConnection, operation: "test" | "discover" | "toggle") {
    if (pending) return;
    setPending(connection.id);
    setError("");
    setNotice("");
    try {
      const endpoint = `/api/intelligence/providers/${connection.id}`;
      const result = await request<{ connection: ProviderConnection }>(api(operation === "toggle" ? endpoint : `${endpoint}/${operation}`),
        operation === "toggle" ? json("PATCH", { enabled: !connection.enabled }) : json("POST", {}));
      await onChanged();
      if (result.connection.status === "invalid" || result.connection.status === "unreachable") {
        setError(result.connection.lastError ?? providerStatuses[result.connection.status]);
      } else {
        setNotice(operation === "discover" ? "Model list refreshed." : operation === "test"
          ? providerStatuses[result.connection.status] : result.connection.enabled ? "Provider enabled." : "Provider disabled.");
      }
    } catch (failure) {
      setError(errorText(failure));
      await onChanged();
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section className="settings-panel">
      <header className="settings-panel-heading">
        <div><h2>AI Providers</h2><p>Connect your own provider accounts. Usage is billed by each provider.</p></div>
        <Button variant="default" disabled={!catalog.credentialStorageConfigured && !catalog.providers.some(({ keyRequired }) => !keyRequired)}
          onClick={() => setEditing({ kind: "create" })}>
          <Plus /> Add provider
        </Button>
      </header>
      {!catalog.credentialStorageConfigured && (
        <p className="settings-warning"><ShieldAlert aria-hidden="true" /> Ask your administrator to configure credential encryption before adding API keys.</p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="metadata settings-feedback" role="status">{notice}</p>}
      {!catalog.connections.length ? (
        <div className="settings-empty">
          <Cable aria-hidden="true" /><div><h3>No personal providers connected</h3><p>
            {catalog.installation ? `This installation provides ${catalog.installation.displayName}.`
              : "Bring an API key from a provider such as Google Gemini, Groq, or OpenRouter."}
          </p></div>
        </div>
      ) : (
        <ul className="settings-group provider-list" aria-label="Provider connections">
          {catalog.connections.map((connection) => {
            const connected = connection.enabled && connection.status === "connected";
            const count = catalog.models.filter((model) => model.connectionId === connection.id && unavailableModelReason(model, catalog.connections) === null).length;
            return (
              <li key={connection.id} className="provider-row">
                <span className="provider-glyph"><Cable aria-hidden="true" /></span>
                <div className="provider-row-main">
                  <h3>{connection.displayName}</h3>
                  <p className="metadata provider-subline">
                    <span>{providerLabels[connection.provider]}</span>
                    {connection.credentialMask && <span className="mono">{connection.credentialMask}</span>}
                    <span>{count} {count === 1 ? "model" : "models"}</span>
                  </p>
                  <p className="metadata provider-subline">
                    <span className={connected ? "provider-status ready" : "provider-status"}>
                      {connected ? <CircleCheck aria-hidden="true" /> : <CircleMinus aria-hidden="true" />}
                      {connection.enabled ? providerStatuses[connection.status] : "Disabled"}
                    </span>
                    {connection.lastValidatedAt && <time dateTime={connection.lastValidatedAt}>Tested {new Date(connection.lastValidatedAt).toLocaleDateString()}</time>}
                  </p>
                  {connection.lastError && connection.enabled && connection.status !== "connected" && <p className="provider-row-error">{connection.lastError}</p>}
                </div>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <Button size="icon" variant="ghost" disabled={pending === connection.id} aria-label={`Actions for ${connection.displayName}`}><Ellipsis /></Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content className="menu-panel glass glass-frosted glass-filter glass-transient" align="end" sideOffset={5}>
                      <DropdownMenu.Item className="menu-item" onSelect={() => setEditing({ kind: "edit", connection })}>Configure</DropdownMenu.Item>
                      <DropdownMenu.Item className="menu-item" disabled={!connection.enabled} onSelect={() => void action(connection, "test")}>Test connection</DropdownMenu.Item>
                      <DropdownMenu.Item className="menu-item" disabled={!connection.enabled} onSelect={() => void action(connection, "discover")}><RefreshCw /> Refresh models</DropdownMenu.Item>
                      <DropdownMenu.Item className="menu-item" disabled={!catalog.credentialStorageConfigured} onSelect={() => setEditing({ kind: "replace", connection })}><KeyRound /> Replace API key</DropdownMenu.Item>
                      <DropdownMenu.Item className="menu-item" onSelect={() => void action(connection, "toggle")}>{connection.enabled ? "Disable" : "Enable"}</DropdownMenu.Item>
                      <DropdownMenu.Item className="menu-item danger-text" onSelect={() => setEditing({ kind: "disconnect", connection })}>Disconnect</DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <ProviderEditor key={editing.kind === "create" ? "new" : `${editing.connection.id}:${editing.kind}`}
          edit={editing} api={api} catalog={catalog} onClose={() => setEditing(undefined)}
          onSaved={async () => { await onChanged(); setEditing(undefined); }} />
      )}
    </section>
  );
}

function ProviderEditor({ edit, api, catalog, onClose, onSaved }: {
  edit: EditAction;
  api: (path: string) => string;
  catalog: IntelligenceSettings;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const connection = edit.kind === "create" ? undefined : edit.connection;
  const [provider, setProvider] = useState<ProviderType>(connection?.provider ?? catalog.providers.find(({ keyRequired }) => catalog.credentialStorageConfigured || !keyRequired)?.id ?? "google");
  const [displayName, setDisplayName] = useState(connection?.displayName ?? "");
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? "");
  const [timeoutMs, setTimeoutMs] = useState(connection?.timeoutMs ?? 30000);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const definition = catalog.providers.find(({ id }) => id === provider);
  const deleting = edit.kind === "disconnect";
  const replacing = edit.kind === "replace";
  const creating = edit.kind === "create";
  const showKey = (creating || replacing) && catalog.credentialStorageConfigured;
  const label = deleting ? "Disconnect provider" : replacing ? "Replace API key" : creating ? "Add provider" : "Configure provider";
  const credentials = keyLinks[provider];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const apiKey = showKey ? String(new FormData(form).get("apiKey") ?? "").trim() : undefined;
    const endpoint = api(connection ? `/api/intelligence/providers/${connection.id}` : "/api/intelligence/providers");
    setError("");
    setPending(true);
    try {
      if (deleting) await request(endpoint, { method: "DELETE" });
      else if (replacing) await request(endpoint, json("PATCH", { apiKey }));
      else {
        const fields = { displayName: displayName.trim() || providerLabels[provider], timeoutMs,
          ...(definition?.baseUrlRequired ? { baseUrl: baseUrl.trim() } : {}) };
        await request(endpoint, json(creating ? "POST" : "PATCH", creating ? {
          ...fields, provider, ...(apiKey ? { apiKey } : {}),
        } : fields));
      }
      await onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      const keyInput = form.elements.namedItem("apiKey");
      if (keyInput instanceof HTMLInputElement) keyInput.value = "";
      setPending(false);
    }
  }

  return (
    <Dialog open title={label} onOpenChange={(open) => { if (!open) onClose(); }} dismissable={!pending} className="mobile-sheet"
      description={deleting && connection ? `${connection.displayName} and its stored credentials will be removed. Conversation history keeps the model used for each answer.` : undefined}>
      <form method="post" className="dialog-form" onSubmit={(event) => void submit(event)}>
        {creating && (
          <label className="field">Provider
            <select value={provider} onChange={({ target }) => {
              const found = catalog.providers.find(({ id }) => id === target.value);
              if (found) { setProvider(found.id); setBaseUrl(""); }
            }} disabled={pending}>
              {catalog.providers.map(({ id, label, keyRequired }) => <option key={id} value={id} disabled={keyRequired && !catalog.credentialStorageConfigured}>{label}</option>)}
            </select>
          </label>
        )}
        {!deleting && !replacing && (
          <>
            <label className="field">Connection name
              <input value={displayName} placeholder={providerLabels[provider]} maxLength={100} disabled={pending}
                onChange={({ target }) => setDisplayName(target.value)} />
            </label>
            {definition?.baseUrlRequired && (
              <label className="field">Base URL
                <input type="url" placeholder="https://example.com/v1" autoCapitalize="none" spellCheck={false} value={baseUrl}
                  onChange={({ target }) => setBaseUrl(target.value)} required disabled={pending} />
                <small>Local addresses require administrator approval.</small>
              </label>
            )}
          </>
        )}
        {showKey && (
          <label className="field">API key
            <input type="password" name="apiKey" autoComplete="new-password" spellCheck={false} autoCapitalize="none"
              required={replacing || definition?.keyRequired} disabled={pending} maxLength={2048} />
          </label>
        )}
        {showKey && credentials && (
          <a className="provider-key-link" href={credentials} target="_blank" rel="noreferrer">Manage API keys <ExternalLink aria-hidden="true" /></a>
        )}
        {!deleting && !replacing && (
          <details className="provider-advanced">
            <summary>Advanced</summary>
            <label className="field">Request timeout (ms)
              <input type="number" min={3000} max={75000} step={1000} value={timeoutMs} required disabled={pending}
                onChange={({ target }) => setTimeoutMs(target.valueAsNumber || 3000)} />
            </label>
          </details>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={deleting ? "danger" : "default"} disabled={pending}>
            {pending ? "Working…" : deleting ? "Disconnect" : creating ? "Connect" : replacing ? "Replace key" : "Save changes"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
