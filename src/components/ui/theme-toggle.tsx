"use client";

// ThemeToggle is a client component because it writes the choice to localStorage and to
// <html data-theme>, and re-renders when the choice changes.
//
// Where the choice is kept, and how a page hears that it changed, is theme-store.ts: the
// scanner has a toggle of its own and shares that part.

import { useSyncExternalStore } from "react";
import { nextThemeChoice, type ThemeChoice } from "@/lib/theme";
import { readTheme, readThemeOnServer, storeTheme, subscribeTheme } from "@/lib/theme-store";
import { Icon, type IconName } from "./icon";

const ICONS: Record<ThemeChoice, IconName> = { system: "monitor", light: "sun", dark: "moon" };

export type ThemeToggleProps = {
  /** The word for "Theme", read before the current choice by a screen reader. */
  label: string;
  /** The name of each choice, already translated. */
  names: Record<ThemeChoice, string>;
};

export function ThemeToggle({ label, names }: ThemeToggleProps) {
  const choice = useSyncExternalStore(subscribeTheme, readTheme, readThemeOnServer);
  return (
    <button
      type="button"
      onClick={() => storeTheme(nextThemeChoice(choice))}
      aria-label={`${label}: ${names[choice]}`}
      className="inline-flex min-h-11 items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
    >
      <Icon name={ICONS[choice]} />
      <span>{names[choice]}</span>
    </button>
  );
}
