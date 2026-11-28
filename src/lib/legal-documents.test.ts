// The four published files, read for real: what the /terms and /privacy pages will show.
import { describe, expect, it } from "vitest";
import {
  PLACEHOLDER,
  fillPlaceholders,
  legalLocale,
  legalPlaceholders,
  loadLegalDocument,
  type LegalKind,
  type LegalLocale,
} from "./legal-documents";
import { plainText, type Block } from "./legal-markdown";
import { LEGAL_EFFECTIVE_DATE, legalTextsInForce } from "./legal-status";

const KINDS: LegalKind[] = ["terms", "privacy"];
const LOCALES: LegalLocale[] = ["es", "en"];

/** Every word a reader would see in the body, tables and nested lists included. */
function words(blocks: readonly Block[]): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case "heading":
        case "paragraph":
        case "note":
          return plainText(block.text);
        case "list":
          return block.items.map((item) => `${plainText(item.text)} ${words(item.children)}`).join(" ");
        case "table":
          return [block.head, ...block.rows].flat().map(plainText).join(" ");
        default:
          return "";
      }
    })
    .join(" ");
}

const sections = (blocks: readonly Block[]): number =>
  blocks.filter((block) => block.kind === "heading" && block.level === 2).length;

describe("the published legal texts", () => {
  for (const kind of KINDS) {
    for (const locale of LOCALES) {
      it(`${kind}.${locale} has a title and a body`, () => {
        const document = loadLegalDocument(kind, locale);
        expect(document).not.toBeNull();
        expect(document?.title).toContain("Smart Entry");
        expect(sections(document?.body ?? [])).toBeGreaterThan(5);
      });

      it(`${kind}.${locale} leaves no placeholder in what a reader sees`, () => {
        const document = loadLegalDocument(kind, locale);
        expect(words(document?.body ?? []).match(PLACEHOLDER)).toBeNull();
      });

      it(`${kind}.${locale} keeps its notes to the editor out of the body`, () => {
        const document = loadLegalDocument(kind, locale);
        expect(document?.notes.length).toBeGreaterThan(0);
        expect(words(document?.body ?? [])).not.toMatch(/README\.md|Not published|No publicado/);
      });
    }

    it(`${kind}: the translation has the same sections as the Spanish text`, () => {
      expect(sections(loadLegalDocument(kind, "en")?.body ?? [])).toBe(
        sections(loadLegalDocument(kind, "es")?.body ?? []),
      );
    });
  }

  it("names the operator and the contact address", () => {
    for (const locale of LOCALES) {
      const text = words(loadLegalDocument("terms", locale)?.body ?? []);
      expect(text).toContain("ITG Solutions");
      expect(text).toContain("soporte@smartentry.lat");
    }
  });
});

describe("placeholders", () => {
  it("the hosting provider reads as a generic phrase until it has a name", () => {
    expect(fillPlaceholders("- [PROVEEDOR DE ALOJAMIENTO] (app), en Brasil.", legalPlaceholders("es"))).toBe(
      "- Nuestro proveedor de alojamiento (app), en Brasil.",
    );
    expect(fillPlaceholders("- [HOSTING PROVIDER] (app), in Brazil.", legalPlaceholders("en"))).toBe(
      "- Our hosting provider (app), in Brazil.",
    );
    expect(fillPlaceholders("- [HOSTING PROVIDER] (app)", legalPlaceholders("en", "Acme Cloud"))).toBe(
      "- Acme Cloud (app)",
    );
  });

  it("leaves a placeholder it does not know as it is, so the test above catches it", () => {
    expect(fillPlaceholders("Since [FECHA].", legalPlaceholders("es"))).toBe("Since [FECHA].");
  });

  it("does not mistake ordinary brackets for a placeholder", () => {
    expect("[10] days, [x] done, [Ana]".match(PLACEHOLDER)).toBeNull();
  });
});

describe("legalTextsInForce", () => {
  it("is false with no date, and true with a real one", () => {
    expect(legalTextsInForce(null)).toBe(false);
    expect(legalTextsInForce("2027-01-15")).toBe(true);
  });

  it("does not take a date that is not a day, or is written another way", () => {
    expect(legalTextsInForce("")).toBe(false);
    expect(legalTextsInForce("15/01/2027")).toBe(false);
    expect(legalTextsInForce("2027-02-30")).toBe(false);
    expect(legalTextsInForce("2027-13-01")).toBe(false);
    expect(legalTextsInForce("soon")).toBe(false);
  });

  it("follows the configured date", () => {
    expect(legalTextsInForce()).toBe(LEGAL_EFFECTIVE_DATE !== null && legalTextsInForce(LEGAL_EFFECTIVE_DATE));
  });
});

describe("legalLocale", () => {
  it("English gets the translation, everything else the Spanish text", () => {
    expect(legalLocale("en")).toBe("en");
    expect(legalLocale("es")).toBe("es");
    expect(legalLocale("pt")).toBe("es");
  });
});
