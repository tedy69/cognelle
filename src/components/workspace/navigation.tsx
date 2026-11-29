"use client";

import Link from "next/link";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Archive, ArchiveRestore, BookOpen, Box, Cable, ChevronDown, ChevronRight, Ellipsis, FlaskConical, Folders, MessageCircle, Pencil, Plus, Search, Settings, Trash2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { unavailableModelReason } from "@/components/providers/provider-labels";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Brand } from "./brand";
import type { IntelligenceSettings } from "@/lib/ai-providers";
import type { CollectionItem, ConversationItem, DocumentItem } from "@/lib/contracts";

export const navigation = [
  { id: "chat", title: "Cognelle Ask", tab: "Ask", icon: MessageCircle },
  { id: "library", title: "Library", tab: "Library", icon: BookOpen },
  { id: "lab", title: "Cognelle Lab", tab: "Lab", icon: FlaskConical },
  { id: "settings", title: "Settings", tab: "Settings", icon: Settings },
] as const;

export type Section = (typeof navigation)[number]["id"];
export type ConversationAction = { kind: "rename" | "delete" | "archive" | "restore"; conversation: ConversationItem };

export function ConversationMenu({
  conversation, onAction,
}: {
  conversation: ConversationItem;
  onAction: (action: ConversationAction) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const launch = useRef<HTMLButtonElement>(null);
  const archiveKind = conversation.archivedAt ? "restore" : "archive";
  const act = (kind: ConversationAction["kind"]) => {
    setSheetOpen(false);
    onAction({ kind, conversation });
  };
  return (
    <>
    <Button ref={launch} variant="ghost" size="icon" className="conversation-actions-mobile" aria-label={`Actions for ${conversation.title}`}
      aria-haspopup="dialog" onClick={() => setSheetOpen(true)}><Ellipsis /></Button>
    <Dialog open={sheetOpen} onOpenChange={setSheetOpen} title="Conversation actions" className="mobile-sheet" description={conversation.title} restoreFocus={launch}>
      <div className="conversation-sheet-actions">
        <Button variant="ghost" onClick={() => act("rename")}><Pencil /> Rename</Button>
        <Button variant="ghost" onClick={() => act(archiveKind)}>
          {conversation.archivedAt ? <><ArchiveRestore /> Restore conversation</> : <><Archive /> Archive conversation</>}
        </Button>
        <Button variant="ghost" className="danger-text" onClick={() => act("delete")}><Trash2 /> Delete conversation</Button>
      </div>
    </Dialog>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" className="conversation-actions-desktop" aria-label={`Actions for ${conversation.title}`} title="Conversation actions">
          <Ellipsis />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu-panel glass glass-frosted glass-filter glass-transient" align="start" sideOffset={5}>
          <DropdownMenu.Item className="menu-item" onSelect={() => onAction({ kind: "rename", conversation })}>
            <Pencil /> Rename
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => onAction({
            kind: conversation.archivedAt ? "restore" : "archive", conversation,
          })}>
            {conversation.archivedAt ? <><ArchiveRestore /> Restore conversation</> : <><Archive /> Archive conversation</>}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item danger-text" onSelect={() => onAction({ kind: "delete", conversation })}>
            <Trash2 /> Delete conversation
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    </>
  );
}

