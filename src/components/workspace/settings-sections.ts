import { Cable, ChartNoAxesColumn, Cpu, Database, KeyRound, Palette, Settings2, Waypoints } from "lucide-react";

export const settingsSections = [
  { id: "general", label: "General", icon: Settings2 },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "intelligence", label: "Intelligence", icon: Waypoints },
  { id: "providers", label: "AI Providers", icon: Cable },
  { id: "models", label: "Models", icon: Cpu },
  { id: "embeddings", label: "Knowledge & Embeddings", icon: Database },
  { id: "usage", label: "Usage", icon: ChartNoAxesColumn },
  { id: "privacy", label: "Privacy & Security", icon: KeyRound },
] as const;

export type SettingsSection = (typeof settingsSections)[number]["id"];

export function getSettingsSection(section: string | null): SettingsSection {
  return settingsSections.find(({ id }) => id === section)?.id ?? "general";
}
