import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["es", "en"],
  defaultLocale: "es",
  // Spanish lives at "/", English under "/en": short links for WhatsApp (EVT-03).
  localePrefix: "as-needed",
  // Spanish first (D16): do not switch to English just because the phone's
  // browser language is English. People choose English explicitly via /en.
  localeDetection: false,
});
