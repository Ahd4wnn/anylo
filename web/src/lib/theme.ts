/** Light, dark or follow the device; kept per browser. The CSS reads the `dark` / `light` class on <html>. */
export type ThemeMode = "system" | "light" | "dark";

export function themeMode(): ThemeMode {
  try { return (localStorage.getItem("anylo.theme") as ThemeMode) || "system"; } catch { return "system"; }
}

export function applyTheme(mode: ThemeMode = themeMode()) {
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.classList.toggle("light", mode === "light");
  try { localStorage.setItem("anylo.theme", mode); } catch { /* storage blocked: still applies for this visit */ }
}
