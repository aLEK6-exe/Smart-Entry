// 3.6 Part 3: tests of the CSV builder (src/lib/csv.ts) — RFC 4180's own escape cases, pinned
// one by one. The fixtures are the ones this product actually writes: holder names with
// accents and commas, notes with line breaks, quotes in free text.

import { describe, expect, it } from "vitest";
import { csvField, toCsv } from "@/lib/csv";

describe("csvField (minimal quoting, doubled quotes)", () => {
  it("a plain field rides as itself — nothing is quoted that does not need it", () => {
    expect(csvField("Familia")).toBe("Familia");
    expect(csvField("Puerta A")).toBe("Puerta A");
    expect(csvField("José Núñez")).toBe("José Núñez"); // an accent is not a CSV character
    expect(csvField("")).toBe("");
  });

  it("a comma quotes the field", () => {
    expect(csvField("Smith, John")).toBe('"Smith, John"');
  });

  it("a double quote quotes the field and doubles the quote inside it", () => {
    expect(csvField('dijo "hola"')).toBe('"dijo ""hola"""');
    expect(csvField('"')).toBe('""""');
  });

  it("a CR, an LF or both quote the field, the line breaks kept verbatim", () => {
    expect(csvField("line one\rline two")).toBe('"line one\rline two"');
    expect(csvField("line one\nline two")).toBe('"line one\nline two"');
    expect(csvField("line one\r\nline two")).toBe('"line one\r\nline two"');
  });

  it("a field with everything at once is one honest escape, not two", () => {
    expect(csvField('a,b\nc"d')).toBe('"a,b\nc""d"');
    // ...and a field that ENDS with a quote closes with the doubled quote and its own.
    expect(csvField('a,b\nc"d"')).toBe('"a,b\nc""d"""');
  });
});

describe("toCsv (CRLF rows, UTF-8 BOM)", () => {
  it("builds the file: BOM first, fields comma-joined, every row CRLF-ended", () => {
    const csv = toCsv([
      ["holder", "order", "entries"],
      ["Familia", "SR0002", "4"],
    ]);
    expect(csv).toBe("\uFEFFholder,order,entries\r\nFamilia,SR0002,4\r\n");
  });

  it("a field that needs quotes quotes inside its row, the row's commas outside it", () => {
    const csv = toCsv([
      ["holder", "note"],
      ["Smith, John", "ok"],
    ]);
    expect(csv).toBe("\uFEFFholder,note\r\n\"Smith, John\",ok\r\n");
  });

  it("a multi-line note stays ONE field — the CSV never invents a row the door did not write", () => {
    const csv = toCsv([["note"], ["line one\nline two"]]);
    expect(csv).toBe("\uFEFFnote\r\n\"line one\nline two\"\r\n");
  });

  it("one row is one line, the trailing CRLF included — the RFC's own reading", () => {
    expect(toCsv([["only"]])).toBe("\uFEFFonly\r\n");
  });

  it("no rows is the BOM alone, never a naked empty file", () => {
    expect(toCsv([])).toBe("\uFEFF");
  });
});
