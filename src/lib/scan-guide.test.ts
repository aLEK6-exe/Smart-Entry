import { describe, expect, it } from "vitest";
import { SCAN_GUIDE, guideLang, splitBold, type ScanGuide } from "./scan-guide";

// SCN-17: the guide is Appendix A of requirements.md, word for word, in both languages, and it
// is one source for the invite page and the scanner. These tests pin the shape (parity, so a
// section added in one language cannot go missing in the other), the essentials a staff member
// has to find (the iPhone and Android flows, the Prepare button), and the bold splitter.

const LANGS = ["es", "en"] as const;

/** The section at `index`, or a failed test rather than an undefined read. */
function section(lang: (typeof LANGS)[number], index: number) {
  const found = SCAN_GUIDE[lang].sections[index];
  if (found === undefined) throw new Error(`missing section ${index} in ${lang}`);
  return found;
}

describe("SCAN_GUIDE", () => {
  it("has the same section count in both languages", () => {
    expect(SCAN_GUIDE.es.sections).toHaveLength(SCAN_GUIDE.en.sections.length);
    expect(SCAN_GUIDE.es.sections).toHaveLength(5);
  });

  it("has the same item count per section in both languages", () => {
    SCAN_GUIDE.es.sections.forEach((section_, index) => {
      expect(section_.items).toHaveLength(section("en", index).items.length);
    });
  });

  it("never ships an empty heading, item, title or warning", () => {
    for (const lang of LANGS) {
      const guide: ScanGuide = SCAN_GUIDE[lang];
      expect(guide.title.trim()).not.toBe("");
      expect(guide.tabWarning.title.trim()).not.toBe("");
      expect(guide.tabWarning.body.trim()).not.toBe("");
      for (const section of guide.sections) {
        expect(section.heading.trim()).not.toBe("");
        expect(section.items.length).toBeGreaterThan(0);
        for (const item of section.items) {
          expect(item.trim()).not.toBe("");
        }
      }
    }
  });

  it("carries the iPhone flow in both languages", () => {
    const es = section("es", 0).items.join(" ");
    const en = section("en", 0).items.join(" ");
    expect(es).toContain("Safari → Compartir → «Ver más» → «Añadir a pantalla de inicio»");
    expect(en).toContain('Safari → Share → "More" → "Add to Home Screen"');
  });

  it("carries the Android install prompt in both languages", () => {
    expect(section("es", 0).items.join(" ")).toContain("«Instalar app»");
    expect(section("en", 0).items.join(" ")).toContain('"Install app"');
  });

  it("names the Prepare button exactly as the scanner labels it", () => {
    expect(section("es", 0).items.join(" ")).toContain("«Preparar para uso sin conexión»");
    expect(section("en", 0).items.join(" ")).toContain('"Prepare for offline use"');
  });

  it("keeps the three 'to avoid problems' bullets in both languages", () => {
    expect(section("es", 2).items).toHaveLength(3);
    expect(section("en", 2).items).toHaveLength(3);
    expect(section("es", 2).items[0]).toContain("sin señal");
    expect(section("en", 2).items[0]).toContain("without signal");
  });

  it("says the pass stays valid until every entry is used", () => {
    expect(section("es", 3).items.join(" ")).toContain("hasta usar todas las entradas");
    expect(section("en", 3).items.join(" ")).toContain("until every entry is used");
  });
});

describe("guideLang", () => {
  it("reads English from 'en' and anything English-prefixed", () => {
    expect(guideLang("en")).toBe("en");
    expect(guideLang("en-US")).toBe("en");
    expect(guideLang("EN")).toBe("en");
  });

  it("reads Spanish from 'es' and from anything it does not know", () => {
    expect(guideLang("es")).toBe("es");
    expect(guideLang("es-PY")).toBe("es");
    expect(guideLang("")).toBe("es");
  });
});

describe("splitBold", () => {
  it("returns plain text as one run", () => {
    expect(splitBold("No abras el escáner por primera vez sin señal.")).toEqual([
      { text: "No abras el escáner por primera vez sin señal.", bold: false },
    ]);
  });

  it("splits one bold run out of a line", () => {
    expect(splitBold("**iPhone:** abrí el enlace")).toEqual([
      { text: "iPhone:", bold: true },
      { text: " abrí el enlace", bold: false },
    ]);
  });

  it("splits two bold runs", () => {
    expect(splitBold("Si el QR es un **pase grupal**, tocá **«Entran todos (N)»**.")).toEqual([
      { text: "Si el QR es un ", bold: false },
      { text: "pase grupal", bold: true },
      { text: ", tocá ", bold: false },
      { text: "«Entran todos (N)»", bold: true },
      { text: ".", bold: false },
    ]);
  });

  it("leaves an unclosed marker literal", () => {
    expect(splitBold("a **b")).toEqual([{ text: "a **b", bold: false }]);
  });

  it("returns nothing for an empty line", () => {
    expect(splitBold("")).toEqual([]);
  });
});
