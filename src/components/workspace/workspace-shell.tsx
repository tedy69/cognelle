"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Archive, ChevronRight, MessageCircle, PanelLeft, PanelRightClose, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ChatView, type DraftQuestion, type FirstQuestion, type ScopedDraft } from "@/components/chat/chat-view";
import { LibraryView, UploadDialog } from "@/components/documents/library-view";
import { SourceInspector } from "@/components/documents/source-inspector";
import { json, errorText, request } from "./client-api";
import { ConversationMenu, MobileTabs, navigation, QuickSearch, Sidebar, type ConversationAction, type Section } from "./navigation";
import { useRemote } from "./use-remote";
import { SidebarResize, sidebarMaxWidth, sidebarMinWidth } from "./sidebar-resize";
import { getSettingsSection, type SettingsSection } from "./settings-sections";
import { useMobileKeyboard } from "./use-mobile-keyboard";
import type { IntelligenceSettings } from "@/lib/ai-providers";
import type { Citation, CollectionItem, ConversationItem, DocumentItem, RetrievalChunk, WorkspaceSettings } from "@/lib/contracts";

const LabView = dynamic(() => import("@/components/lab/lab-view"));
const SettingsView = dynamic(() => import("./settings-view"));
const KnowledgeWalkthrough = dynamic(() => import("@/components/documents/knowledge-walkthrough").then(({ KnowledgeWalkthrough }) => KnowledgeWalkthrough));
const emptyDocuments: DocumentItem[] = [];
const emptyConversations: ConversationItem[] = [];
const emptyCollections: CollectionItem[] = [];
const preferenceEvent = "cognelle-layout-preference";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function readId(value: string | null) {
  return value && uuid.test(value) ? value : null;
}

function subscribePreferences(callback: () => void) {
  window.addEventListener(preferenceEvent, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(preferenceEvent, callback);
    window.removeEventListener("storage", callback);
  };
}

function preference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    window.dispatchEvent(new Event(preferenceEvent));
  } catch {}
}

