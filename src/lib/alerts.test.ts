// 3.6 Part 2: tests of the alert presses' pure halves (src/lib/alerts.ts) — the mandatory
// note's cleaning, the doors' error map and the result's skeptic reader. The words and
// SQLSTATEs are the migration's own (20261204120000_scan_report.sql, section 3's header).

import { describe, expect, it } from "vitest";
import { ALERT_NOTE_MAX, cleanAlertNote, mapAlertError, readAlertActionResult } from "@/lib/alerts";

const ALERT = "00000000-0000-0000-0000-000000a5e001";

describe("cleanAlertNote (the note is MANDATORY — the table's own check says a non-open alert carries one)", () => {
  it("takes a one-line note verbatim", () => {
    expect(cleanAlertNote(" Puerta B equivocada. ")).toBe("Puerta B equivocada.");
  });

  it("keeps the line breaks the organizer wrote (cleanMultiLine's own rule), flattening only the excess", () => {
    expect(cleanAlertNote("Línea uno.\n\n\n\nLínea dos.")).toBe("Línea uno.\n\nLínea dos.");
  });

  it("refuses an empty note — there is no optional branch, the void reason's shape copies nothing", () => {
    expect(cleanAlertNote("")).toBeNull();
    expect(cleanAlertNote("   \n  \n  ")).toBeNull();
    expect(cleanAlertNote(null)).toBeNull();
    expect(cleanAlertNote(42)).toBeNull();
  });

  it("refuses a note past 500 code points — counted in code points, not UTF-16 units", () => {
    expect(cleanAlertNote("añ".repeat(251))).toBeNull(); // 502 code points
    expect(cleanAlertNote("é".repeat(500))).not.toBeNull(); // 500, the boundary
    expect(ALERT_NOTE_MAX).toBe(500);
  });
});

describe("mapAlertError (first problem reported)", () => {
  it("maps the lifecycle's own words, by message first and SQLSTATE second", () => {
    expect(mapAlertError({ message: "alert_not_open", code: "P0001" })).toBe("alert_not_open");
    expect(mapAlertError({ message: "anything", code: "P0001" })).toBe("alert_not_open");
    expect(mapAlertError({ message: "alert_not_found", code: "P0002" })).toBe("alert_not_found");
    expect(mapAlertError({ message: "note_invalid", code: "22023" })).toBe("note_invalid");
    expect(mapAlertError({ message: "not allowed", code: "42501" })).toBe("not_allowed");
    expect(mapAlertError({ message: "not authenticated", code: "28000" })).toBe("not_allowed");
  });

  it("an unknown word is generic — the server log is where the answer lives", () => {
    expect(mapAlertError({ message: "something else", code: "XX999" })).toBe("generic");
    expect(mapAlertError({ message: null, code: null })).toBe("generic");
  });
});

describe("readAlertActionResult", () => {
  it("reads a press's own answer: the id it wrote and the status it left", () => {
    expect(readAlertActionResult({ id: ALERT, status: "acknowledged" })).toEqual({
      id: ALERT,
      status: "acknowledged",
    });
    expect(readAlertActionResult({ id: ALERT, status: "resolved" })).toEqual({
      id: ALERT,
      status: "resolved",
    });
  });

  it("a status the presses never answer (open, or outside the lifecycle) is not a result", () => {
    expect(readAlertActionResult({ id: ALERT, status: "open" })).toBeNull();
    expect(readAlertActionResult({ id: ALERT, status: "closed" })).toBeNull();
  });

  it("a shape nobody can name is not a result — refuse rather than act on it", () => {
    expect(readAlertActionResult({ id: "not-a-uuid", status: "resolved" })).toBeNull();
    expect(readAlertActionResult({ id: ALERT })).toBeNull();
    expect(readAlertActionResult("nope")).toBeNull();
    expect(readAlertActionResult(null)).toBeNull();
    expect(readAlertActionResult([])).toBeNull();
  });
});
