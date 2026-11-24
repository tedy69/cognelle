"use client";

import { BookOpen, ChevronDown } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import type { DocumentItem } from "@/lib/contracts";

export function readyDocumentIds(documents: DocumentItem[]) {
  return documents.filter(({ status }) => status === "ready").map(({ id }) => id);
}

export function ScopePicker({
  documents,
  value,
  onChange,
  disabled = false,
  saving = false,
}: {
  documents: DocumentItem[];
  value: string[] | undefined;
  onChange: (ids: string[] | undefined) => void;
  disabled?: boolean;
  saving?: boolean;
}) {
  const ready = readyDocumentIds(documents);
  const selectedCount = value?.filter((id) => ready.includes(id)).length ?? ready.length;
  const label = value === undefined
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
        <Popover.Content className="popover-panel" align="start" sideOffset={7} collisionPadding={8}>
          <p className="scope-heading">Choose sources</p>
          <label className="scope-option">
            <input
              type="checkbox"
              disabled={saving}
              checked={value === undefined}
              onChange={({ target }) => onChange(target.checked ? undefined : [])}
            /> Use all ready documents
          </label>
          {documents.length > 0 && (
            <ul className="scope-list" aria-label="Documents">
              {documents.map((document) => {
                const isReady = document.status === "ready";
                const checked = isReady && (value === undefined || value.includes(document.id));
                return (
                  <li key={document.id}>
                    <label className="scope-option" aria-disabled={!isReady || saving}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!isReady || saving}
                        onChange={({ target }) => {
                          const ids = new Set(value ?? ready);
                          if (target.checked) ids.add(document.id);
                          else ids.delete(document.id);
                          onChange([...ids]);
                        }}
                      />
                      <span>{document.name}</span>
                      {!isReady && <small>{document.status}</small>}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {!documents.length && <p className="metadata scope-option">Ready documents will appear here.</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