export function Sidebar({
  section, base, workspaceName, user, conversations, activeId, activeView, onSearch, onNew, onNavigate, onAction, shortcut, resize,
}: {
  section: Section;
  base: string;
  workspaceName: string;
  user: { name: string; email: string };
  conversations: ConversationItem[];
  activeId: string | null;
  activeView?: "collections" | "archive";
  onSearch: () => void;
  onNew: () => void;
  onNavigate?: () => void;
  onAction: (action: ConversationAction) => void;
  shortcut: string;
  resize?: ReactNode;
}) {
  return (
    <aside className="sidebar glass glass-frosted glass-filter" aria-label="Workspace sidebar">
      <div className="sidebar-top">
        <div>
          <Brand />
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button className="sidebar-workspace" aria-label={`Workspace: ${workspaceName}`}>
                <span>{workspaceName}</span><ChevronDown aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="menu-panel glass glass-frosted glass-filter glass-transient" align="start" sideOffset={4}>
                <DropdownMenu.Label className="menu-label">Current workspace</DropdownMenu.Label>
                <DropdownMenu.Item className="menu-item" asChild>
                  <Link href={`${base}/settings?section=general`} onClick={onNavigate}><Settings /> Workspace settings</Link>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
        <div className="sidebar-actions">
          <Button className="new-chat" onClick={onNew}><Plus /> New chat</Button>
          <button className="nav-row" onClick={onSearch}><Search /> Quick Search <kbd>{shortcut}</kbd></button>
        </div>
      </div>
      <nav className="sidebar-nav" aria-label="Workspace">
        {navigation.slice(0, 3).map(({ id, title, icon: Icon }) => (
          <div className="nav-group" key={id}>
            <Link className="nav-row" href={`${base}/${id}`} onClick={onNavigate}
              aria-current={id === section && !activeView ? "page" : undefined}>
              <Icon aria-hidden="true" /> <span className="nav-text">{title}</span>
            </Link>
            {id === "library" && (
              <Link className="nav-row" href={`${base}/library?view=collections`} onClick={onNavigate}
                aria-current={activeView === "collections" ? "page" : undefined}>
                <Folders aria-hidden="true" /> <span className="nav-text">Collections</span>
              </Link>
            )}
          </div>
        ))}
      </nav>
      <section className="sidebar-recents" aria-label="Recent chats">
        <h2>Recent chats</h2>
        {!conversations.length && <p className="metadata">No conversations yet</p>}
        {conversations.map((conversation) => (
          <div className="recent-row" key={conversation.id}>
            <Link className="nav-row" href={`${base}/chat?conversation=${conversation.id}`} onClick={onNavigate}
              aria-current={section === "chat" && conversation.id === activeId ? "page" : undefined}
              title={conversation.title}>
              <MessageCircle aria-hidden="true" /> <span className="nav-text">{conversation.title}</span>
            </Link>
            <ConversationMenu conversation={conversation} onAction={onAction} />
          </div>
        ))}
      </section>
      <div className="sidebar-footer">
        <Link className="nav-row" href={`${base}/chat?view=archive`} onClick={onNavigate}
          aria-current={activeView === "archive" ? "page" : undefined}>
          <Archive aria-hidden="true" /> Archived
        </Link>
        <Link className="nav-row" href={`${base}/settings`} onClick={onNavigate} aria-current={section === "settings" ? "page" : undefined}>
          <Settings /> Settings
        </Link>
        <Link className="profile-row" href={`${base}/settings?section=general`} onClick={onNavigate} aria-label="Account settings">
          <div className="avatar" aria-hidden="true">{(user.name.trim()[0] || user.email[0] || "C").toUpperCase()}</div>
          <div className="profile-copy">
            <span title={user.name}>{user.name}</span>
            <small title={user.email}>{user.email}</small>
          </div>
          <ChevronRight aria-hidden="true" className="profile-chevron" />
        </Link>
      </div>
      {resize}
    </aside>
  );
}

export function MobileTabs({ section, base }: { section: Section; base: string }) {
  return (
    <nav className="mobile-tabs glass glass-regular glass-filter" aria-label="Workspace tabs">
      {navigation.map(({ id, title, tab, icon: Icon }) => (
        <Link key={id} href={`${base}/${id}`} title={title} aria-current={id === section ? "page" : undefined}>
          <Icon aria-hidden="true" /> {tab}
        </Link>
      ))}
    </nav>
  );
}

const searchGroups = [
  { id: "commands", label: "Commands", icon: Plus },
  { id: "conversations", label: "Conversations", icon: MessageCircle },
  { id: "documents", label: "Documents", icon: BookOpen },
  { id: "collections", label: "Collections", icon: Folders },
  { id: "models", label: "Models", icon: Box },
] as const;

export type SearchTarget = { url: string } | { command: "new" };

