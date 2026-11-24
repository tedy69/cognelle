"use client";

import { X } from "lucide-react";
import { Dialog as Primitive } from "radix-ui";
import { useRef, type ReactNode, type RefObject } from "react";
import { Button } from "./button";

export function Dialog({
  open, onOpenChange, title, description, children, className = "", dismissable = true, initialFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  dismissable?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      <Primitive.Portal>
        <Primitive.Overlay className="dialog-overlay" />
        <Primitive.Content
          className={`dialog-panel ${className}`}
          {...(description ? {} : { "aria-describedby": undefined })}
          onOpenAutoFocus={(event) => {
            trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (initialFocus?.current) {
              event.preventDefault();
              initialFocus.current.focus();
            }
          }}
          onCloseAutoFocus={(event) => {
            if (trigger.current?.isConnected) {
              event.preventDefault();
              trigger.current.focus();
            }
          }}
          onEscapeKeyDown={(event) => { if (!dismissable) event.preventDefault(); }}
          onInteractOutside={(event) => { if (!dismissable) event.preventDefault(); }}
        >
          <header className="dialog-heading">
            <Primitive.Title>{title}</Primitive.Title>
            {dismissable && (
              <Primitive.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Close dialog" title="Close">
                  <X />
                </Button>
              </Primitive.Close>
            )}
          </header>
          {description && <Primitive.Description className="dialog-description">{description}</Primitive.Description>}
          {children}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
