"use client";

// The scanner's own theme toggle (UI redesign, rollout step 8). It does what the shared
// ThemeToggle does (cycles system, light, dark; the choice is kept by theme-store.ts) but it is
// written here, in plain markup, because the scanner imports nothing from the shared components
// (a test holds that line): its bundle stays small and loads no font.
//
// It sits in the scanner's header, next to the Online chip, and never on a result screen or on
// the entry sheet: those cover the whole screen and are no place for a setting.

import { useScannerLanguage, type ScannerMessage } from "./language";
import { useSyncExternalStore } from "react";
import { nextThemeChoice, type ThemeChoice } from "@/lib/theme";
import { readTheme, readThemeOnServer, storeTheme, subscribeTheme } from "@/lib/theme-store";

const NAMES: Record<ThemeChoice, ScannerMessage> = { system: "Auto", light: "Light", dark: "Dark" };

export function ScanThemeToggle() {
  const { t } = useScannerLanguage();
  const choice = useSyncExternalStore(subscribeTheme, readTheme, readThemeOnServer);
  return (
    <button
      type="button"
      onClick={() => storeTheme(nextThemeChoice(choice))}
      className="min-h-11 rounded-lg px-2 text-xs font-semibold text-fg-muted underline-offset-4 hover:underline"
    >
      {t("Theme")}: {t(NAMES[choice])}
    </button>
  );
}
