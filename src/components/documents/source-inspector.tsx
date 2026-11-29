"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Maximize2, Minimize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Status } from "@/components/ui/status";
import type { Citation, DocumentItem } from "@/lib/contracts";
import { formatBytes, formatDocumentDate } from "./document-format";

const PdfPreview = dynamic(() => import("./pdf-preview"), {
  ssr: false,
  loading: () => <div className="skeleton pdf-skeleton" role="status" aria-label="Loading PDF viewer" />,
});

function subscribeDesktop(callback: () => void) {
  const query = matchMedia("(min-width: 1280px)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function isDesktop() {
  return matchMedia("(min-width: 1280px)").matches;
}

export type SourceSelection = {
  documentId: string;
  page: number;
  citation?: Citation;
};

export function SourceInspector({
  workspaceId, selection, documents, loaded, onClose, onPageChange, width, onWidthChange,
}: {
  workspaceId: string;
  selection: SourceSelection;
  documents: DocumentItem[];
  loaded: boolean;
  onClose: () => void;
  onPageChange: (page: number) => void;
  width: "standard" | "wide";
  onWidthChange: () => void;
}) {
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => false);
  const [expanded, setExpanded] = useState(false);
  const doc = documents.find(({ id }) => id === selection.documentId);
  const title = doc?.name ?? selection.citation?.name ?? "Document";
  const content = (
    <InspectorContent key={selection.documentId}
      workspaceId={workspaceId} selection={selection} document={doc}
      loaded={loaded} onPageChange={onPageChange} />
  );

  if (!desktop) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title="Sources"
        className={`inspector-sheet ${expanded ? "inspector-sheet-expanded" : ""}`}>
        <Button className="inspector-expand" size="small" variant="ghost" onClick={() => setExpanded((value) => !value)}>
          {expanded ? <Minimize2 /> : <Maximize2 />} {expanded ? "Reduce" : "Expand"}
        </Button>
        <h3 className="source-filename" title={title}>{title}</h3>
        {content}
      </Dialog>
    );
  }

  return (
    <aside className="source-inspector glass glass-frosted" aria-label="Sources">
      <header className="inspector-heading">
        <h2>Sources</h2>
        <div>
          <Button size="icon" variant="ghost" onClick={onWidthChange}
            title={width === "standard" ? "Widen inspector" : "Use standard inspector width"}
            aria-label={width === "standard" ? "Widen inspector" : "Use standard inspector width"}>
            {width === "standard" ? <Maximize2 /> : <Minimize2 />}
          </Button>
          <Button size="icon" variant="ghost" aria-label="Close sources" title="Close sources" onClick={onClose}><X /></Button>
        </div>
      </header>
      <h3 className="source-filename" title={title}>{title}</h3>
      {content}
    </aside>
  );
}

