"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { ChevronRight, PanelLeft, PanelRightClose, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ChatView, type DraftQuestion, type FirstQuestion } from "@/components/chat/chat-view";
import { LibraryView, UploadDialog } from "@/components/documents/library-view";
import { SourceInspector } from "@/components/documents/source-inspector";
import { json, errorText, request } from "./client-api";
import { MobileTabs, navigation, QuickSearch, Sidebar, type ConversationAction, type Section } from "./navigation";
import { useRemote } from "./use-remote";
import type { Citation, CollectionItem, ConversationItem, DocumentItem, RetrievalChunk, WorkspaceSettings } from "@/lib/contracts";

const LabView = dynamic(() => import("@/components/lab/lab-view"));
const SettingsView = dynamic(() => import("./settings-view"));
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
  const documentId = readId(search.get("document"));
  const collectionId = section === "library" ? readId(search.get("collection")) : null;
  const page = Math.max(1, Math.min(1000, Number.parseInt(search.get("page") ?? "1", 10) || 1));
  const previewTrigger = useRef<HTMLElement>(null);
  const [citation, setCitation] = useState<Citation>();
  const [drawer, setDrawer] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [upload, setUpload] = useState<File[]>();
  const [action, setAction] = useState<ConversationAction>();
  const [firstQuestion, setFirstQuestion] = useState<FirstQuestion>();
  const [draftVersion, setDraftVersion] = useState(0);
  const [workspaceName, setWorkspaceName] = useState(workspace.name);
  const hidden = useSyncExternalStore(subscribePreferences, () => preference("cognelle-sidebar") === "hidden", () => false);
  const inspectorWidth = useSyncExternalStore<"wide" | "standard">(subscribePreferences, () => preference("cognelle-sources-width") === "wide" ? "wide" : "standard", () => "standard");
  const shortcut = useSyncExternalStore(() => () => {}, () => /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K", () => "Ctrl K");

  const api = useCallback((path: string) => `${path}?workspaceId=${workspace.id}`, [workspace.id]);
  const docs = useRemote<{ documents: DocumentItem[] }>(api("/api/documents"));
  const chats = useRemote<{ conversations: ConversationItem[] }>(api("/api/conversations"));
  const settings = useRemote<WorkspaceSettings>(api("/api/workspace"));
  const groups = useRemote<{ collections: CollectionItem[] }>(section === "library" ? api("/api/collections") : null);
  const documents = docs.data?.documents ?? emptyDocuments;
  const conversations = chats.data?.conversations ?? emptyConversations;
  const collections = groups.data?.collections ?? emptyCollections;
  const activeChat = conversations.find(({ id }) => id === conversationId);
  const poll = documents.some(({ status }) => status !== "ready" && status !== "failed");
  const activeCitation = citation?.documentId === documentId ? citation : undefined;
  const selection = documentId ? { documentId, page, citation: activeCitation } : undefined;
  const { reload: reloadDocuments } = docs;
  const { reload: reloadConversations } = chats;
  const { reload: reloadSettings } = settings;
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
    setDrawer(false);
    setCitation(undefined);
    if (section === "chat") updateQuery({ conversation: null, document: null, page: null });
    else router.push(`${base}/chat`);
  }, [base, router, section]);

  const startQuestion = useCallback(async ({ text, mode, documentIds }: DraftQuestion) => {
    const initialUrl = location.href;
    const { conversation } = await request<{ conversation: ConversationItem }>(
      api("/api/conversations"), json("POST", { mode, documentIds }),
    );
    if (location.href === initialUrl) {
      setFirstQuestion({ text, conversationId: conversation.id });
      updateQuery({ conversation: conversation.id, document: null, page: null }, "replace");
    }
    void reloadConversations();
  }, [api, reloadConversations]);

  const consumeFirst = useCallback(() => setFirstQuestion(undefined), []);
  const conversationChanged = useCallback(() => {
    void reloadConversations();
    void reloadSettings();
  }, [reloadConversations, reloadSettings]);
  const libraryChanged = useCallback(() => {
    void reloadDocuments();
    void reloadCollections();
  }, [reloadDocuments, reloadCollections]);

  const routeTitle = navigation.find(({ id }) => id === section)?.title ?? "Cognelle";
  const sidebarProps = {
    section, base, workspaceName, user, conversations, activeId: conversationId, onSearch: openSearch,
    onNew: startNewChat, onAction: setAction, shortcut,
  };

  return (
    <div className="workspace-shell" data-sidebar={hidden ? "hidden" : "visible"} data-inspector={selection ? "open" : "closed"}
      style={{ "--inspector-width": inspectorWidth === "wide" ? "420px" : "340px" } as CSSProperties}>
      <a href="#workspace-main" className="skip-link">Skip to main content</a>
      <Sidebar {...sidebarProps} />

      <main id="workspace-main" className="workspace-main" tabIndex={-1}>
        <header className="toolbar">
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

        <div className={section === "chat" ? "workspace-content workspace-content-chat" : "workspace-content"}>
          {section === "chat" && (
            <ChatView key={conversationId ?? `draft-${draftVersion}`}
              api={api} conversationId={conversationId} documents={documents}
              documentsLoading={docs.loading} documentsError={docs.error} onReloadDocuments={libraryChanged}
              selectedChunkId={selection?.citation?.chunkId}
              firstQuestion={firstQuestion} onFirstQuestion={startQuestion} onConsumeFirstQuestion={consumeFirst}
              onImport={openUpload} onSource={showCitation} onConversationChanged={conversationChanged} />
          )}
          {section === "library" && (
            <LibraryView api={api} documents={documents} collections={collections} collectionId={collectionId}
              setCollectionId={(id) => updateQuery({ collection: id }, "replace")} selectedId={documentId ?? undefined}
              loading={docs.loading} error={docs.error ?? groups.error}
              onImport={openUpload} onPreview={showDocument} onReload={libraryChanged} />
          )}
          {section === "lab" && <LabView api={api} documents={documents} onInspect={showResult} />}
          {section === "settings" && <SettingsView api={api} settings={settings.data} error={settings.error}
            onReload={() => void reloadSettings()} onSaved={setWorkspaceName} />}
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
          <Sidebar {...sidebarProps} onNavigate={() => setDrawer(false)} onAction={(item) => { setDrawer(false); setAction(item); }} />
        </Dialog>
      )}
      {searchOpen && (
        <QuickSearch conversations={conversations} documents={documents} onClose={() => setSearchOpen(false)}
          onSelect={(target, id) => {
            setSearchOpen(false);
            setCitation(undefined);
            if (target === section) {
              updateQuery(target === "chat" ? { conversation: id, document: null, page: null } : { document: id, page: null, collection: null });
            } else {
              const param = target === "chat" ? "conversation" : "document";
              router.push(`${base}/${target}?${param}=${id}`);
            }
          }} />
      )}
      {upload && (
        <UploadDialog api={api} limits={settings.data?.limits} initialFiles={upload}
          onClose={() => setUpload(undefined)} onImported={libraryChanged} />
      )}
      {action && (
        <ConversationDialog api={api} action={action} onClose={() => setAction(undefined)} onDone={() => {
          if (action.kind === "delete" && action.conversation.id === conversationId) startNewChat();
          setAction(undefined);
          void reloadConversations();
        }} />
      )}
    </div>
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
    <Dialog open title={name} onOpenChange={(open) => { if (!open) onClose(); }}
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
