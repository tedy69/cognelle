"use client";

import { Box, Cable, Check, ChevronDown, Search, Star } from "lucide-react";
import { Popover } from "radix-ui";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { modelCapabilities, providerLabels, unavailableModelReason } from "@/components/providers/provider-labels";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useRemote } from "@/components/workspace/use-remote";
import { useViewport } from "@/components/workspace/use-viewport";
import type { IntelligenceSettings, ProviderModel } from "@/lib/ai-providers";
import type { ModelIdentity, UsageSummary } from "@/lib/contracts";

const installId = "installation";
type ChoiceId = string | null;
type Choice = { id: ChoiceId; name: string; provider: string; details?: string; available: boolean };

export function selectedChatModel(catalog: IntelligenceSettings | undefined, modelId: ChoiceId): Choice | undefined {
  if (!catalog) return undefined;
  if (modelId === installId || (modelId === null && catalog.preferences.useInstallationDefault !== false && !catalog.preferences.defaultChatModelId)) {
    const installation = catalog.installation;
    return installation
      ? { id: modelId, name: installation.displayName, provider: providerLabels[installation.provider], available: true }
      : { id: modelId, name: "No model connected", provider: "", available: false };
  }
  const id = modelId ?? catalog.preferences.defaultChatModelId;
  const model = catalog.models.find((entry) => entry.id === id && entry.modelType === "chat");
  return model
    ? { id: modelId, name: model.displayName, provider: providerLabels[model.provider], available: unavailableModelReason(model, catalog.connections) === null }
    : { id: modelId, name: id ? "Model unavailable" : "Choose a model", provider: "", available: false };
}

