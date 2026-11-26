"use client";

// ThemeToggle is a client component because it writes the choice to localStorage and to
// <html data-theme>, and re-renders when the choice changes.
//
// The attribute on <html> is the one source of truth on the page: the script in the layout sets
// it from localStorage before the first paint, and this component reads and writes it. Every
// toggle on the page (the sidebar has one, the phone menu another) hears the same event.

import { useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY, nextThemeChoice, parseThemeChoice, type ThemeChoice } from "@/lib/theme";
import { Icon, type IconName } from "./icon";

const CHANGE_EVENT = "se-theme-change";

const ICONS: Record<ThemeChoice, IconName> = { system: "monitor", light: "sun", dark: "moon" };

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

function getSnapshot(): ThemeChoice {
  return parseThemeChoice(document.documentElement.getAttribute("data-theme"));
}

function getServerSnapshot(): ThemeChoice {
  return "system";
}

function store(choice: ThemeChoice): void {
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

export type ThemeToggleProps = {
  /** The word for "Theme", read before the current choice by a screen reader. */
  label: string;
  /** The name of each choice, already translated. */
  names: Record<ThemeChoice, string>;
};

export function ThemeToggle({ label, names }: ThemeToggleProps) {
  const choice = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return (
    <button
      type="button"
      onClick={() => store(nextThemeChoice(choice))}
      aria-label={`${label}: ${names[choice]}`}
      className="inline-flex min-h-11 items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
    >
      <Icon name={ICONS[choice]} />
      <span>{names[choice]}</span>
    </button>
  );
}
