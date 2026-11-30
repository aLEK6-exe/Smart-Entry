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

/**
 * The Golden Era site opens a buyer page with `?tema=oro`. The choice is remembered for the
 * rest of the visit, so checkout (another address) and a refresh keep it, and it is applied
 * before the first paint. Only buyer addresses wear it: an event, its checkout, an order and
 * a ticket. The dashboard, the scanner and the rest of the product stay on their own theme.
 */
export const EMBED_THEME_STORAGE_KEY = "se-embed-theme";
export const EMBED_THEME_PARAM = "tema";
export const EMBED_THEME_VALUE = "oro";

export const EMBED_THEME_SCRIPT = `;(function(){try{var path=location.pathname;if(!/\\/(?:e|order|ticket)(?:\\/|$)/.test(path))return;var q=new URLSearchParams(location.search).get("${EMBED_THEME_PARAM}");var on=q==="${EMBED_THEME_VALUE}";if(on){try{sessionStorage.setItem("${EMBED_THEME_STORAGE_KEY}","${EMBED_THEME_VALUE}")}catch(e){}}else{try{on=sessionStorage.getItem("${EMBED_THEME_STORAGE_KEY}")==="${EMBED_THEME_VALUE}"}catch(e){}}if(on)document.documentElement.setAttribute("data-embed-theme","golden")}catch(e){}})()`;