function InspectorContent({
  workspaceId, selection, document: documentItem, loaded, onPageChange,
}: {
  workspaceId: string;
  selection: SourceSelection;
  document: DocumentItem | undefined;
  loaded: boolean;
  onPageChange: (page: number) => void;
}) {
  const url = `/api/documents/${selection.documentId}/content?workspaceId=${workspaceId}`;
  const [text, setText] = useState<string>();
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [previewError, setPreviewError] = useState("");
  const [markElement, setMarkElement] = useState<HTMLElement | null>(null);
  const showPdfError = useCallback(() => setPreviewError("This PDF could not be previewed. Try downloading the original."), []);

  const unavailable = selection.citation?.available === false || (loaded && !documentItem);
  const pdf = documentItem?.mimeType === "application/pdf";
  const canPreview = documentItem?.status === "ready";
  const pages = pageCount || documentItem?.pages || 0;
  const page = pages ? Math.min(selection.page, pages) : selection.page;
  const citation = selection.citation;

  useEffect(() => {
    if (!canPreview || pdf || unavailable) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal, cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("This text could not be loaded.");
        return response.text();
      })
      .then((body) => { if (!controller.signal.aborted) setText(body); })
      .catch(() => {
        if (!controller.signal.aborted) setPreviewError("This text could not be loaded. Try downloading the original.");
      });
    return () => controller.abort();
  }, [canPreview, pdf, unavailable, url]);

  useEffect(() => {
    markElement?.scrollIntoView({ block: "nearest" });
  }, [markElement, citation?.chunkId]);

  if (unavailable) {
    return <div className="source-unavailable"><Status status="unavailable" /><p>This document has been removed or is no longer available.</p></div>;
  }

  const index = text && citation
    ? text.slice(citation.startOffset, citation.endOffset) === citation.excerpt
      ? citation.startOffset
      : text.indexOf(citation.excerpt)
    : -1;

  return (
    <>
      <div className="source-controls">
        {pdf && canPreview && (
          <>
            <Button size="icon" variant="ghost" aria-label="Previous page" title="Previous page" disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}><ChevronLeft /></Button>
            <span className="metadata tabular">Page {page}{pages > 0 ? ` of ${pages}` : ""}</span>
            <Button size="icon" variant="ghost" aria-label="Next page" title="Next page" disabled={pages === 0 || page >= pages}
              onClick={() => onPageChange(page + 1)}><ChevronRight /></Button>
            <Button size="icon" variant="ghost" aria-label="Zoom out" title="Zoom out" disabled={zoom <= 100}
              onClick={() => setZoom((value) => value - 25)}><ZoomOut /></Button>
            <Button size="icon" variant="ghost" aria-label="Zoom in" title="Zoom in" disabled={zoom >= 200}
              onClick={() => setZoom((value) => value + 25)}><ZoomIn /></Button>
          </>
        )}
        {documentItem && !pdf && <span className="metadata"><FileText size={13} /> Plain text</span>}
        {documentItem && !canPreview && <Status status={documentItem.stage ?? documentItem.status} />}
        {canPreview && (
          <Button asChild size="icon" variant="ghost" className="source-download" aria-label="Download document" title="Download document">
            <a href={`${url}&download=1`} download={documentItem?.name}><Download /></a>
          </Button>
        )}
      </div>
      <div className="source-scroll">
        {documentItem && !citation && (
          <details className="source-document-details">
            <summary>Document details</summary>
            <dl className="source-metrics">
              <div><dt>File size</dt><dd>{formatBytes(documentItem.bytes)}</dd></div>
              <div><dt>Modified</dt><dd>{formatDocumentDate(documentItem.updatedAt)}</dd></div>
              {documentItem.pages != null && <div><dt>Pages</dt><dd>{documentItem.pages}</dd></div>}
            </dl>
          </details>
        )}
        {citation && (
          <section className="source-excerpt" aria-label="Supporting excerpt">
            <p className="metadata">Source {citation.number}{citation.page ? ` · Page ${citation.page}` : ""}</p>
            <blockquote>{citation.excerpt}</blockquote>
            <details className="source-retrieval-details">
              <summary>Retrieval details</summary>
              <dl className="source-metrics">
                <div><dt>Estimated tokens</dt><dd>{citation.tokenEstimate}</dd></div>
                {citation.semanticSimilarity != null && <div><dt>Cosine similarity</dt><dd>{citation.semanticSimilarity.toFixed(3)}</dd></div>}
                {citation.keywordRank != null && <div><dt>Keyword rank</dt><dd>{citation.keywordRank.toFixed(4)}</dd></div>}
                {citation.rrfScore != null && <div><dt>RRF score</dt><dd>{citation.rrfScore.toFixed(4)}</dd></div>}
              </dl>
            </details>
          </section>
        )}
        {previewError ? (
          <p className="form-error" role="alert">{previewError}</p>
        ) : !loaded ? (
          <div className="skeleton pdf-skeleton" role="status" aria-label="Loading source" />
        ) : canPreview && pdf ? (
          <PdfPreview url={url} page={page} zoom={zoom / 100} onPageCount={setPageCount} onError={showPdfError} />
        ) : canPreview ? (
          text === undefined ? <div className="skeleton" role="status" aria-label="Loading text" /> :
            <pre className="text-preview">
              {index >= 0 && citation ? <>
                {text.slice(0, index)}<mark ref={setMarkElement}>{citation.excerpt}</mark>{text.slice(index + citation.excerpt.length)}
              </> : text}
            </pre>
        ) : <p className="metadata">{documentItem?.errorMessage || "A preview will be available after this document is indexed."}</p>}
      </div>
    </>
  );
}
