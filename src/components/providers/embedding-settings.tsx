"use client";

import { Database, RotateCcw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { errorText, json, request } from "@/components/workspace/client-api";
import { useRemote } from "@/components/workspace/use-remote";
import type { IntelligenceSettings } from "@/lib/ai-providers";
import type { DocumentItem } from "@/lib/contracts";
import { providerLabels, unavailableModelReason } from "./provider-labels";

type EmbeddingProfile = {
  id: string | null;
  modelId: string | null;
  connectionId: string | null;
  provider: string;
  model: string;
  dimensions: number;
  legacy: boolean;
  available: boolean;
};

type EmbeddingState = {
  active: EmbeddingProfile | null;
  pending: EmbeddingProfile | null;
  migration: {
    id: string;
    status: "queued" | "running" | "failed" | "complete";
    embeddedChunks: number;
    totalChunks: number;
    errorMessage: string | null;
  } | null;
};

function providerName(provider: string) {
  return Object.entries(providerLabels).find(([id]) => id === provider)?.[1] ?? provider;
}

export function EmbeddingSettings({ api, catalog, documents, owner, onManageModels }: {
  api: (path: string) => string;
  catalog?: IntelligenceSettings;
  documents: DocumentItem[];
  owner: boolean;
  onManageModels: () => void;
}) {
  const endpoint = api("/api/intelligence/embeddings");
  const profile = useRemote<EmbeddingState>(endpoint);
  const { reload } = profile;
  const [modelId, setModelId] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const models = catalog?.models.filter((model) => model.modelType === "embedding" && unavailableModelReason(model, catalog.connections) === null) ?? [];
  const model = models.find(({ id }) => id === modelId);
  const migration = profile.data?.migration;
  const active = profile.data?.active;
  const running = migration?.status === "queued" || migration?.status === "running";
  const phase = migration?.status === "complete" ? "Migration complete" : migration?.status === "failed"
    ? "Migration failed" : migration?.status === "queued" ? "Migration queued" : "Re-indexing";
  const readyCount = documents.filter(({ status }) => status === "ready").length;

  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => void reload(), 1500);
    return () => clearInterval(interval);
  }, [reload, running]);

  async function migrate(retry: boolean) {
    if (pending || (!retry && !model)) return;
    setError("");
    setNotice("");
    setPending(true);
    try {
      await request(endpoint, json("POST", retry ? { retry: true } : {
        modelId,
        ...(dimensions ? { dimensions: Number(dimensions) } : {}),
      }));
      setConfirm(false);
      setNotice(retry ? "Migration retry queued." : "Embedding migration started.");
      await reload();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (model && !running) {
      setError("");
      setConfirm(true);
    }
  }

  return (
    <section className="settings-panel">
      <header className="settings-panel-heading">
        <div><h2>Knowledge &amp; Embeddings</h2><p>Choose how Cognelle indexes and searches your Library.</p></div>
      </header>
      {profile.error && <p className="form-error" role="alert">{profile.error} <button className="button-text" onClick={() => void reload()}>Try again</button></p>}
      {notice && <p className="settings-feedback metadata" role="status">{notice}</p>}
      {profile.loading ? <div className="skeleton" aria-label="Loading embedding settings" /> : profile.data && (
        <dl className="settings-group">
          <div className="settings-row"><dt>Active provider</dt><dd>{active ? providerName(active.provider) : "Unavailable"}</dd></div>
          <div className="settings-row"><dt>Embedding model</dt><dd>{active?.model ?? "Unavailable"}</dd></div>
          {active && <div className="settings-row"><dt>Dimensions</dt><dd className="mono">{active.dimensions}</dd></div>}
          <div className="settings-row"><dt>Indexed sources</dt><dd className="mono">{readyCount}</dd></div>
          <div className="settings-row"><dt>Index status</dt><dd>{active ? active.available ? "Active" : "Provider unavailable" : "Awaiting configuration"}</dd></div>
        </dl>
      )}
      {migration && (
        <div className="embedding-migration" role="status">
          <div className="settings-panel-heading">
            <div><h3>{phase}</h3>{profile.data?.pending && <p>{profile.data.pending.model} · {profile.data.pending.dimensions} dimensions</p>}</div>
            {migration.status === "failed" && owner && <Button disabled={pending} onClick={() => void migrate(true)}><RotateCcw /> Retry migration</Button>}
          </div>
          {migration.totalChunks > 0 && (
            <><progress aria-label="Embedding migration progress" max={migration.totalChunks} value={migration.embeddedChunks} />
              <p className="metadata mono">{migration.embeddedChunks} / {migration.totalChunks} chunks</p></>
          )}
          {migration.errorMessage && <p className="form-error" role="alert">{migration.errorMessage}</p>}
        </div>
      )}
      {!confirm && error && <p className="form-error" role="alert">{error}</p>}
      {owner && (
        <section className="settings-section">
          <h3>Change embedding model</h3>
          {models.length ? (
            <form className="settings-group embedding-profile-form" onSubmit={prepare}>
              <label className="field">Embedding model
                <select value={modelId} onChange={({ target }) => {
                  const next = models.find(({ id }) => id === target.value);
                  setModelId(target.value);
                  setDimensions(next?.embeddingDimensions?.toString() ?? "");
                }} required disabled={running}>
                  <option value="">Choose a model</option>
                  {models.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName} · {providerLabels[entry.provider]}</option>)}
                </select>
              </label>
              <label className="field">Dimensions
                <input type="number" min={1} max={2000} value={dimensions} placeholder="Model default"
                  onChange={({ target }) => setDimensions(target.value)} disabled={running} />
              </label>
              <Button type="submit" disabled={!model || running || pending}>Review migration</Button>
            </form>
          ) : <div className="settings-empty">
            <Database aria-hidden="true" /><div><h3>No available embedding models</h3>
              <p>Register an embedding model with a connected provider.</p>
              <Button size="small" variant="ghost" onClick={onManageModels}>Manage models</Button>
            </div>
          </div>}
        </section>
      )}
      {confirm && model && (
        <Dialog open onOpenChange={(open) => { if (!open) setConfirm(false); }} title="Start embedding migration"
          className="mobile-sheet" dismissable={!pending}
          description={`Cognelle will re-index Library passages with ${model.displayName}. Your current profile will keep serving searches until migration completes.`}>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <Button disabled={pending} onClick={() => setConfirm(false)}>Cancel</Button>
            <Button variant="default" disabled={pending} onClick={() => void migrate(false)}>{pending ? "Starting…" : "Start migration"}</Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