export function QuickSearch({
  base, conversations, documents, collections, catalog, onClose, onSelect,
}: {
  base: string;
  conversations: ConversationItem[];
  documents: DocumentItem[];
  collections: CollectionItem[];
  catalog?: IntelligenceSettings;
  onClose: () => void;
  onSelect: (target: SearchTarget) => void;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const listId = useId();
  const results = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLocaleLowerCase();
  const match = (label: string) => label.toLocaleLowerCase().includes(needle);
  const commands = [
    { id: "new", label: "New chat", target: { command: "new" } },
    ...navigation.map(({ id, title }) => ({ id, label: title, target: { url: `${base}/${id}` } })),
    { id: "collections", label: "Open Collections", target: { url: `${base}/library?view=collections` } },
    { id: "providers", label: "AI Providers", target: { url: `${base}/settings?section=providers` } },
  ] satisfies { id: string; label: string; target: SearchTarget }[];
  const hits = [
    ...commands.filter(({ label }) => match(label)).map((hit) => ({ ...hit, group: "commands" as const })),
    ...conversations.filter(({ title }) => match(title)).slice(0, 6)
      .map(({ id, title, archivedAt }) => ({ id, label: title, group: "conversations" as const, target: { url: `${base}/chat?${archivedAt ? "view=archive&" : ""}conversation=${id}` } })),
    ...documents.filter(({ name }) => match(name)).slice(0, 6)
      .map(({ id, name }) => ({ id, label: name, group: "documents" as const, target: { url: `${base}/library?document=${id}` } })),
    ...collections.filter(({ name }) => match(name)).slice(0, 6)
      .map(({ id, name }) => ({ id, label: name, group: "collections" as const, target: { url: `${base}/library?view=collections&collection=${id}` } })),
    ...(catalog?.models ?? []).filter((model) => unavailableModelReason(model, catalog?.connections ?? []) === null && match(`${model.displayName} ${model.externalModelId}`)).slice(0, 6)
      .map(({ id, displayName }) => ({ id, label: displayName, group: "models" as const, target: { url: `${base}/settings?section=models&model=${id}` } })),
    ...(catalog?.installation && match(catalog.installation.displayName) ? [{
      id: catalog.installation.modelId, label: catalog.installation.displayName, group: "models" as const,
      target: { url: `${base}/settings?section=intelligence` },
    }] : []),
  ];
  const active = hits[cursor];

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!hits.length) return;
    if (event.key === "Enter" && active) {
      event.preventDefault();
      onSelect(active.target);
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const index = (cursor + delta + hits.length) % hits.length;
    setCursor(index);
    results.current?.querySelectorAll('[role="option"]')[index]?.scrollIntoView({ block: "nearest" });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title="Quick Search" className="search-dialog" initialFocus={searchInput}>
      <label className="search-field command-search-input">
        <Search aria-hidden="true" />
        <input
          ref={searchInput} role="combobox" type="text" aria-label="Search workspace" aria-controls={listId}
          aria-expanded="true" aria-autocomplete="list" aria-activedescendant={active ? `${listId}-${cursor}` : undefined}
          placeholder="Search the workspace…" value={query} onKeyDown={onKeyDown}
          onChange={({ target }) => { setQuery(target.value); setCursor(0); }}
        />
      </label>
      <div className="search-results" role="listbox" aria-label="Search results" id={listId} ref={results}>
        {searchGroups.map(({ id, label, icon: Icon }) => {
          const matches = hits.filter(({ group }) => group === id);
          if (!matches.length) return null;
          return (
            <div role="group" aria-label={label} key={id}>
              <h3 aria-hidden="true">{label}</h3>
              {matches.map((hit) => {
                const index = hits.indexOf(hit);
                return (
                  <button key={hit.id} role="option" tabIndex={-1} id={`${listId}-${index}`}
                    aria-selected={index === cursor} className="nav-row search-hit"
                    onMouseEnter={() => setCursor(index)} onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onSelect(hit.target)}>
                    {hit.id === "providers" ? <Cable aria-hidden="true" /> : <Icon aria-hidden="true" />} <span className="nav-text">{hit.label}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
        {hits.length === 0 && <p className="search-hit-empty" role="status">No matching results.</p>}
      </div>
      {hits.length > 0 && (
        <div className="search-hint"><span><kbd>↑↓</kbd> Navigate</span><span><kbd>↵</kbd> Open</span></div>
      )}
    </Dialog>
  );
}
