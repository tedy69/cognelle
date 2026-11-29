"use client";

import { BookOpen, Check, ChevronDown, MessageCircle, Waypoints } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useViewport } from "@/components/workspace/use-viewport";
import type { IntelligenceMode } from "@/lib/contracts";

const modes = [
  { value: "auto", label: "Auto", description: "Uses documents when the question calls for them.", icon: Waypoints },
  { value: "general", label: "General", description: "Answers using the model’s general knowledge.", icon: MessageCircle },
  { value: "knowledge", label: "Knowledge", description: "Answers using evidence from your selected documents.", icon: BookOpen },
] as const;

export function IntelligenceModePicker({
  mode, onChange, disabled, saving,
}: {
  mode: IntelligenceMode;
  onChange: (mode: IntelligenceMode) => void;
  disabled: boolean;
  saving: boolean;
}) {
  const descriptionId = useId();
  const phone = useViewport("(max-width: 767px)");
  const [sheetOpen, setSheetOpen] = useState(false);
  const launch = useRef<HTMLButtonElement>(null);
  const current = modes.find(({ value }) => value === mode) ?? modes[0];
  const Icon = current.icon;
  const trigger = (
    <Button ref={launch} variant="ghost" className="mode-trigger" disabled={disabled}
      aria-label={`Intelligence mode: ${current.label}`} title="Intelligence mode"
      {...(phone ? { "aria-haspopup": "dialog" as const, "aria-expanded": sheetOpen, onClick: () => setSheetOpen(true) } : {})}>
      <Icon className="mode-trigger-icon" aria-hidden="true" />
      <span>{current.label}</span>
      <ChevronDown className="mode-chevron" aria-hidden="true" />
    </Button>
  );

  if (phone) {
    return <>
      {trigger}
      <Dialog open={sheetOpen} onOpenChange={setSheetOpen} title="Intelligence mode" className="mobile-sheet" restoreFocus={launch}>
        <fieldset className="mode-sheet-options">
          <legend className="sr-only">Intelligence mode</legend>
          {modes.map(({ value, label, description, icon: ItemIcon }) => (
            <label className="mode-sheet-option" key={value}>
              <ItemIcon aria-hidden="true" />
              <span className="mode-menu-text"><strong>{label}</strong><small id={`${descriptionId}-${value}`}>{description}</small></span>
              <input type="radio" name={descriptionId} checked={mode === value} disabled={saving}
                aria-label={label} aria-describedby={`${descriptionId}-${value}`} onChange={() => {
                  onChange(value);
                  setSheetOpen(false);
                }} />
            </label>
          ))}
        </fieldset>
      </Dialog>
    </>;
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" side="top" sideOffset={8} collisionPadding={8} className="menu-panel mode-menu glass glass-frosted glass-filter glass-transient">
          <DropdownMenu.Label className="menu-label">Intelligence mode</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={mode} onValueChange={(value) => {
            const item = modes.find((entry) => entry.value === value);
            if (item) onChange(item.value);
          }}>
            {modes.map(({ value, label, description, icon: ItemIcon }) => (
              <DropdownMenu.RadioItem key={value} value={value} disabled={saving} className="menu-item mode-menu-item"
                aria-label={label} aria-describedby={`${descriptionId}-${value}`}>
                <ItemIcon aria-hidden="true" />
                <span className="mode-menu-text"><strong>{label}</strong><small id={`${descriptionId}-${value}`}>{description}</small></span>
                <DropdownMenu.ItemIndicator className="mode-menu-check"><Check aria-hidden="true" /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
