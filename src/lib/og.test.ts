import { describe, expect, it } from "vitest";
import { routing } from "@/i18n/routing";
import { openGraphLocales } from "./og";

describe("openGraphLocales", () => {
  it("names the language AND the territory, which is what og:locale means", () => {
    expect(openGraphLocales("es")).toEqual({ locale: "es_PY", alternates: ["en_US"] });
    expect(openGraphLocales("en")).toEqual({ locale: "en_US", alternates: ["es_PY"] });
  });

  it("answers null for a language the app does not speak, so no tag is written", () => {
    expect(openGraphLocales("pt")).toBeNull();
    expect(openGraphLocales("")).toBeNull();
    expect(openGraphLocales(null)).toBeNull();
    expect(openGraphLocales(42)).toBeNull();
  });

  it("has a tag for every locale of the routing, so a new language cannot be half-added", () => {
    for (const locale of routing.locales) {
      const tags = openGraphLocales(locale);
      expect(tags).not.toBeNull();
      // "xx_YY": a language and a territory, never a bare language.
      expect(tags?.locale).toMatch(/^[a-z]{2}_[A-Z]{2}$/);
      // Every other language of the app is announced, and never the page's own.
      expect(tags?.alternates).toHaveLength(routing.locales.length - 1);
      expect(tags?.alternates).not.toContain(tags?.locale);
    }
  });
});
