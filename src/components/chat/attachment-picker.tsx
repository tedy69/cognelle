"use client";

import { CircleAlert, Paperclip, Upload } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { formatBytes } from "@/components/documents/document-format";
import { isSupportedSourceFile, sourceFileAccept, sourceFileTypes } from "@/components/documents/source-files";
import { errorText, request } from "@/components/workspace/client-api";
import type { TemporaryAttachment } from "@/lib/contracts";

export const attachmentLimit = 3;

export function AttachmentPicker({ disabled, mode, onAttach, onImport }: {
  disabled: boolean;
  mode: "auto" | "general" | "knowledge";
  onAttach: () => void;
  onImport: () => void;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" disabled={disabled} aria-label="Attach documents" title="Attach documents">
          <Paperclip />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side="top" sideOffset={8} align="start" className="menu-panel attachment-menu glass glass-frosted glass-filter glass-transient">
          <DropdownMenu.Item className="menu-item" disabled={mode === "knowledge"} onSelect={onAttach}>
            <Paperclip aria-hidden="true" /> Attach to conversation
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={onImport}>
            <Upload aria-hidden="true" /> Import to Library
          </DropdownMenu.Item>
          {mode === "knowledge" && <p className="metadata attachment-menu-hint">Temporary files are available in Auto and General.</p>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function TemporaryAttachmentDialog({ api, remaining, maxBytes, onClose, onAttach }: {
  api: (path: string) => string;
  remaining: number;
  maxBytes?: number;
  onClose: () => void;
  onAttach: (attachments: TemporaryAttachment[]) => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!files.length || pending || remaining <= 0) return;
    if (files.length > remaining) {
      setError(`Choose up to ${remaining} ${remaining === 1 ? "file" : "files"}.`);
      return;
    }
    const invalid = files.find((file) => !isSupportedSourceFile(file.name) || (maxBytes !== undefined && file.size > maxBytes));
    if (invalid) {
      setError(`${invalid.name} does not meet the attachment limits.`);
      return;
    }
    setPending(true);
    setError("");
    const attached: TemporaryAttachment[] = [];
    try {
      for (const file of files) {
        const body = new FormData();
        body.append("file", file);
        const { attachment } = await request<{ attachment: TemporaryAttachment }>(api("/api/attachments"), { method: "POST", body });
        attached.push(attachment);
      }
      onClose();
    } catch (failure) {
      setError(errorText(failure));
      setFiles((previous) => previous.slice(attached.length));
    } finally {
      if (attached.length) onAttach(attached);
      setPending(false);
    }
  }

  return (
    <Dialog open title="Attach to conversation" onOpenChange={(open) => { if (!open) onClose(); }} dismissable={!pending}
      description="Temporary files expire after 24 hours. Import a file to the Library to keep it as a searchable source.">
      <form className="dialog-form" onSubmit={(event) => void attach(event)}>
        <label className="field">
          <span>Choose attachments</span>
          <input type="file" multiple={remaining > 1} accept={sourceFileAccept} disabled={pending || remaining <= 0}
            onChange={({ target }) => { setFiles(Array.from(target.files ?? [])); setError(""); }} />
          <small>{sourceFileTypes}{maxBytes !== undefined ? ` up to ${formatBytes(maxBytes)} per file` : ""}.</small>
        </label>
        {remaining <= 0 && <p className="metadata">Remove an attachment to add another.</p>}
        {error && <p className="form-error" role="alert"><CircleAlert />{error}</p>}
        <div className="dialog-actions">
          <Button disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="default" disabled={pending || !files.length || remaining <= 0}>
            {pending ? "Attaching…" : "Attach"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