function updateQuery(values: Record<string, string | null>, mode: "push" | "replace" = "push") {
  const current = new URL(window.location.href);
  const params = current.searchParams;
  for (const [key, value] of Object.entries(values)) {
    if (value !== null) params.set(key, value);
    else params.delete(key);
  }
  const url = current.pathname + current.search;
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

export function WorkspaceShell({
  workspace, user, children,
}: {
  workspace: { id: string; name: string };
  user: { name: string; email: string };
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const base = `/w/${workspace.id}`;
  const section: Section = navigation.find(({ id }) => pathname === `${base}/${id}`)?.id ?? "chat";
  const conversationId = section === "chat" ? readId(search.get("conversation")) : null;
  const archiveView = section === "chat" && search.get("view") === "archive";
  const collectionsView = section === "library" && search.get("view") === "collections";
  const settingsSection = getSettingsSection(search.get("section"));
  const documentId = readId(search.get("document"));
  const collectionId = section === "library" ? readId(search.get("collection")) : null;
  const page = Math.max(1, Math.min(1000, Number.parseInt(search.get("page") ?? "1", 10) || 1));
  const previewTrigger = useRef<HTMLElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  useMobileKeyboard(shell);
  const [citation, setCitation] = useState<Citation>();
  const [drawer, setDrawer] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [upload, setUpload] = useState<File[]>();
  const [walkthrough, setWalkthrough] = useState<{ file?: File }>();
  const [action, setAction] = useState<ConversationAction>();
  const [actionNotice, setActionNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [chatRevision, setChatRevision] = useState(0);
  const archiveWrite = useRef(false);
  const [firstQuestion, setFirstQuestion] = useState<FirstQuestion>();
  const [scopedDraft, setScopedDraft] = useState<ScopedDraft>();
  const [draftVersion, setDraftVersion] = useState(0);
  const [workspaceName, setWorkspaceName] = useState(workspace.name);
  const sidebarWidth = useSyncExternalStore(subscribePreferences, () => {
    const stored = Number(preference("cognelle-sidebar-width"));
    return stored >= sidebarMinWidth && stored <= sidebarMaxWidth ? stored : 246;
  }, () => 246);
  const hidden = useSyncExternalStore(subscribePreferences, () => preference("cognelle-sidebar") === "hidden", () => false);
  const inspectorWidth = useSyncExternalStore<"wide" | "standard">(subscribePreferences, () => preference("cognelle-sources-width") === "wide" ? "wide" : "standard", () => "standard");
  const shortcut = useSyncExternalStore(() => () => {}, () => /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K", () => "Ctrl K");

  const api = useCallback((path: string) => `${path}?workspaceId=${workspace.id}`, [workspace.id]);
  const docs = useRemote<{ documents: DocumentItem[] }>(api("/api/documents"));
  const chats = useRemote<{ conversations: ConversationItem[] }>(api("/api/conversations"));
  const settings = useRemote<WorkspaceSettings>(api("/api/workspace"));
  const catalog = useRemote<IntelligenceSettings>(api("/api/intelligence"));
  const groups = useRemote<{ collections: CollectionItem[] }>(api("/api/collections"));
  const documents = docs.data?.documents ?? emptyDocuments;
  const conversations = chats.data?.conversations ?? emptyConversations;
  const collections = groups.data?.collections ?? emptyCollections;
  const activeChat = conversations.find(({ id }) => id === conversationId);
  const recent = conversations.filter(({ archivedAt }) => !archivedAt);
  const archived = conversations.filter(({ archivedAt }) => archivedAt);
  const poll = documents.some(({ status }) => status !== "ready" && status !== "failed");
  const activeCitation = citation?.documentId === documentId ? citation : undefined;
  const selection = documentId ? { documentId, page, citation: activeCitation } : undefined;
  const { reload: reloadDocuments } = docs;
  const { reload: reloadConversations } = chats;
  const { reload: reloadSettings } = settings;
  const { reload: reloadCatalog } = catalog;
  const { reload: reloadCollections } = groups;

  useEffect(() => {
    if (!poll) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      await reloadDocuments(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), 1250);
    }
    timer = setTimeout(() => void refresh(), 1250);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [poll, reloadDocuments]);

  const openSearch = useCallback(() => {
    setDrawer(false);
    setSearchOpen(true);
  }, []);
  const openUpload = useCallback((files: File[] = []) => setUpload(files), []);
  const closeInspector = useCallback(() => {
    setCitation(undefined);
    updateQuery({ document: null, page: null }, "replace");
    requestAnimationFrame(() => {
      if (previewTrigger.current?.isConnected) previewTrigger.current.focus();
    });
  }, []);
  const toggleSidebar = useCallback(() => {
    if (matchMedia("(min-width: 1024px)").matches) savePreference("cognelle-sidebar", hidden ? "visible" : "hidden");
    else setDrawer((value) => !value);
  }, [hidden]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.repeat) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
      } else if (event.altKey && event.shiftKey && event.code === "KeyB") {
        event.preventDefault();
        toggleSidebar();
      } else if (event.key === "Escape" && documentId && !drawer && !searchOpen && !upload && !action
        && matchMedia("(min-width: 1280px)").matches && !document.querySelector('[role="dialog"], [role="menu"]')) {
        closeInspector();
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [action, closeInspector, documentId, drawer, openSearch, searchOpen, toggleSidebar, upload]);

  const showDocument = useCallback((id: string, startPage = 1, source?: Citation) => {
    if (document.activeElement instanceof HTMLElement) previewTrigger.current = document.activeElement;
    setCitation(source);
    updateQuery({ document: id, page: String(startPage) }, "replace");
  }, []);

  const showCitation = useCallback((source: Citation) => {
    showDocument(source.documentId, source.page ?? 1, source);
  }, [showDocument]);

  const showResult = useCallback(({ text, rank, ...chunk }: RetrievalChunk) => {
    showCitation({ ...chunk, number: rank, excerpt: text, available: true });
  }, [showCitation]);

  const startNewChat = useCallback(() => {
    setDraftVersion((value) => value + 1);
    setScopedDraft(undefined);
    setDrawer(false);
    setCitation(undefined);
    if (section === "chat") updateQuery({ conversation: null, document: null, page: null, view: null });
    else router.push(`${base}/chat`);
  }, [base, router, section]);

  const askAboutDocument = useCallback((document: DocumentItem, question = "What are the main points in this document? Cite the relevant passages.") => {
    setWalkthrough(undefined);
    setCitation(undefined);
    setScopedDraft({ text: question, documentId: document.id });
    setDraftVersion((value) => value + 1);
    router.push(`${base}/chat`);
  }, [base, router]);

  const startQuestion = useCallback(async ({ text, mode, documentIds, collectionIds, modelId, attachments }: DraftQuestion) => {
    const initialUrl = location.href;
    const { conversation } = await request<{ conversation: ConversationItem }>(
      api("/api/conversations"), json("POST", { mode, documentIds, collectionIds, modelId }),
    );
    if (location.href === initialUrl) {
      setFirstQuestion({ text, conversationId: conversation.id, attachments });
      setScopedDraft(undefined);
      updateQuery({ conversation: conversation.id, document: null, page: null, view: null }, "replace");
    }
    void reloadConversations();
  }, [api, reloadConversations]);

  const navigateSettings = useCallback((id: SettingsSection, modelId?: string) => {
    const query = new URLSearchParams({ section: id, ...(modelId ? { model: modelId } : {}) });
    router.push(`${base}/settings?${query.toString()}`);
  }, [base, router]);
  const openProviderSettings = useCallback(() => navigateSettings("providers"), [navigateSettings]);
  const consumeFirst = useCallback(() => setFirstQuestion(undefined), []);
  const conversationChanged = useCallback(() => {
    void reloadConversations();
    void reloadSettings();
  }, [reloadConversations, reloadSettings]);
  const libraryChanged = useCallback(() => {
    void reloadDocuments();
    void reloadCollections();
  }, [reloadDocuments, reloadCollections]);

  const actOnConversation = useCallback(async (item: ConversationAction) => {
    setActionNotice("");
    setActionError("");
    if (item.kind !== "archive" && item.kind !== "restore") {
      setAction(item);
      return;
    }
    if (archiveWrite.current) return;
    archiveWrite.current = true;
    const archiving = item.kind === "archive";
    const initialUrl = location.href;
    try {
      await request(api(`/api/conversations/${item.conversation.id}`), json("PATCH", { archived: archiving }));
      await reloadConversations();
      if (location.href === initialUrl && item.conversation.id === conversationId) {
        setCitation(undefined);
        updateQuery(archiving
          ? { view: "archive", conversation: null, document: null, page: null }
          : { view: null, conversation: conversationId, document: null, page: null }, "replace");
        setChatRevision((version) => version + 1);
      }
      setActionNotice(archiving ? "Conversation archived." : "Conversation restored.");
    } catch (failure) {
      setActionError(errorText(failure));
    } finally {
      archiveWrite.current = false;
    }
  }, [api, conversationId, reloadConversations]);
  const restoreConversation = useCallback((conversation: ConversationItem) => {
    void actOnConversation({ kind: "restore", conversation });
  }, [actOnConversation]);

  const routeTitle = archiveView ? "Archived" : collectionsView ? "Collections" : navigation.find(({ id }) => id === section)?.title ?? "Cognelle";
  const activeView = archiveView ? "archive" as const : collectionsView ? "collections" as const : undefined;
  const sidebarProps = {
    section, base, workspaceName, user, conversations: recent, activeId: conversationId, activeView, onSearch: openSearch,
    onNew: startNewChat, onAction: actOnConversation, shortcut,
  };

  return (
    <div ref={shell} className="workspace-shell" data-sidebar={hidden ? "hidden" : "visible"} data-inspector={selection ? "open" : "closed"}
      style={{ "--sidebar-width": `${sidebarWidth}px`, "--inspector-width": inspectorWidth === "wide" ? "420px" : "340px" } as CSSProperties}>
      <a href="#workspace-main" className="skip-link">Skip to main content</a>
      <Sidebar {...sidebarProps} resize={<SidebarResize shell={shell} width={sidebarWidth}
        onChange={(width) => savePreference("cognelle-sidebar-width", String(width))} />} />

      <main id="workspace-main" className="workspace-main" tabIndex={-1}>
        <header className="toolbar glass glass-clear glass-filter">
          <Button size="icon" variant="ghost" title="Toggle sidebar (Alt+Shift+B)" aria-label="Toggle sidebar" onClick={toggleSidebar}>
            <PanelLeft />
          </Button>
          <span className="toolbar-title">{routeTitle}</span>
          {activeChat && <span className="toolbar-trail"><ChevronRight aria-hidden="true" /> <span title={activeChat.title}>{activeChat.title}</span></span>}
          <div className="toolbar-spacer" />
          {section === "chat" && <Button className="toolbar-new" size="icon" variant="ghost" title="New chat" aria-label="New chat" onClick={startNewChat}><Plus /></Button>}
          <Button className="toolbar-mobile-search" size="icon" variant="ghost" title="Quick Search" aria-label="Quick Search" onClick={openSearch}><Search /></Button>
          {selection && <Button className="toolbar-inspector-close" size="icon" variant="ghost" title="Hide sources" aria-label="Hide sources" onClick={closeInspector}><PanelRightClose /></Button>}
        </header>

        {actionNotice && <span className="sr-only" role="status">{actionNotice}</span>}
        {actionError && <p className="form-error workspace-action-error" role="alert">{actionError}</p>}
        <div className={section === "chat" && !(archiveView && !conversationId) ? "workspace-content workspace-content-chat" : "workspace-content"}>
          {section === "chat" && (archiveView && !conversationId ? (
            <ArchiveView base={base} conversations={archived} loading={chats.loading} error={chats.error}
              onAction={actOnConversation} onReload={() => void reloadConversations()} />
          ) : (
            <ChatView key={conversationId ? `${conversationId}-${chatRevision}` : `draft-${draftVersion}`}
              api={api} catalog={catalog.data} onProviderSettings={openProviderSettings}
              onCatalogChanged={reloadCatalog} onModelSettings={() => navigateSettings("models")}
              conversationId={conversationId} documents={documents} collections={collections}
              maxUploadBytes={settings.data?.limits.maxUploadBytes}
              documentsLoading={docs.loading} documentsError={docs.error} onReloadDocuments={libraryChanged}
              selectedChunkId={selection?.citation?.chunkId}
              scopedDraft={conversationId ? undefined : scopedDraft}
              firstQuestion={firstQuestion} onFirstQuestion={startQuestion} onConsumeFirstQuestion={consumeFirst}
              onImport={openUpload} onSource={showCitation} onConversationChanged={conversationChanged} onRestore={restoreConversation} />
          ))}
          {section === "library" && (
            <LibraryView key={collectionsView ? "collections" : "library"} api={api} documents={documents}
              collections={collections} collectionId={collectionId} collectionsView={collectionsView}
              setCollectionId={(id) => updateQuery({ collection: id, document: null, page: null }, "replace")}
              selectedId={documentId ?? undefined}
              loading={docs.loading || (collectionsView && groups.loading)} error={docs.error ?? groups.error}
              onImport={openUpload} onPreview={showDocument} onReload={libraryChanged}
              onWalkthrough={(file) => setWalkthrough({ file })} onAsk={askAboutDocument} />
          )}
          {section === "lab" && <LabView api={api} documents={documents} collections={collections} onInspect={showResult} onSource={showCitation} />}
          {section === "settings" && <SettingsView api={api} base={base} section={settingsSection}
            highlightModel={readId(search.get("model"))} settings={settings.data} error={settings.error}
            catalog={catalog.data} catalogLoading={catalog.loading} catalogError={catalog.error}
            documents={documents} onReload={() => void reloadSettings()} onReloadCatalog={reloadCatalog}
            onNavigate={navigateSettings} onSaved={setWorkspaceName} />}
          {children}
        </div>

        <MobileTabs base={base} section={section} />
      </main>

      {selection && (
        <SourceInspector workspaceId={workspace.id} selection={selection} documents={documents}
          loaded={!docs.loading} onClose={closeInspector} onPageChange={(value) => updateQuery({ page: String(value) }, "replace")}
          width={inspectorWidth} onWidthChange={() => savePreference("cognelle-sources-width", inspectorWidth === "wide" ? "standard" : "wide")} />
      )}
      {drawer && (
        <Dialog open onOpenChange={setDrawer} title="Workspace navigation" className="navigation-dialog">
          <Sidebar {...sidebarProps} onNavigate={() => setDrawer(false)} onAction={(item) => { setDrawer(false); void actOnConversation(item); }} />
        </Dialog>
      )}
      {searchOpen && (
        <QuickSearch base={base} conversations={conversations} documents={documents} collections={collections} catalog={catalog.data}
          onClose={() => setSearchOpen(false)} onSelect={(target) => {
            setSearchOpen(false);
            setCitation(undefined);
            if ("command" in target) startNewChat();
            else router.push(target.url);
          }} />
      )}
      {upload && (
        <UploadDialog api={api} limits={settings.data?.limits} initialFiles={upload}
          onClose={() => setUpload(undefined)} onImported={libraryChanged} />
      )}
      {walkthrough && section === "library" && (
        <KnowledgeWalkthrough api={api} catalog={catalog.data} catalogError={catalog.error}
          owner={settings.data?.role === "owner"} initialFile={walkthrough.file} maxUploadBytes={settings.data?.limits.maxUploadBytes}
          documents={documents} documentsError={docs.error} onLibraryChanged={libraryChanged} onCatalogChanged={reloadCatalog}
          onSettings={() => { setWalkthrough(undefined); openProviderSettings(); }}
          onModels={() => { setWalkthrough(undefined); navigateSettings("models"); }}
          onClose={() => setWalkthrough(undefined)} onAsk={askAboutDocument} />
      )}
      {action && (
        <ConversationDialog api={api} action={action} onClose={() => setAction(undefined)} onDone={() => {
          if (action.kind === "delete" && action.conversation.id === conversationId) {
            if (archiveView) updateQuery({ conversation: null, document: null, page: null }, "replace");
            else startNewChat();
          }
          setAction(undefined);
          void reloadConversations();
        }} />
      )}
    </div>
  );
}

function ArchiveView({ base, conversations, loading, error, onAction, onReload }: {
  base: string;
  conversations: ConversationItem[];
  loading: boolean;
  error?: string;
  onAction: (action: ConversationAction) => void;
  onReload: () => void;
}) {
  return (
    <section className="view archive-view">
      <header className="view-heading"><div><h1>Archived conversations</h1><p>Open a conversation to read it or restore it to recent chats.</p></div></header>
      {error && <p role="alert" className="form-error">{error} <button className="button-text" onClick={onReload}>Try again</button></p>}
      {loading ? <div className="skeleton" aria-label="Loading archived conversations" /> : conversations.length > 0 ? (
        <ul className="collection-directory" aria-label="Archived conversations">
          {conversations.map((conversation) => (
            <li className="archive-row" key={conversation.id}>
              <Link className="collection-entry" href={`${base}/chat?view=archive&conversation=${conversation.id}`}>
                <MessageCircle aria-hidden="true" /><span>{conversation.title}</span>
              </Link>
              <ConversationMenu conversation={conversation} onAction={onAction} />
            </li>
          ))}
        </ul>
      ) : !error && (
        <div className="empty-panel"><span className="section-icon"><Archive aria-hidden="true" /></span>
          <h2>No archived conversations</h2><p>Archive a conversation to remove it from recent chats.</p>
        </div>
      )}
    </section>
  );
}

function ConversationDialog({
  action, api, onClose, onDone,
}: {
  action: ConversationAction;
  api: (path: string) => string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(action.conversation.title);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const deleting = action.kind === "delete";
  const name = deleting ? "Delete conversation" : "Rename conversation";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await request(api(`/api/conversations/${action.conversation.id}`), deleting ? { method: "DELETE" } : json("PATCH", { title }));
      onDone();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open className="mobile-sheet" title={name} onOpenChange={(open) => { if (!open) onClose(); }}
      description={deleting ? `Remove “${action.conversation.title}” and its answers from your history?` : undefined} dismissable={!pending}>
      <form className="dialog-form" onSubmit={submit}>
        {!deleting && <label className="field">Conversation title
          <input required maxLength={120} value={title} onChange={({ target }) => setTitle(target.value)} />
        </label>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={deleting ? "danger" : "default"} disabled={pending || !title.trim()}>{deleting ? name : "Save changes"}</Button>
        </div>
      </form>
    </Dialog>
  );
}
