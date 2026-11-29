export type GlassMaterial = "clear" | "regular" | "frosted" | "solid";

export function glass(material: GlassMaterial, filter = false) {
  return `glass glass-${material}${filter ? " glass-filter" : ""}`;
}
