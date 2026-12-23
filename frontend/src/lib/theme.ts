export type ThemeChoice = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
const KEY = "sa-theme";

/** Dark burgundy is the default. Stored choices are kept per browser. */
export function getStoredTheme(): ThemeChoice {
  const value = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  return value === "light" || value === "dark" || value === "system" ? value : "dark";
}

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  const prefersDark = typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  return choice === "dark" || (choice === "system" && prefersDark) ? "dark" : "light";
}

export function applyTheme(choice: ThemeChoice): void {
  localStorage.setItem(KEY, choice);
  document.documentElement.setAttribute("data-theme", resolveTheme(choice));
}

export function currentTheme(): ResolvedTheme {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}
