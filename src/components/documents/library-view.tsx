"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, BookOpen, ChevronDown, ClipboardPaste, Ellipsis, FilePlus2, FileText, Folder, FolderPlus, Folders, MessageCircle, Search, Trash2, Upload } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Status } from "@/components/ui/status";
import { errorText, json, request } from "@/components/workspace/client-api";
import { writtenSourceCharacterLimit, type WrittenSourceType } from "@/lib/source-types";
import type { CollectionItem, DocumentItem, WorkspaceSettings } from "@/lib/contracts";

import { formatBytes, formatDocumentDate } from "./document-format";
import { uploadDocument } from "./document-import";
import { isSupportedSourceFile, sourceFileAccept, sourceFileTypes } from "./source-files";

function FileType({ document }: { document: DocumentItem }) {
  const labels = { pdf: "PDF", text: "TXT", markdown: "MD", docx: "DOCX", csv: "CSV", note: "Note", pasted_text: "TXT" };
  const type = document.sourceType ? labels[document.sourceType]
    : document.mimeType === "application/pdf" ? "PDF" : document.name.toLowerCase().endsWith(".md") ? "MD" : "TXT";
  return <span className={`file-type file-type-${type.toLowerCase()}`} aria-label={type}><FileText aria-hidden="true" /><span aria-hidden="true">{type}</span></span>;
}

