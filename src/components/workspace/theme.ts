export type Theme = "system" | "light" | "dark";

export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem("cognelle-theme");
    if (stored === "light" || stored === "dark") return stored;
  } catch {}
  return "system";
}

export function setTheme(theme: Theme) {
  if (theme === "system") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = theme;
  }
  try {
    localStorage.setItem("cognelle-theme", theme);
  } catch {}
}

export const themeScript = `try{const t=localStorage.getItem("cognelle-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch{}`;
