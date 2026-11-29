"use client";

import { BookOpen, ChevronDown, Folder } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import type { CollectionItem, DocumentItem } from "@/lib/contracts";

const noCollections: CollectionItem[] = [];
const noIds: string[] = [];

export function readyDocumentIds(documents: DocumentItem[]) {
  return documents.filter(({ status }) => status === "ready").map(({ id }) => id);
}

export function scopedReadyCount(
  documents: DocumentItem[],
  collections: CollectionItem[],
  documentIds?: string[],
  collectionIds: string[] = noIds,
) {
  const ready = readyDocumentIds(documents);
  if (documentIds === undefined && !collectionIds.length) return ready.length;
  const selected = new Set(documentIds ?? []);
  for (const collection of collections) {
    if (collectionIds.includes(collection.id)) {
      for (const id of collection.documentIds) selected.add(id);
    }
  }
  return ready.filter((id) => selected.has(id)).length;
}

export function ScopePicker({
  documents,
  value,
  collections = noCollections,
  collectionIds = noIds,
  onChange,
  disabled = false,
  saving = false,
}: {
  documents: DocumentItem[];
  value: string[] | undefined;
  collections?: CollectionItem[];
  collectionIds?: string[];
  onChange: (ids: string[] | undefined, collectionIds: string[]) => void;
  disabled?: boolean;
  saving?: boolean;
}) {
  const all = value === undefined && !collectionIds.length;
  const ready = readyDocumentIds(documents);
  const selectedCount = scopedReadyCount(documents, collections, value, collectionIds);
  const label = all
    ? selectedCount ? `All sources (${selectedCount})` : "All sources"
    : `${selectedCount} ${selectedCount === 1 ? "source" : "sources"}`;

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant="ghost" disabled={disabled} className="scope-trigger" title={`Source scope: ${label}`} aria-label={`Source scope: ${label}`}>
          <BookOpen /> <span>{label}</span> <ChevronDown className="scope-chevron" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="popover-panel glass glass-frosted glass-filter glass-transient" align="start" sideOffset={7} collisionPadding={8}>
          <p className="scope-heading">Choose sources</p>
          <label className="scope-option">
            <input type="checkbox" disabled={saving} checked={all}
              onChange={({ target }) => onChange(target.checked ? undefined : [], [])} /> Use all ready documents
          </label>
          <div className="scope-groups">
            {collections.length > 0 && (
              <div>
                <p className="scope-group-heading">Collections</p>
                <ul className="scope-list" aria-label="Collections">
                  {collections.map((collection) => (
                    <li key={collection.id}>
                      <label className="scope-option" aria-disabled={saving}>
                        <input type="checkbox" checked={collectionIds.includes(collection.id)} disabled={saving}
                          onChange={({ target }) => {
                            const ids = target.checked
                              ? [...collectionIds, collection.id]
                              : collectionIds.filter((id) => id !== collection.id);
                            onChange(value ?? [], ids);
                          }} />
                        <Folder size={14} aria-hidden="true" /><span>{collection.name}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {documents.length > 0 && (
              <div>
                <p className="scope-group-heading">Documents</p>
                <ul className="scope-list" aria-label="Documents">
                  {documents.map((document) => {
                    const isReady = document.status === "ready";
                    const checked = isReady && (all || value?.includes(document.id) === true);
                    const coveredByCollection = collectionIds.some((id) => collections.some(
                      (collection) => collection.id === id && collection.documentIds.includes(document.id),
                    ));
                    return (
                      <li key={document.id}>
                        <label className="scope-option" aria-disabled={!isReady || saving}>
                          <input type="checkbox" checked={checked} disabled={!isReady || saving}
                            aria-label={document.name}
                            onChange={({ target }) => {
                              const ids = new Set(all ? ready : value ?? []);
                              if (target.checked) ids.add(document.id);
                              else ids.delete(document.id);
                              onChange([...ids], collectionIds);
                            }} />
                          <span>{document.name}</span>
                          {!isReady ? <small>{document.status}</small> : coveredByCollection && <small>In collection</small>}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {!documents.length && <p className="metadata scope-option">Ready documents will appear here.</p>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