export function UploadDialog({
  api, limits, initialFiles, onImported, onClose,
}: {
  api: (path: string) => string;
  limits?: WorkspaceSettings["limits"];
  initialFiles: File[];
  onImported: () => void;
  onClose: () => void;
}) {
  const [files, setFiles] = useState(initialFiles);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<string[]>([]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!files.length || pending) return;
    setPending(true);
    setError("");
    setMessages([]);
    const invalid = files.find((file) => !isSupportedSourceFile(file.name) ||
      (limits?.maxUploadBytes !== undefined && file.size > limits.maxUploadBytes));
    if (invalid) {
      setError(`${invalid.name} does not meet the import limits.`);
      setPending(false);
      return;
    }

    const done: string[] = [];
    let completed = 0;
    try {
      for (const file of files) {
        const result = await uploadDocument(api("/api/documents"), file);
        completed++;
        done.push(result.duplicate ? `${file.name} is already in your Library.` : `${result.document.name} was queued for indexing.`);
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      if (completed > 0) {
        setFiles((current) => current.slice(completed));
        setMessages(done);
        onImported();
      }
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title="Import documents"
      description={limits ? `${sourceFileTypes}. Up to ${formatBytes(limits.maxUploadBytes)} per file and ${limits.maxPdfPages} pages per PDF.` : `Choose a ${sourceFileTypes} file.`}
      dismissable={!pending}>
      <form className="dialog-form" onSubmit={submit}>
        <label className="field">
          <span>Choose documents</span>
          <input type="file" multiple accept={sourceFileAccept}
            disabled={pending} onChange={({ target }) => {
              setFiles(Array.from(target.files ?? []));
              setError("");
              setMessages([]);
            }} />
        </label>
        {initialFiles.length > 0 && files.length > 0 && <ul className="upload-messages">
          {files.map((file) => <li key={`${file.name}-${file.lastModified}`}>{file.name}</li>)}
        </ul>}
        {messages.length > 0 && <ul role="status" className="upload-messages">{messages.map((message, index) => <li key={index}>{message}</li>)}</ul>}
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="dialog-actions">
          <Button disabled={pending} onClick={onClose}>{messages.length > 0 && !files.length ? "Done" : "Cancel"}</Button>
          <Button variant="default" type="submit" disabled={!files.length || pending}>
            <Upload /> {pending ? "Importing…" : "Import"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function LibraryView({
  api, documents, collections, collectionId, setCollectionId, collectionsView, selectedId, loading, error,
  onImport, onPreview, onReload, onWalkthrough, onAsk,
}: {
  api: (path: string) => string;
  documents: DocumentItem[];
  collections: CollectionItem[];
  collectionId: string | null;
  collectionsView: boolean;
  setCollectionId: (id: string | null) => void;
  selectedId?: string;
  loading: boolean;
  error?: string;
  onImport: (files?: File[]) => void;
  onPreview: (id: string) => void;
  onReload: () => void;
  onWalkthrough: (file?: File) => void;
  onAsk: (document: DocumentItem) => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const [status, setStatus] = useState("");
  const [deleting, setDeleting] = useState<DocumentItem>();
  const [collectionDialog, setCollectionDialog] = useState<"new" | CollectionItem>();
  const [textSource, setTextSource] = useState<WrittenSourceType>();
  const [pending, setPending] = useState<string>();
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const activeCollection = collections.find(({ id }) => id === collectionId);
  const firstLibrary = !collectionsView && !activeCollection && !documents.length && !loading && !error;
  const needle = query.trim().toLocaleLowerCase();
  const visible = documents.filter((document) => {
    const statusMatch = status === "active"
      ? !["ready", "failed", "deleting"].includes(document.status)
      : !status || document.status === status;
    return statusMatch && document.name.toLocaleLowerCase().includes(needle)
      && (!activeCollection || activeCollection.documentIds.includes(document.id));
  }).sort((left, right) => {
    if (sort === "name") return left.name.localeCompare(right.name);
    if (sort === "size") return right.bytes - left.bytes;
    if (sort === "status") return left.status.localeCompare(right.status) || left.name.localeCompare(right.name);
    return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
  });

  async function mutate(document: DocumentItem, method: "DELETE" | "POST") {
    if (pending) return;
    setPending(document.id);
    setActionError("");
    setNotice("");
    try {
      const suffix = method === "POST" ? "/retry" : "";
      await request(api(`/api/documents/${document.id}${suffix}`), { method });
      setNotice(method === "POST" ? `${document.name} was queued again.` : `${document.name} was removed.`);
      setDeleting(undefined);
      onReload();
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setPending(undefined);
    }
  }

  const collectionEditor = collectionDialog && (
    <CollectionDialog key={collectionDialog === "new" ? "new" : collectionDialog.id}
      collection={collectionDialog === "new" ? undefined : collectionDialog}
      documents={documents} api={api} onClose={() => setCollectionDialog(undefined)}
      onSave={(id) => {
        setCollectionDialog(undefined);
        setCollectionId(id);
        onReload();
      }} />
  );

  if (collectionsView && !activeCollection) {
    return (
      <section className="view library-view">
        <header className="view-heading">
          <div><h1>Collections</h1><p>Group Library sources for reuse in Ask and Lab.</p></div>
          <Button variant="default" onClick={() => setCollectionDialog("new")}><FolderPlus /> New collection</Button>
        </header>
        {error && <p role="alert" className="form-error">{error} <button className="button-text" onClick={onReload}>Try again</button></p>}
        {collections.length > 0 ? (
          <ul className="collection-directory" aria-label="Collections">
            {collections.map((collection) => (
              <li key={collection.id}>
                <button className="collection-entry" onClick={() => setCollectionId(collection.id)}>
                  <Folder aria-hidden="true" /><span>{collection.name}</span>
                  <small>{collection.documentIds.length} {collection.documentIds.length === 1 ? "source" : "sources"}</small>
                </button>
                <Button size="icon" variant="ghost" aria-label={`Manage ${collection.name}`} onClick={() => setCollectionDialog(collection)}><Ellipsis /></Button>
              </li>
            ))}
          </ul>
        ) : !loading && !error && (
          <div className="empty-panel"><span className="section-icon"><Folders aria-hidden="true" /></span>
            <h2>No collections yet</h2><p>Create a collection to group related sources.</p>
          </div>
        )}
        {collectionEditor}
      </section>
    );
  }

  return (
    <section className="view library-view">
      {collectionsView && (
        <Button variant="ghost" size="small" className="collection-back" onClick={() => setCollectionId(null)}><ArrowLeft /> Collections</Button>
      )}
      <header className="view-heading library-heading">
        <div><h1>{collectionsView && activeCollection ? activeCollection.name : "Library"}</h1>
          {!collectionsView && <p>Manage the documents Cognelle can search and cite.</p>}</div>
        <div className="library-heading-actions">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button><FilePlus2 /> Add text <ChevronDown /></Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="menu-panel glass glass-frosted glass-filter glass-transient" align="end" sideOffset={5}>
                <DropdownMenu.Item className="menu-item" onSelect={() => setTextSource("note")}><FilePlus2 /> New note</DropdownMenu.Item>
                <DropdownMenu.Item className="menu-item" onSelect={() => setTextSource("pasted_text")}><ClipboardPaste /> Paste text</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <Button variant={firstLibrary ? "outline" : "default"} onClick={() => onImport()}><Upload /> Import</Button>
        </div>
      </header>

      <div className="collection-toolbar" aria-label="Collections">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button size="small"><Folder /> <span>{activeCollection?.name ?? "All documents"}</span> <ChevronDown /></Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu-panel glass glass-frosted glass-filter glass-transient" align="start" sideOffset={6}>
              <DropdownMenu.Label className="menu-label">Collections</DropdownMenu.Label>
              <DropdownMenu.RadioGroup value={collectionId ?? ""} onValueChange={(value) => setCollectionId(value || null)}>
                <DropdownMenu.RadioItem className="menu-item" value="">All documents</DropdownMenu.RadioItem>
                {collections.map((item) => <DropdownMenu.RadioItem className="menu-item" value={item.id} key={item.id}>{item.name}</DropdownMenu.RadioItem>)}
              </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <Button size="small" variant="ghost" onClick={() => setCollectionDialog("new")}><FolderPlus /> New collection</Button>
        {activeCollection && <Button size="small" variant="ghost" onClick={() => setCollectionDialog(activeCollection)}>Manage collection</Button>}
      </div>

      <div className="library-filters">
        <label className="search-field"><Search aria-hidden="true" />
          <input type="search" value={query} aria-label="Search Library" placeholder="Search documents…" onChange={({ target }) => setQuery(target.value)} />
        </label>
        <label>
          <span className="sr-only">Filter by status</span>
          <select className="input" value={status} onChange={({ target }) => setStatus(target.value)}>
            <option value="">All statuses</option>
            <option value="ready">Ready</option>
            <option value="active">In progress</option>
${''}            <option value="failed">Failed</option>
          </select>
        </label>
        <label>
          <span className="sr-only">Sort documents</span>
          <select className="input" value={sort} onChange={({ target }) => setSort(target.value)}>
            <option value="newest">Newest first</option>
            <option value="name">Name</option>
            <option value="size">Size</option>
            <option value="status">Status</option>
          </select>
        </label>
      </div>

      {error && <p role="alert" className="form-error">{error} <button className="button-text" onClick={onReload}>Try again</button></p>}
      {actionError && !deleting && <p role="alert" className="form-error">{actionError}</p>}
      {notice && <p className="library-notice metadata" role="status">{notice}</p>}
      {loading ? (
        <div aria-busy="true" aria-label="Loading documents"><div className="skeleton" /><div className="skeleton" /></div>
      ) : !documents.length && !error ? (
        <div className="empty-panel library-drop" data-dragging={dragging}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const files = Array.from(event.dataTransfer.files);
            if (files.length === 1 && !collectionsView && !activeCollection) onWalkthrough(files[0]);
            else if (files.length) onImport(files);
          }}>
          <span className="section-icon"><BookOpen aria-hidden="true" /></span>
          {firstLibrary ? (
            <>
              <h2>Try your first cited answer</h2>
              <p>Add a document or try a sample PDF. Then ask a question and open the passage behind the answer.</p>
              <Button variant="default" onClick={() => onWalkthrough()}><BookOpen /> Get started</Button>
            </>
          ) : (
            <>
              <h2>Import your first document</h2>
              <p>Choose a {sourceFileTypes} file, or drop it here.</p>
              <Button onClick={() => onImport()}><Upload /> Choose documents</Button>
            </>
          )}
        </div>
      ) : visible.length > 0 ? (
        <div className="library-table-wrap">
          <table className="library-table">
            <caption className="sr-only">Library documents</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Status</th><th scope="col" className="document-extra">Pages</th><th scope="col" className="document-extra">Size</th><th scope="col" className="document-extra">Modified</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {visible.map((document) => (
                <tr key={document.id} data-selected={document.id === selectedId}>
                  <td>
                    <button className="document-name" onClick={() => onPreview(document.id)} title={document.name}>
                      <FileType document={document} />
                      <span><strong>{document.name}</strong>{document.errorMessage && <small>{document.errorMessage}</small>}</span>
                    </button>
                  </td>
                  <td><Status status={pending === document.id && deleting?.id === document.id ? "deleting" : document.stage ?? document.status} />
                    {document.status !== "ready" && document.progress != null && document.progress > 0 && <small className="document-progress"> {Math.round(document.progress)}%</small>}
                  </td>
                  <td className="document-extra tabular">{document.pages ?? "N/A"}</td>
                  <td className="document-extra tabular">{formatBytes(document.bytes)}</td>
                  <td className="document-extra">{formatDocumentDate(document.updatedAt)}</td>
                  <td>
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <Button size="icon" variant="ghost" aria-label={`Actions for ${document.name}`} disabled={pending === document.id}><Ellipsis /></Button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content className="menu-panel glass glass-frosted glass-filter glass-transient" align="end" sideOffset={5}>
                          <DropdownMenu.Item className="menu-item" onSelect={() => onPreview(document.id)}><FileText /> View document</DropdownMenu.Item>
                          {document.status === "ready" && (
                            <DropdownMenu.Item className="menu-item" onSelect={() => onAsk(document)}><MessageCircle /> Ask about this document</DropdownMenu.Item>
                          )}
                          {document.status === "failed" && <DropdownMenu.Item className="menu-item" onSelect={() => void mutate(document, "POST")}>Retry ingestion</DropdownMenu.Item>}
                          <DropdownMenu.Item className="menu-item danger-text" onSelect={() => {
                            setActionError("");
                            setDeleting(document);
                          }}><Trash2 /> Delete document</DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !error ? (
        <div className="empty-panel">
          <h2>{activeCollection && !needle && !status ? "This collection is empty" : "No matching documents"}</h2>
          {activeCollection && !needle && !status
            ? <Button onClick={() => setCollectionDialog(activeCollection)}>Add documents</Button>
            : <Button onClick={() => { setQuery(""); setStatus(""); }}>Clear filters</Button>}
        </div>
      ) : null}

      {deleting && (
        <Dialog open onOpenChange={(open) => { if (!open) setDeleting(undefined); }} title="Delete document"
          description={`Remove ${deleting.name} from this workspace? Its existing citations will become unavailable.`}
          dismissable={!pending}>
          {actionError && <p role="alert" className="form-error">{actionError}</p>}
          <div className="dialog-actions">
            <Button disabled={!!pending} onClick={() => setDeleting(undefined)}>Cancel</Button>
            <Button variant="danger" disabled={!!pending} onClick={() => void mutate(deleting, "DELETE")}>Delete document</Button>
          </div>
        </Dialog>
      )}
      {collectionEditor}
      {textSource && (
        <TextSourceDialog type={textSource} api={api} onClose={() => setTextSource(undefined)} onSaved={(document, duplicate) => {
          setTextSource(undefined);
          setNotice(duplicate ? `${document.name} is already in the Library.` : `${document.name} was queued for indexing.`);
          onReload();
        }} />
      )}
    </section>
  );
}

function CollectionDialog({
  collection, documents, api, onClose, onSave,
}: {
  collection?: CollectionItem;
  documents: DocumentItem[];
  api: (path: string) => string;
  onClose: () => void;
  onSave: (id: string | null) => void;
}) {
  const [name, setName] = useState(collection?.name ?? "");
  const [documentIds, setDocumentIds] = useState(collection?.documentIds ?? []);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      if (collection && confirmDelete) {
        await request(api(`/api/collections/${collection.id}`), { method: "DELETE" });
        onSave(null);
      } else if (collection) {
        const result = await request<{ collection: CollectionItem }>(
          api(`/api/collections/${collection.id}`), json("PATCH", { name, documentIds }),
        );
        onSave(result.collection.id);
      } else {
        const result = await request<{ collection: CollectionItem }>(api("/api/collections"), json("POST", { name }));
        onSave(result.collection.id);
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title={confirmDelete ? "Delete collection" : collection ? "Manage collection" : "New collection"}
      description={confirmDelete ? `Delete ${collection?.name}? Its documents will remain in the Library.` : undefined}
      dismissable={!pending}>
      <form onSubmit={submit} className="dialog-form">
        {!confirmDelete && (
          <label className="field">Collection name
            <input required value={name} maxLength={80} onChange={({ target }) => setName(target.value)} />
          </label>
        )}
        {collection && !confirmDelete && (
          <fieldset>
            <legend className="scope-heading">Documents</legend>
            {documents.length ? (
              <ul className="scope-list">
                {documents.map((document) => (
                  <li key={document.id}><label className="scope-option">
                    <input type="checkbox" checked={documentIds.includes(document.id)}
                      onChange={({ target }) => setDocumentIds((ids) => target.checked ? [...ids, document.id] : ids.filter((id) => id !== document.id))} />
                    <span>{document.name}</span>
                  </label></li>
                ))}
              </ul>
            ) : <p className="metadata">Import documents to add them to this collection.</p>}
          </fieldset>
        )}
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="dialog-actions">
          {collection && !confirmDelete && (
            <Button variant="ghost" className="collection-delete danger-text" disabled={pending} onClick={() => setConfirmDelete(true)}><Trash2 /> Delete collection</Button>
          )}
          <Button disabled={pending} onClick={confirmDelete ? () => setConfirmDelete(false) : onClose}>Cancel</Button>
          <Button type="submit" variant={confirmDelete ? "danger" : "default"} disabled={pending || (!confirmDelete && !name.trim())}>
            {confirmDelete ? "Delete collection" : collection ? "Save changes" : "Create collection"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function TextSourceDialog({ type, api, onClose, onSaved }: {
  type: WrittenSourceType;
  api: (path: string) => string;
  onClose: () => void;
  onSaved: (document: DocumentItem, duplicate: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !name.trim() || !text.trim()) return;
    setPending(true);
    setError("");
    try {
      const { document, duplicate } = await request<{ document: DocumentItem; duplicate: boolean }>(api("/api/documents"), json("POST", {
        sourceType: type, name, text,
      }));
      onSaved(document, duplicate);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open title={type === "note" ? "New note" : "Paste text"} onOpenChange={(open) => { if (!open) onClose(); }}
      dismissable={!pending} description="Save this text as a searchable Library source.">
      <form className="dialog-form" onSubmit={(event) => void submit(event)}>
        <label className="field">Name<input value={name} onChange={({ target }) => setName(target.value)} maxLength={200} required /></label>
        <label className="field">Text<textarea value={text} onChange={({ target }) => setText(target.value)} maxLength={writtenSourceCharacterLimit} required rows={7} /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="default" disabled={pending || !name.trim() || !text.trim()}>{pending ? "Saving…" : "Save to Library"}</Button>
        </div>
      </form>
    </Dialog>
  );
}
