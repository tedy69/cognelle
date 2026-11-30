"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { errorText, json, request, RequestError } from "@/components/workspace/client-api";
import type { IntelligenceSettings, ProviderConnection, ProviderModel, ProviderModelType, ProviderType } from "@/lib/ai-providers";
import { ProviderKeyInput, ProviderSelect, ProviderUrlInput } from "./provider-fields";
import { keyLinks, providerLabels, unavailableModelReason } from "./provider-labels";

function availableModels(models: ProviderModel[], connections: ProviderConnection[], modelType: ProviderModelType) {
  return models.filter((model) => model.modelType === modelType && unavailableModelReason(model, connections) === null);
}

export function ProviderSetup({ catalog, api, onClose, onSettings, onModels, onChanged, onDone, restoreFocus, modelType = "chat" }: {
  catalog: IntelligenceSettings;
  api: (path: string) => string;
  onClose: () => void;
  onSettings: () => void;
  onModels: () => void;
  onChanged: () => Promise<void>;
  onDone: (modelId: string) => void;
  restoreFocus?: RefObject<HTMLElement | null>;
  modelType?: ProviderModelType;
}) {
  const embedding = modelType === "embedding";
  const providers = catalog.providers.filter((provider) => !embedding || provider.embeddingSupported);
  const [provider, setProvider] = useState<ProviderType>(() =>
    providers.find(({ keyRequired }) => catalog.credentialStorageConfigured || !keyRequired)?.id ?? "google");
  const [baseUrl, setBaseUrl] = useState("");
  const [models, setModels] = useState<ProviderModel[] | undefined>(() => {
    const available = availableModels(catalog.models, catalog.connections, modelType);
    return available.length ? available : undefined;
  });
  const [modelId, setModelId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const modelSelect = useRef<HTMLSelectElement>(null);
  const definition = catalog.providers.find(({ id }) => id === provider);
  const credentials = keyLinks[provider];
  const choosing = models !== undefined;
  const selected = modelId || (models?.length === 1 ? models[0].id : "");

  useEffect(() => {
    if (choosing) modelSelect.current?.focus();
  }, [choosing]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    setPending(true);
    setError("");
    try {
      if (choosing) {
        if (!selected) return;
        if (!embedding) {
          await request(api("/api/intelligence/preferences"), json("PATCH", { defaultChatModelId: selected }));
          await onChanged();
        }
        onDone(selected);
        return;
      }
      const apiKey = String(new FormData(form).get("apiKey") ?? "").trim();
      const result = await request<{ connection: ProviderConnection; models: ProviderModel[] }>(
        api("/api/intelligence/providers"), json("POST", {
          provider, displayName: providerLabels[provider], discover: true,
          ...(definition?.baseUrlRequired && { baseUrl: baseUrl.trim() }),
          ...(apiKey && { apiKey }),
        }),
      );
      const nextModels = availableModels(result.models, [result.connection], modelType);
      const suggested = definition?.suggestedModels.find((model) => model.modelType === modelType);
      setModelId(nextModels.find(({ externalModelId }) => externalModelId === suggested?.externalModelId)?.id ?? "");
      setModels(nextModels);
      void onChanged();
    } catch (failure) {
      setError(failure instanceof RequestError && failure.code === "PROVIDER_CREDENTIAL_INVALID"
        ? "This provider rejected the API key. Check the key and try again."
        : errorText(failure));
    } finally {
      const key = form.elements.namedItem("apiKey");
      if (key instanceof HTMLInputElement) key.value = "";
      setPending(false);
    }
  }

  function goToSettings(open: () => void) {
    onClose();
    open();
  }

  return (
    <Dialog open title={choosing ? (embedding ? "Choose an embedding model" : "Choose a chat model")
      : embedding ? "Connect an embedding provider" : "Connect an AI provider"}
      description={choosing ? embedding ? "Cognelle uses this model to index and search your Library."
        : "Cognelle will use this model for new chats." : "Use an API key from your provider. Usage is billed by the provider."}
      onOpenChange={(open) => { if (!open) onClose(); }} dismissable={!pending}
      restoreFocus={restoreFocus} className="mobile-sheet">
      <form method="post" className="dialog-form" onSubmit={(event) => void submit(event)} aria-busy={pending}>
        {models ? models.length ? (
          <label className="field">{embedding ? "Embedding model" : "Chat model"}
            <select ref={modelSelect} value={selected} onChange={({ target }) => setModelId(target.value)} required disabled={pending}>
              <option value="" disabled>Select a model</option>
              {models.map((model) => <option key={model.id} value={model.id}>{model.displayName} · {providerLabels[model.provider]}</option>)}
            </select>
          </label>
        ) : (
          <p className="settings-warning">This provider returned no {modelType} models. Register a model in Settings to continue.</p>
        ) : (
          <>
            <ProviderSelect providers={providers} value={provider} credentialsConfigured={catalog.credentialStorageConfigured}
              onChange={(value) => { setProvider(value); setBaseUrl(""); setError(""); }} disabled={pending} />
            {definition?.baseUrlRequired && <ProviderUrlInput value={baseUrl} onChange={setBaseUrl} disabled={pending} />}
            {catalog.credentialStorageConfigured ? (
              <ProviderKeyInput key={provider} required={!!definition?.keyRequired} disabled={pending} />
            ) : (
              <p className="settings-warning">Contact your administrator to enable API key storage.</p>
            )}
            {catalog.credentialStorageConfigured && credentials && (
              <a className="provider-key-link" href={credentials} target="_blank" rel="noreferrer">Manage API keys <ExternalLink aria-hidden="true" /></a>
            )}
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {choosing && models.length === 0 ? (
            <Button variant="default" onClick={() => goToSettings(onModels)}>Model settings</Button>
          ) : (
            <>
              <Button variant="ghost" disabled={pending} onClick={() => goToSettings(onSettings)}>Provider settings</Button>
              <Button type="submit" variant="default" disabled={pending || (choosing && !selected)}>
                {choosing ? (pending ? "Saving model…" : embedding ? "Use embedding model" : "Use model and start chat")
                  : (pending ? "Checking connection…" : "Check connection")}
              </Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
