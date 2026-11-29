export type Theme = "system" | "light" | "dark";
export type GlassPreference = "clear" | "frosted" | "solid";
export type MotionPreference = "system" | "reduced";

export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem("cognelle-theme");
    if (stored === "light" || stored === "dark") return stored;
  } catch {}
  return "system";
}

export function readGlass(): GlassPreference {
  try {
    const stored = localStorage.getItem("cognelle-glass");
    if (stored === "clear" || stored === "solid") return stored;
  } catch {}
  return "frosted";
}

export function readMotion(): MotionPreference {
  try {
    if (localStorage.getItem("cognelle-motion") === "reduced") return "reduced";
  } catch {}
  return "system";
}

export function subscribeAppearance(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener("cognelle-appearance", update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener("cognelle-appearance", update);
  };
}

function storeAppearance(key: "theme" | "glass" | "motion", value: string) {
  if (value === "system") delete document.documentElement.dataset[key];
  else document.documentElement.dataset[key] = value;
  try {
    localStorage.setItem(`cognelle-${key}`, value);
  } catch {}
  window.dispatchEvent(new Event("cognelle-appearance"));
}

export const setTheme = (theme: Theme) => storeAppearance("theme", theme);
export const setGlass = (glass: GlassPreference) => storeAppearance("glass", glass);
export const setMotion = (motion: MotionPreference) => storeAppearance("motion", motion);

export const themeScript = `try{const d=document.documentElement.dataset,t=localStorage.getItem("cognelle-theme"),g=localStorage.getItem("cognelle-glass"),m=localStorage.getItem("cognelle-motion");if(t==="light"||t==="dark")d.theme=t;if(g==="clear"||g==="frosted"||g==="solid")d.glass=g;if(m==="reduced")d.motion=m}catch{}`;
