"use client";

import { Box, Ellipsis, Plus, RefreshCw, Search, Star } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { errorText, json, request } from "@/components/workspace/client-api";
import type { IntelligenceSettings, ModelCapabilities, ProviderModel, ProviderModelType } from "@/lib/ai-providers";
import { capabilityOptions, modelCapabilities, providerLabels, unavailableModelReason } from "./provider-labels";

type Editing = { kind: "create" } | { kind: "edit" | "delete"; model: ProviderModel };
const typeLabels = { chat: "Chat", embedding: "Embedding" };

export function ModelSettings({ api, catalog, onChanged, highlightModel }: {
  api: (path: string) => string;
  catalog: IntelligenceSettings;
  onChanged: () => Promise<void>;
  highlightModel: string | null;
}) {
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("");
  const [capability, setCapability] = useState("");
  const [kind, setKind] = useState("");
  const [editing, setEditing] = useState<Editing>();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const selectedCapability = capabilityOptions.find(({ id }) => id === capability);
  const connections = catalog.connections.filter(({ enabled }) => enabled);
  const visible = catalog.models.filter((model) =>
    (!provider || provider === model.provider) && (!kind || kind === model.modelType) &&
    (!selectedCapability || model.capabilities[selectedCapability.id] === true) &&
    `${model.displayName} ${model.externalModelId}`.toLocaleLowerCase().includes(needle));
  const defaultModelId = catalog.preferences.defaultChatModelId;

  async function update(model: ProviderModel, operation: "enable" | "favorite" | "default" | "test") {
    if (pending) return;
    setPending(model.id);
    setError("");
    setNotice("");
    try {
      if (operation === "default") {
        await request(api("/api/intelligence/preferences"), json("PATCH", {
          defaultChatModelId: defaultModelId === model.id ? null : model.id,
        }));
        setNotice(defaultModelId === model.id ? "Personal default cleared." : `${model.displayName} is your default.`);
      } else if (operation === "test") {
        await request(api(`/api/intelligence/providers/${model.connectionId}/test`), json("POST", { modelId: model.id }));
        setNotice(`${model.displayName} passed its connection test.`);
      } else {
        await request(api(`/api/intelligence/models/${model.id}`), json("PATCH",
          operation === "enable" ? { enabled: !model.enabled } : { favorite: !model.favorite }));
      }
      await onChanged();
    } catch (failure) {
      setError(errorText(failure));
      if (operation === "test") await onChanged();
    } finally {
      setPending(undefined);
    }
  }

  async function installationDefault() {
    if (pending) return;
    setPending("default");
    setError("");
    setNotice("");
    try {
      await request(api("/api/intelligence/preferences"), json("PATCH", { defaultChatModelId: null }));
      await onChanged();
      setNotice("Installation model selected as the default.");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(undefined);
    }
  }

  async function refresh() {
    if (pending) return;
    setPending("refresh");
    setNotice("");
    setError("");
    try {
      const failures: string[] = [];
      for (const connection of connections) {
        try {
          await request(api(`/api/intelligence/providers/${connection.id}/discover`), json("POST", {}));
        } catch (failure) {
          failures.push(`Unable to refresh ${connection.displayName}. ${errorText(failure)}`);
        }
      }
      await onChanged();
      if (failures.length) setError(failures.join(" "));
      else setNotice("Model lists refreshed.");
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section className="settings-panel">
      <header className="settings-panel-heading">
        <div><h2>Models</h2><p>Manage the chat and embedding models available from your providers.</p></div>
        <div className="settings-actions">
          <Button disabled={!connections.length || !!pending} onClick={() => void refresh()}><RefreshCw /> Refresh models</Button>
          <Button variant="default" disabled={!connections.length} onClick={() => setEditing({ kind: "create" })}><Plus /> Register model</Button>
        </div>
      </header>
      <div className="model-filters">
        <label className="search-field"><Search aria-hidden="true" /><input aria-label="Search models" type="search"
          value={query} placeholder="Search models…" onChange={({ target }) => setQuery(target.value)} /></label>
        <select className="input" aria-label="Filter by provider" value={provider} onChange={({ target }) => setProvider(target.value)}>
          <option value="">All providers</option>
          {catalog.providers.filter(({ id }) => catalog.models.some((model) => model.provider === id)).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select className="input" aria-label="Filter by model type" value={kind} onChange={({ target }) => setKind(target.value)}>
          <option value="">All model types</option><option value="chat">Chat</option><option value="embedding">Embedding</option>
        </select>
        <select className="input" aria-label="Filter by capability" value={capability} onChange={({ target }) => setCapability(target.value)}>
          <option value="">All capabilities</option>
          {capabilityOptions.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="metadata settings-feedback" role="status">{notice}</p>}
      {catalog.installation && (
        <div className="settings-feedback">
          {catalog.preferences.useInstallationDefault
            ? <p className="metadata">Installation default: {catalog.installation.displayName}</p>
            : <Button size="small" disabled={!!pending} onClick={() => void installationDefault()}>Use installation default</Button>}
        </div>
      )}
      {!visible.length ? (
        <div className="settings-empty"><Box aria-hidden="true" /><div><h3>{catalog.models.length ? "No matching models" : "No personal models"}</h3>
          <p>{catalog.models.length ? "Adjust your search or filters." : "Connect a provider, then refresh its models or register one manually."}</p></div></div>
      ) : (
        <ul className="settings-group provider-list" aria-label="Model catalog">
          {visible.map((model) => {
            const capabilities = modelCapabilities(model.capabilities);
            const active = defaultModelId === model.id;
            const unavailable = unavailableModelReason(model, catalog.connections);
            const connection = catalog.connections.find(({ id }) => id === model.connectionId);
            return (
              <li className="provider-row model-setting-row" key={model.id} data-selected={model.id === highlightModel} id={`model-${model.id}`}>
                <span className="provider-glyph"><Box aria-hidden="true" /></span>
                <div className="provider-row-main">
                  <h3>{model.displayName}{active && <span className="default-model-label">Default</span>}</h3>
                  <p className="metadata provider-subline">
                    <span>{connection?.displayName ?? providerLabels[model.provider]}</span>
                    <span>{typeLabels[model.modelType]}</span>
                    {unavailable && <span>{unavailable}</span>}
                  </p>
                  <p className="metadata mono model-external-id">{model.externalModelId}</p>
                  {capabilities.length > 0 && <p className="metadata">{capabilities.join(" · ")}</p>}
                </div>
                <div className="provider-row-actions">
                  <Button variant="ghost" size="icon" aria-label={`${model.favorite ? "Unfavorite" : "Favorite"} ${model.displayName}`}
                    disabled={pending === model.id} onClick={() => void update(model, "favorite")} data-favorite={model.favorite}>
                    <Star aria-hidden="true" />
                  </Button>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild><Button size="icon" variant="ghost" disabled={pending === model.id}
                      aria-label={`Actions for ${model.displayName}`}><Ellipsis /></Button></DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content className="menu-panel glass glass-frosted glass-filter glass-transient" align="end" sideOffset={5}>
                        {model.modelType === "chat" && <DropdownMenu.Item className="menu-item" disabled={unavailable !== null && !active}
                          onSelect={() => void update(model, "default")}>{active ? "Clear default" : "Set as default"}</DropdownMenu.Item>}
                        <DropdownMenu.Item className="menu-item" disabled={!connection?.enabled} onSelect={() => void update(model, "test")}>Test model</DropdownMenu.Item>
                        <DropdownMenu.Item className="menu-item" onSelect={() => void update(model, "enable")}>{model.enabled ? "Disable model" : "Enable model"}</DropdownMenu.Item>
                        <DropdownMenu.Item className="menu-item" onSelect={() => setEditing({ kind: "edit", model })}>Configure model</DropdownMenu.Item>
                        <DropdownMenu.Item className="menu-item danger-text" onSelect={() => setEditing({ kind: "delete", model })}>Remove model</DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <ModelEditor key={editing.kind === "create" ? "new" : `${editing.model.id}:${editing.kind}`}
        edit={editing} api={api} catalog={catalog} onClose={() => setEditing(undefined)}
        onSaved={async () => { await onChanged(); setEditing(undefined); }} />}
    </section>
  );
}

function ModelEditor({ edit, catalog, api, onClose, onSaved }: {
  edit: Editing;
  catalog: IntelligenceSettings;
  api: (path: string) => string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const model = edit.kind === "create" ? undefined : edit.model;
  const [connectionId, setConnectionId] = useState(model?.connectionId ?? catalog.connections.find(({ enabled }) => enabled)?.id ?? "");
  const [externalModelId, setExternalModelId] = useState("");
  const [displayName, setDisplayName] = useState(model?.displayName ?? "");
  const [modelType, setModelType] = useState<ProviderModelType>(model?.modelType ?? "chat");
  const [dimensions, setDimensions] = useState(model?.embeddingDimensions?.toString() ?? "");
  const [capabilities, setCapabilities] = useState<Partial<ModelCapabilities>>(model?.capabilities ?? {});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const creating = edit.kind === "create";
  const deleting = edit.kind === "delete";
  const label = creating ? "Register model" : deleting ? "Remove model" : "Configure model";
  const availableConnections = catalog.connections.filter(({ enabled }) => enabled);
  const provider = availableConnections.find(({ id }) => id === connectionId)?.provider;
  const definition = catalog.providers.find(({ id }) => id === provider);
  const embeddingSupported = definition?.embeddingSupported;
  const suggestions = definition?.suggestedModels.filter((suggestion) => suggestion.modelType === modelType) ?? [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setPending(true);
    try {
      if (deleting && model) await request(api(`/api/intelligence/models/${model.id}`), { method: "DELETE" });
      else {
        const fields = {
          ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
          ...(modelType === "embedding" && dimensions ? { embeddingDimensions: Number(dimensions) } : {}),
          ...(modelType === "chat" ? { capabilities } : {}),
        };
        if (creating) await request(api(`/api/intelligence/providers/${connectionId}/models`),
          json("POST", { ...fields, externalModelId: externalModelId.trim(), modelType }));
        else if (model) await request(api(`/api/intelligence/models/${model.id}`), json("PATCH", fields));
      }
      await onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open title={label} onOpenChange={(open) => { if (!open) onClose(); }} dismissable={!pending} className="mobile-sheet"
      description={deleting && model ? `Remove ${model.displayName} from your model catalog?` : undefined}>
      <form className="dialog-form" onSubmit={(event) => void submit(event)}>
        {creating && (
          <>
            <label className="field">Provider connection
              <select value={connectionId} required onChange={({ target }) => {
                setConnectionId(target.value);
                setModelType("chat");
              }}>
                {availableConnections.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}
              </select>
            </label>
            <label className="field">Model identifier
              <input required maxLength={250} value={externalModelId} spellCheck={false} autoCapitalize="none"
                list={suggestions.length ? "model-id-suggestions" : undefined} onChange={({ target }) => setExternalModelId(target.value)} />
              {suggestions.length > 0 && <datalist id="model-id-suggestions">
                {suggestions.map(({ externalModelId }) => <option key={externalModelId} value={externalModelId} />)}
              </datalist>}
            </label>
            <label className="field">Model type
              <select value={modelType} onChange={({ target }) => setModelType(target.value === "embedding" ? "embedding" : "chat")}>
                <option value="chat">Chat</option>
                {embeddingSupported && <option value="embedding">Embedding</option>}
              </select>
            </label>
          </>
        )}
        {!deleting && (
          <>
            <label className="field">Display name
              <input value={displayName} maxLength={200} required={!creating} onChange={({ target }) => setDisplayName(target.value)} />
            </label>
            {modelType === "embedding" ? (
              <label className="field">Embedding dimensions
                <input type="number" min={1} max={2000} value={dimensions} onChange={({ target }) => setDimensions(target.value)} />
              </label>
            ) : (
              <details className="provider-advanced">
                <summary>Capability overrides</summary>
                <div className="capability-fields">
                  {capabilityOptions.map(({ id, label }) => (
                    <label className="field" key={id}>{label}
                      <select value={capabilities[id] == null ? "unknown" : capabilities[id] ? "yes" : "no"}
                        onChange={({ target }) => setCapabilities((previous) => ({
                          ...previous, [id]: target.value === "unknown" ? null : target.value === "yes",
                        }))}>
                        <option value="unknown">Unknown</option><option value="yes">Supported</option><option value="no">Unsupported</option>
                      </select>
                    </label>
                  ))}
                </div>
              </details>
            )}
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={deleting ? "danger" : "default"} disabled={pending}>{pending ? "Working…" : label}</Button>
        </div>
      </form>
    </Dialog>
  );
}
