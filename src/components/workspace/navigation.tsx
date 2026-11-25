"use client";

import Link from "next/link";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Archive, ArchiveRestore, BookOpen, Ellipsis, FlaskConical, Folders, MessageCircle, Pencil, Plus, Search, Settings, Trash2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Brand } from "./brand";
import type { ConversationItem, DocumentItem } from "@/lib/contracts";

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
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${conversation.title}`} title="Conversation actions">
          <Ellipsis />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu-panel" align="start" sideOffset={5}>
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
  );
}

export function Sidebar({
  section, base, workspaceName, user, conversations, activeId, activeView, onSearch, onNew, onNavigate, onAction, shortcut,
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
}) {
  return (
    <aside className="sidebar" aria-label="Workspace sidebar">
      <div className="sidebar-top">
        <div>
          <Brand />
          <p className="sidebar-workspace">{workspaceName}</p>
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
        <div className="profile-row">
          <div className="avatar" aria-hidden="true">{(user.name.trim()[0] || user.email[0] || "C").toUpperCase()}</div>
          <div className="profile-copy">
            <span title={user.name}>{user.name}</span>
            <small title={user.email}>{user.email}</small>
          </div>
        </div>
      </div>
    </aside>
  );
}

export function MobileTabs({ section, base }: { section: Section; base: string }) {
  return (
    <nav className="mobile-tabs" aria-label="Workspace tabs">
      {navigation.map(({ id, title, tab, icon: Icon }) => (
        <Link key={id} href={`${base}/${id}`} title={title} aria-current={id === section ? "page" : undefined}>
          <Icon aria-hidden="true" /> {tab}
        </Link>
      ))}
    </nav>
  );
}

export function QuickSearch({
  conversations, documents, onClose, onSelect,
}: {
  conversations: ConversationItem[];
  documents: DocumentItem[];
  onClose: () => void;
  onSelect: (section: "chat" | "library", id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const listId = useId();
  const results = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLocaleLowerCase();
  const hits = [
    ...conversations.filter(({ title }) => title.toLocaleLowerCase().includes(needle)).slice(0, 6)
      .map(({ id, title }) => ({ id, label: title, section: "chat" as const })),
    ...documents.filter(({ name }) => name.toLocaleLowerCase().includes(needle)).slice(0, 6)
      .map(({ id, name }) => ({ id, label: name, section: "library" as const })),
  ];
  const active = hits[cursor];

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!hits.length) return;
    if (event.key === "Enter" && active) {
      event.preventDefault();
      onSelect(active.section, active.id);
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
      <label className="search-field">
        <Search aria-hidden="true" />
        <input
          ref={searchInput} role="combobox" type="text" aria-label="Search documents and conversations" aria-controls={listId}
          aria-expanded="true" aria-autocomplete="list" aria-activedescendant={active ? `${listId}-${cursor}` : undefined}
          placeholder="Search documents and conversations…" value={query} onKeyDown={onKeyDown}
          onChange={({ target }) => { setQuery(target.value); setCursor(0); }}
        />
      </label>
      <div className="search-results" role="listbox" aria-label="Search results" id={listId} ref={results}>
        {(["chat", "library"] as const).map((section) => {
          const matches = hits.filter((hit) => hit.section === section);
          if (!matches.length) return null;
          const Icon = section === "chat" ? MessageCircle : BookOpen;
          const label = section === "chat" ? "Conversations" : "Documents";
          return (
            <div role="group" aria-label={label} key={section}>
              <h3 aria-hidden="true">{label}</h3>
              {matches.map((hit) => {
                const index = hits.indexOf(hit);
                return (
                  <button key={hit.id} role="option" tabIndex={-1} id={`${listId}-${index}`}
                    aria-selected={index === cursor} className="nav-row search-hit"
                    onMouseEnter={() => setCursor(index)} onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onSelect(hit.section, hit.id)}>
                    <Icon aria-hidden="true" /> <span className="nav-text">{hit.label}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
        {hits.length === 0 && <p className="search-hit-empty" role="status">No matching documents or conversations.</p>}
      </div>
      {hits.length > 0 && (
        <div className="search-hint"><span><kbd>↑↓</kbd> Navigate</span><span><kbd>↵</kbd> Open</span></div>
      )}
    </Dialog>
  );
}
