"use client";

import { BookOpen, Check, ChevronDown, MessageCircle, Waypoints } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useId } from "react";
import { Button } from "@/components/ui/button";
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
  const current = modes.find(({ value }) => value === mode) ?? modes[0];
  const Icon = current.icon;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" className="mode-trigger" disabled={disabled}
          aria-label={`Intelligence mode: ${current.label}`} title="Intelligence mode">
          <Icon className="mode-trigger-icon" aria-hidden="true" />
          <span>{current.label}</span>
          <ChevronDown className="mode-chevron" aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" side="top" sideOffset={8} collisionPadding={8} className="menu-panel mode-menu">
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
