// Theme choice (UI redesign, UX-01). Three states: "system" follows the device and stores
// nothing; "light" and "dark" are stored in localStorage and written to <html data-theme>, which
// is what globals.css reads. Pure: no DOM access here, so it is easy to unit test.

export const THEME_STORAGE_KEY = "se-theme";

export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

/** Anything that is not an explicit choice means "follow the device". */
export function parseThemeChoice(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system";
}

/** The toggle's cycle: system, light, dark, and back to system. */
export function nextThemeChoice(current: ThemeChoice): ThemeChoice {
  if (current === "system") return "light";
  if (current === "light") return "dark";
  return "system";
}

/**
 * Runs in <head> before the first paint, so a stored choice never flashes the other theme. It
 * only ever sets the attribute for an explicit choice; with no choice the CSS media query
 * decides. A browser that refuses localStorage keeps following the device.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t)}}catch(e){}})()`;
