// The theme choice in the browser: where it is kept and how a page hears that it changed.
// Apart from theme.ts (which is pure, and also read on the server) because this file touches
// `window`, and apart from the toggle because there are two toggles: the one of the shared
// components and the scanner's own, which imports nothing from those components.
//
// The attribute on <html> is the one source of truth on the page: the script in the layout sets
// it from localStorage before the first paint, and these functions read and write it. Every
// toggle on a page hears the same event.

import { THEME_STORAGE_KEY, parseThemeChoice, type ThemeChoice } from "./theme";

const CHANGE_EVENT = "se-theme-change";

export function subscribeTheme(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

export function readTheme(): ThemeChoice {
  return parseThemeChoice(document.documentElement.getAttribute("data-theme"));
}

/** What a server render shows: the script has not run there, so nothing is chosen. */
export function readThemeOnServer(): ThemeChoice {
  return "system";
}

/**
 * Does what the script in the layout does, for a page where that script never runs: a document
 * React builds in the browser (see apply-stored-theme.tsx). Puts a stored choice on <html> and
 * tells the toggles. With no stored choice, or the attribute already right, it does nothing.
 */
export function applyStoredTheme(): void {
  let stored: string | null;
  try {
    stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return; // localStorage refused: keep following the device.
  }
  const choice = parseThemeChoice(stored);
  if (choice === "system" || choice === readTheme()) return;
  document.documentElement.setAttribute("data-theme", choice);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function storeTheme(choice: ThemeChoice): void {
  try {
    if (choice === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // localStorage refused (private mode): the choice still applies to this page.
  }
  if (choice === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", choice);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
