import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readHexTokens } from "./design-tokens";
import {
  CARD_COLORS,
  CARD_MAX_CHARS,
  CARD_OWN_COLORS,
  CARD_SIZE,
  cardText,
  clampText,
  withAlpha,
} from "./og-card";

// The tokens the card draws with, read from the same file the rest of the app reads.
const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const TOKENS = readHexTokens(CSS);

describe("the card's palette", () => {
  type OwnColor = (typeof CARD_OWN_COLORS)[number];

  it("takes every colour that is a token from globals.css, and not from a copy of it", () => {
    const expected: Record<Exclude<keyof typeof CARD_COLORS, OwnColor>, string> = {
      surface: "--color-surface-1",
      fg: "--color-fg",
      muted: "--color-fg-muted",
      line: "--color-line",
      accent: "--accent",
      accent2: "--accent-2",
    };
    for (const [key, token] of Object.entries(expected)) {
      const value = TOKENS.get(token);
      expect(value, `${token} is not in globals.css`).toBeDefined();
      expect(CARD_COLORS[key as keyof typeof CARD_COLORS], `${key} drifted from ${token}`).toBe(value);
    }
  });

  it("owns three colours of the retired page background, which are no longer in globals.css", () => {
    expect([...CARD_OWN_COLORS].sort()).toEqual(["centre", "edge", "glow"]);
    for (const key of CARD_OWN_COLORS) {
      expect(CARD_COLORS[key]).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(CSS).not.toMatch(/--atmosphere-|neon-cyan/);
  });

  it("is a size WhatsApp accepts without shrinking anything", () => {
    expect(CARD_SIZE).toEqual({ width: 1200, height: 630 });
  });
});

describe("withAlpha", () => {
  it("turns a token into rgba, so the scrim is the surface colour and not a fifth hex", () => {
    expect(withAlpha("#0e0817", 0.55)).toBe("rgba(14, 8, 23, 0.55)");
    expect(withAlpha("#FFFFFF", 1)).toBe("rgba(255, 255, 255, 1)");
    expect(withAlpha("#000000", 0)).toBe("rgba(0, 0, 0, 0)");
  });

  it("keeps the alpha inside 0 and 1", () => {
    expect(withAlpha("#0e0817", 4)).toBe("rgba(14, 8, 23, 1)");
    expect(withAlpha("#0e0817", -1)).toBe("rgba(14, 8, 23, 0)");
  });

  it("refuses anything that is not a #rrggbb colour", () => {
    expect(() => withAlpha("rebeccapurple", 0.5)).toThrow();
    expect(() => withAlpha("#fff", 0.5)).toThrow();
    expect(() => withAlpha("#gggggg", 0.5)).toThrow();
  });
});

describe("clampText", () => {
  it("leaves a text that fits exactly alone", () => {
    expect(clampText("Noche Neón", 64)).toBe("Noche Neón");
    expect(clampText("12345", 5)).toBe("12345");
  });

  it("collapses inner whitespace, because a line break would move the card's layout", () => {
    expect(clampText("  Noche\n\t Neón  ", 64)).toBe("Noche Neón");
  });

  it("answers null for nothing to draw", () => {
    expect(clampText("", 10)).toBeNull();
    expect(clampText("   ", 10)).toBeNull();
    expect(clampText(null, 10)).toBeNull();
    expect(clampText(42, 10)).toBeNull();
    expect(clampText("texto", 1)).toBeNull();
    expect(clampText("texto", 2.5)).toBeNull();
  });

  it("cuts at a word and ends in an ellipsis, never past the limit", () => {
    expect(clampText("Noche Neón en el Club Paraguay", 20)).toBe("Noche Neón en el…");
    const cut = clampText("Noche Neón en el Club Paraguay", 20);
    expect(cut?.length).toBeLessThanOrEqual(20);
    expect(cut?.endsWith("…")).toBe(true);
  });

  it("hard-cuts a single word too long to cut at a space", () => {
    expect(clampText("Supercalifragilisticoespialidoso", 10)).toBe("Supercali…");
    expect(clampText("Supercalifragilisticoespialidoso", 10)?.length).toBe(10);
  });

  it("keeps an accented character whole: the cut counts characters, not bytes", () => {
    expect(clampText("Ñandú Ñandú Ñandú", 8)).toBe("Ñandú…");
  });
});

describe("cardText", () => {
  it("clamps each line to what its size allows", () => {
    const text = cardText({
      title: "x".repeat(200),
      when: "j".repeat(200),
      place: "p".repeat(200),
      organizer: "o".repeat(200),
    });
    expect(text.title?.length).toBe(CARD_MAX_CHARS.title);
    expect(text.when?.length).toBe(CARD_MAX_CHARS.when);
    expect(text.place?.length).toBe(CARD_MAX_CHARS.place);
    expect(text.organizer?.length).toBe(CARD_MAX_CHARS.organizer);
  });

  it("joins the when and the place into one line, and clamps the JOINED line", () => {
    expect(cardText({ when: "jue, 19 nov 2026", place: "Casa de la Música" }).details).toBe(
      "jue, 19 nov 2026 · Casa de la Música",
    );
    // Each part fits on its own; together they do not, and the line must still fit the card.
    const long = cardText({ when: "j".repeat(56), place: "p".repeat(40) });
    expect(long.when?.length).toBe(56);
    expect(long.place?.length).toBe(40);
    expect(long.details?.length).toBeLessThanOrEqual(CARD_MAX_CHARS.details);
    expect(long.details?.endsWith("…")).toBe(true);
  });

  it("keeps a missing part missing, so the card draws no empty line for it", () => {
    expect(cardText({ title: "Noche Neón" })).toEqual({
      title: "Noche Neón",
      when: null,
      place: null,
      organizer: null,
      details: null,
    });
    expect(cardText({})).toEqual({
      title: null,
      when: null,
      place: null,
      organizer: null,
      details: null,
    });
  });
});
