import { describe, expect, it } from "vitest";
import { isValidSlug, slugify } from "./slug";

describe("slugify", () => {
  it("lowercases, strips accents and joins words with hyphens", () => {
    expect(slugify("Fiestas Ñandú & Cía.")).toBe("fiestas-nandu-cia");
  });

  it("trims separators and collapses repeats", () => {
    expect(slugify("  --Under   Access--  ")).toBe("under-access");
  });

  it("never ends in a hyphen after truncation", () => {
    const slug = slugify(`${"a".repeat(59)} b`);
    expect(slug.endsWith("-")).toBe(false);
    expect(slug.length).toBeLessThanOrEqual(60);
  });

  it("returns an empty string when nothing usable is left", () => {
    expect(slugify("¡¡¡")).toBe("");
  });
});

describe("isValidSlug", () => {
  it("accepts normal slugs", () => {
    expect(isValidSlug("under-access")).toBe(true);
    expect(isValidSlug("fiesta2026")).toBe(true);
  });

  it("rejects what the database would reject", () => {
    expect(isValidSlug("ab")).toBe(false);
    expect(isValidSlug("-abc")).toBe(false);
    expect(isValidSlug("abc-")).toBe(false);
    expect(isValidSlug("a--b")).toBe(false);
    expect(isValidSlug("Abc")).toBe(false);
    expect(isValidSlug("a".repeat(61))).toBe(false);
  });
});
