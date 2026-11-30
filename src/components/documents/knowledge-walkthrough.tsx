"use client";

import { FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProviderSetup } from "@/components/providers/provider-setup";
import type { EmbeddingState } from "@/components/providers/embedding-state";
import { providerLabels, unavailableModelReason } from "@/components/providers/provider-labels";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Status } from "@/components/ui/status";
import { errorText, json, request } from "@/components/workspace/client-api";
import { useRemote } from "@/components/workspace/use-remote";
import type { IntelligenceSettings } from "@/lib/ai-providers";
import type { DocumentItem } from "@/lib/contracts";
import { formatBytes } from "./document-format";
import { uploadDocument } from "./document-import";
import { isSupportedSourceFile, sourceFileAccept, sourceFileTypes } from "./source-files";

const sampleName = "Cognelle release checklist.pdf";
const sampleQuestion = "Which checks are required before publishing the example release?";
type SelectedSource = File | "sample";

export function KnowledgeWalkthrough({ api, catalog, catalogError, owner, initialFile, maxUploadBytes, documents,
  documentsError, onLibraryChanged, onCatalogChanged, onSettings, onModels, onClose, onAsk }: {
  api: (path: string) => string;
  catalog?: IntelligenceSettings;
  catalogError?: string;
  owner: boolean;
  initialFile?: File;
  maxUploadBytes?: number;
  documents: DocumentItem[];
  documentsError?: string;
  onLibraryChanged: () => void;
  onCatalogChanged: () => Promise<void>;
  onSettings: () => void;
  onModels: () => void;
  onClose: () => void;
  onAsk: (document: DocumentItem, question?: string) => void;
}) {
  const [source, setSource] = useState<SelectedSource | undefined>(initialFile);
  const [imported, setImported] = useState<DocumentItem>();
  const [modelId, setModelId] = useState("");
  const [addingProvider, setAddingProvider] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const endpoint = api("/api/intelligence/embeddings");
  const { data: embeddings, error: embeddingError, reload: reloadEmbeddings } = useRemote<EmbeddingState>(endpoint);
  const migration = embeddings?.migration;
  const activating = migration?.status === "queued" || migration?.status === "running";
  const canIndex = embeddings?.active?.available === true;
  const models = catalog?.models.filter((model) =>
    model.modelType === "embedding" && unavailableModelReason(model, catalog.connections) === null) ?? [];
  const selectedModel = models.find(({ id }) => id === modelId)?.id ?? (models.length === 1 ? models[0].id : "");
  const document = documents.find(({ id }) => id === imported?.id);
  const current = document ?? imported;
  const title = source === "sample" ? sampleName : source?.name;

  useEffect(() => {
    if (!activating) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      await reloadEmbeddings(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), 1250);
    }
    timer = setTimeout(() => void refresh(), 1250);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [activating, reloadEmbeddings]);

  function choose(next?: SelectedSource) {
    if (next === "sample" && fileInput.current) fileInput.current.value = "";
    setSource(next);
    setError("");
  }

  async function activate(model: string) {
    if (busy || !model) return;
    setBusy(true);
    setError("");
    try {
      await request(endpoint, json("POST", { modelId: model, initial: true }));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      await reloadEmbeddings();
      setBusy(false);
    }
  }

  async function indexSource() {
    if (!source || !canIndex || busy) return;
    setBusy(true);
    setError("");
    try {
      let file = source;
      if (source === "sample") {
        const response = await fetch("/samples/cognelle-release-checklist.pdf");
        if (!response.ok) throw new Error("The sample PDF could not be loaded. Try again or choose your own file.");
        file = new File([await response.blob()], sampleName, { type: "application/pdf" });
      }
      if (!(file instanceof File) || !isSupportedSourceFile(file.name)) throw new Error(`Choose a ${sourceFileTypes} file.`);
      if (maxUploadBytes !== undefined && file.size > maxUploadBytes) {
        throw new Error(`Choose a file smaller than ${formatBytes(maxUploadBytes)}.`);
      }
      const result = await uploadDocument(api("/api/documents"), file);
      setImported(result.document);
      onLibraryChanged();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function retryDocument() {
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      await request(api(`/api/documents/${current.id}/retry`), { method: "POST" });
      onLibraryChanged();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  if (addingProvider && catalog) {
    return <ProviderSetup catalog={catalog} api={api} modelType="embedding"
      onClose={() => setAddingProvider(false)} onChanged={onCatalogChanged} onSettings={onSettings} onModels={onModels}
      onDone={(id) => { setAddingProvider(false); void activate(id); }} />;
  }

  return (
    <Dialog open title="Try your first cited answer" className="mobile-sheet"
      onOpenChange={(open) => { if (!open) onClose(); }} dismissable={!busy}>
      <div className="dialog-form">
        {!current && (
          <>
            <label className="field">Choose a document
              <input ref={fileInput} type="file" accept={sourceFileAccept} disabled={busy} onChange={({ target }) => choose(target.files?.[0])} />
            </label>
            <Button className="walkthrough-sample" disabled={busy} aria-pressed={source === "sample"} onClick={() => choose("sample")}>
              <FileText /> Use sample PDF
            </Button>
            {title && <p className="metadata walkthrough-name" role="status">{title}</p>}
          </>
        )}
        {source && !current && !canIndex && (
          <section className="walkthrough-embedding" aria-label="Embedding setup">
            <h3>Set up Library indexing</h3>
            <p className="metadata">An embedding model helps Cognelle find relevant passages. Your provider processes document text during indexing.</p>
            {busy || (!embeddings && !embeddingError) || activating ? (
              <p className="metadata" role="status">{activating || busy ? "Preparing the embedding model…" : "Checking Library indexing…"}</p>
            ) : embeddingError ? (
              <p className="form-error" role="alert">{embeddingError} <button className="button-text" onClick={() => void reloadEmbeddings()}>Try again</button></p>
            ) : !owner ? (
              <p className="metadata">Ask the workspace owner to set up Library indexing.</p>
            ) : (
              <>
                {migration?.status === "failed" && migration.errorMessage && <p className="form-error" role="alert">{migration.errorMessage}</p>}
                {models.length > 0 && (
                  <label className="field">Embedding model
                    <select value={selectedModel} onChange={({ target }) => setModelId(target.value)}>
                      <option value="">Choose a model</option>
                      {models.map((model) => <option key={model.id} value={model.id}>{model.displayName} · {providerLabels[model.provider]}</option>)}
                    </select>
                  </label>
                )}
                {catalogError && <p className="form-error" role="alert">{catalogError} <button className="button-text" onClick={() => void onCatalogChanged()}>Try again</button></p>}
                {!catalog && !catalogError && <p className="metadata" role="status">Loading available models…</p>}
                {catalog && (models.length > 0 ? (
                  <Button variant="default" disabled={!selectedModel} onClick={() => void activate(selectedModel)}>Enable indexing</Button>
                ) : (
                  <Button variant="default" onClick={() => setAddingProvider(true)}>Connect an embedding provider</Button>
                ))}
              </>
            )}
          </section>
        )}
        {current && (
          <div className="walkthrough-document">
            <p className="walkthrough-name"><strong>{current.name}</strong></p>
            <div role="status"><Status status={current.stage ?? current.status} /></div>
            {current.status !== "ready" && current.status !== "failed" && current.progress != null && (
              <progress aria-label="Document indexing progress" max={100} value={current.progress} />
            )}
            {current.errorMessage && <p className="form-error" role="alert">{current.errorMessage}</p>}
            {documentsError && <p className="form-error" role="alert">{documentsError} <button className="button-text" onClick={onLibraryChanged}>Refresh status</button></p>}
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {!current && source && canIndex && <Button variant="default" disabled={busy} onClick={() => void indexSource()}>{busy ? "Importing…" : "Index document"}</Button>}
          {current?.status === "failed" && <Button disabled={busy} onClick={() => void retryDocument()}>Retry indexing</Button>}
          {document?.status === "ready" && (
            <Button variant="default" onClick={() => onAsk(document, source === "sample" ? sampleQuestion : undefined)}>Open question in chat</Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