export function ModelPicker({ usageUrl, catalog, selectedId, recent, disabled, saving, onSelect, onSettings }: {
  usageUrl: string;
  catalog?: IntelligenceSettings;
  selectedId: ChoiceId;
  recent: ModelIdentity[];
  disabled: boolean;
  saving: boolean;
  onSelect: (id: ChoiceId) => void;
  onSettings: () => void;
}) {
  const phone = useViewport("(max-width: 767px)");
  const [open, setOpen] = useState(false);
  const usage = useRemote<UsageSummary>(open ? usageUrl : null);
  const priorModels = usage.data?.recent.flatMap(({ model }) => model ? [model] : []) ?? [];
  const input = useRef<HTMLInputElement>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const resolved = selectedChatModel(catalog, selectedId);
  const label = resolved?.name ?? "Choose model";
  const trigger = (
    <Button ref={launch} variant="ghost" className="model-trigger" disabled={disabled}
      aria-label={`Model: ${label}`} title={label}
      {...(phone ? { "aria-haspopup": "dialog" as const, "aria-expanded": open, onClick: () => setOpen(true) } : {})}>
      <Box className="model-trigger-icon" aria-hidden="true" /><span>{label}</span><ChevronDown className="mode-chevron" aria-hidden="true" />
    </Button>
  );
  const contents = open && (
    <ModelChoices catalog={catalog} selectedId={selectedId} recent={[...recent, ...priorModels]} input={input}
      saving={saving} onChoose={(id) => { setOpen(false); if (id !== selectedId) onSelect(id); }}
      onSettings={() => { setOpen(false); onSettings(); }} />
  );
  if (phone) return (
    <>
      {trigger}
      <Dialog open={open} onOpenChange={setOpen} title="Choose a model" className="mobile-sheet model-sheet" restoreFocus={launch}>{contents}</Dialog>
    </>
  );

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="popover-panel model-popover glass glass-frosted glass-filter glass-transient" align="start"
          side="top" sideOffset={9} collisionPadding={8} aria-label="Choose a model"
          onOpenAutoFocus={(event) => {
            if (input.current) { event.preventDefault(); input.current.focus(); }
          }}>
          {contents}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function ModelChoices({ catalog, selectedId, recent, input, saving, onChoose, onSettings }: {
  catalog?: IntelligenceSettings;
  selectedId: ChoiceId;
  recent: ModelIdentity[];
  input: React.RefObject<HTMLInputElement | null>;
  saving: boolean;
  onChoose: (id: ChoiceId) => void;
  onSettings: () => void;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const listId = useId();
  const needle = query.trim().toLocaleLowerCase();
  const groups: { title: string; rows: Choice[] }[] = [];
  const matches = (choice: Choice) => `${choice.name} ${choice.provider} ${choice.details ?? ""}`.toLocaleLowerCase().includes(needle);
  const add = (title: string, options: Choice[]) => {
    const rows = options.filter(matches);
    if (rows.length) groups.push({ title, rows });
  };
  const models = catalog?.models.filter(({ modelType }) => modelType === "chat") ?? [];
  const choice = (model: ProviderModel): Choice => {
    const connection = catalog?.connections.find(({ id }) => id === model.connectionId);
    const provider = providerLabels[model.provider];
    const capabilities = modelCapabilities(model.capabilities).filter((capability) => capability !== "Streaming");
    const unavailable = unavailableModelReason(model, catalog?.connections ?? []);
    return {
      id: model.id, name: model.displayName, provider,
      details: [connection?.displayName !== provider ? connection?.displayName : "", ...capabilities, unavailable].filter(Boolean).join(" · "),
      available: unavailable === null,
    };
  };
  const defaultChoice = selectedChatModel(catalog, null);
  const installation = catalog?.installation;
  if (defaultChoice?.available || installation) {
    const defaults: Choice[] = [];
    if (defaultChoice?.available) defaults.push({ ...defaultChoice, name: "Default model", details: defaultChoice.name });
    if (installation) defaults.push({
      id: installId, name: installation.displayName, provider: providerLabels[installation.provider], details: "Installation model", available: true,
    });
    add("Defaults", defaults);
  }

  const favorites = models.filter(({ favorite }) => favorite);
  add("Favorites", favorites.map(choice));
  const recentIds = new Set(recent.map(({ modelId, connectionId, id }) => modelId ??
    models.find((model) => model.connectionId === connectionId && model.externalModelId === id)?.id));
  const recentlyUsed = [...recentIds].flatMap((id) => {
    const model = models.find((entry) => entry.id === id && !entry.favorite);
    return model ? [model] : [];
  });
  add("Recently used", recentlyUsed.map(choice));
  for (const provider of catalog?.providers ?? []) {
    add(provider.label, models.filter((model) =>
      model.provider === provider.id && !model.favorite && !recentIds.has(model.id)).map(choice));
  }

  const selectable = groups.flatMap(({ rows }) => rows.filter(({ available }) => available));
  const current = selectable[cursor];
  const idFor = (id: ChoiceId) => `${listId}-${id ?? "default"}`;

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (!selectable.length || saving) return;
    if (event.key === "Enter" && current) {
      event.preventDefault();
      onChoose(current.id);
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (cursor + (event.key === "ArrowDown" ? 1 : -1) + selectable.length) % selectable.length;
      setCursor(next);
      document.getElementById(idFor(selectable[next].id))?.scrollIntoView({ block: "nearest" });
    }
  }

  return (
    <div className="model-choices">
      <label className="search-field"><Search aria-hidden="true" />
        <input type="text" role="combobox" aria-label="Search models" aria-controls={listId}
          aria-expanded="true" aria-autocomplete="list" aria-activedescendant={current ? idFor(current.id) : undefined}
          value={query} placeholder="Search models…" ref={input}
          onChange={({ target }) => { setQuery(target.value); setCursor(0); }} onKeyDown={keyboard} />
      </label>
      <div className="model-picker-results" role="listbox" id={listId} aria-label="Choose a model">
        {groups.map(({ title, rows }) => (
          <div role="group" aria-label={title} key={title}>
            <h3>{title}</h3>
            {rows.map((row) => (
              <button type="button" role="option" className="model-picker-option" id={idFor(row.id)} key={row.id ?? "default"}
                aria-selected={row.id === selectedId} data-highlighted={current?.id === row.id}
                disabled={!row.available || saving} onClick={() => onChoose(row.id)}>
                {title === "Favorites" ? <Star aria-hidden="true" /> : <Box aria-hidden="true" />}
                <span><strong>{row.name}</strong><small>{[row.provider, row.details].filter(Boolean).join(" · ")}</small></span>
                {row.id === selectedId && <Check aria-hidden="true" />}
              </button>
            ))}
          </div>
        ))}
        {!groups.length && <p className="model-picker-empty metadata">{needle ? "No matching models." : "Connect a chat provider to choose a model."}</p>}
      </div>
      <footer><Button variant="ghost" onClick={onSettings}><Cable /> Provider settings</Button></footer>
    </div>
  );
}
