// Pure rules for the WhatsApp preview card (step 1.15, Part 3).
//
// The card is a 1200×630 PNG built at request time by `next/og` (`opengraph-image.tsx`). This file
// holds the parts that can be decided without drawing anything, so they are unit tested:
//
//   * the SIZE, and the limits of the cover it is allowed to wait for;
//   * the PALETTE, which is the light theme of Daylight and nothing else — `og-card.test.ts` reads
//     `globals.css` and fails if a colour here stops matching its token;
//   * `clampText`, because a card cannot scroll: a title longer than two lines has to be cut, and it
//     must be cut at a word and end in an ellipsis rather than disappear behind the edge.
//
// WHY THE COVER HAS A CEILING AT ALL. The card exists because WhatsApp drops images it finds too
// big (see 1.15 (a)), so a card that waits for a 5 MiB phone photo, or that fails when the storage
// is slow, would reproduce the problem it was built to solve. Past the ceiling, or after the
// timeout, the card falls back to the tinted band with the calendar, which is always right and
// always fast.
//
// WHAT IS NOT HERE: the fetch (that is the route), the JSX, and any Spanish or English word. The
// words arrive already translated, as everywhere else in this project.

/** The card's size. Also exported as `size` by the route, which is what the tags read. */
export const CARD_SIZE = { width: 1200, height: 630 } as const;

/** The largest cover the card will draw: 1.5 MiB, well under the 5 MiB the bucket allows. */
export const CARD_MAX_COVER_BYTES = 1_572_864;

/** How long the card waits for the cover before drawing the tinted band instead. */
export const CARD_COVER_TIMEOUT_MS = 2_500;

/**
 * The palette: the LIGHT theme of Daylight. A picture has no theme toggle, so the card wears the
 * one a first-time visitor sees. The names are the card's, the values are the design's: the test
 * compares each one with its token in `src/app/globals.css` (the `.theme-app` block, and `--accent`
 * above it), so the card cannot drift into its own look.
 */
export const CARD_COLORS = {
  /** `--color-page`: the card's base, the veil over the photo and what the photo fades into. */
  page: "#faf8f5",
  /** `--color-fg`: the title and the product name. */
  fg: "#1c1523",
  /** `--color-fg-muted`: the date, the place and the organizer. */
  muted: "#5f566b",
  /** `--color-line`: the hairline above the footer. */
  line: "#e7e2dc",
  /** `--accent`: the small mark beside the product name. */
  accent: "#7c3aed",
  /** `--color-accent-soft`: the band of an event with no cover, as on the event page. */
  accentSoft: "#ede9fe",
  /** `--color-accent-text`: the icon on that band. */
  accentText: "#6d28d9",
} as const;

/** Which token each colour of the card is, and where it is declared. */
export const CARD_TOKENS: Record<keyof typeof CARD_COLORS, { token: string; block: ".theme-app" | ":root" }> = {
  page: { token: "--color-page", block: ".theme-app" },
  fg: { token: "--color-fg", block: ".theme-app" },
  muted: { token: "--color-fg-muted", block: ".theme-app" },
  line: { token: "--color-line", block: ".theme-app" },
  accent: { token: "--accent", block: ":root" },
  accentSoft: { token: "--color-accent-soft", block: ".theme-app" },
  accentText: { token: "--color-accent-text", block: ".theme-app" },
};

/** How many characters each line of the card may have before it is cut. */
export const CARD_MAX_CHARS = { title: 64, details: 64, when: 56, place: 40, organizer: 30 } as const;

/**
 * A colour from `CARD_COLORS` at an alpha, as `rgba(...)`. The veil and the fade of the card are
 * the page colour at four opacities, and writing them by hand would be four more hexes to keep in
 * step.
 */
export function withAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  const digits = match?.[1];
  if (digits === undefined) throw new Error(`withAlpha expects a #rrggbb colour, got ${hex}`);
  const value = Number.parseInt(digits, 16);
  const red = (value >> 16) & 0xff;
  const green = (value >> 8) & 0xff;
  const blue = value & 0xff;
  const opacity = Math.min(Math.max(alpha, 0), 1);
  return `rgba(${red}, ${green}, ${blue}, ${opacity})`;
}

/**
 * One line of card text, or null when there is nothing to draw. Inner whitespace collapses to
 * single spaces (a title with a line break would otherwise push the card's layout around), and a
 * text longer than `max` is cut at a word and ends in "…", so it is never sliced mid-syllable and
 * never runs past the edge. The result is never longer than `max`, ellipsis included.
 */
export function clampText(value: unknown, max: number): string | null {
  if (typeof value !== "string" || !Number.isSafeInteger(max) || max < 2) return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (text === "") return null;
  if (text.length <= max) return text;

  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  // A word cut is only worth it when it does not throw most of the line away.
  const kept = lastSpace >= Math.floor((max - 1) * 0.6) ? cut.slice(0, lastSpace) : cut;
  return `${kept.trimEnd()}…`;
}

export type CardTextParts = {
  title?: string | null;
  when?: string | null;
  place?: string | null;
  organizer?: string | null;
};

export type CardText = {
  title: string | null;
  /** The when, on its own. Kept for the caller that wants the two apart. */
  when: string | null;
  place: string | null;
  organizer: string | null;
  /** The when and the place on ONE line, joined by " · " and clamped as a whole. */
  details: string | null;
};

/**
 * The lines of the card, each clamped to what its size allows. The details are clamped AFTER the
 * join, not before: two parts that each fit can still make a line that does not, and a line that
 * overflows wraps in the renderer and pushes the footer off the card.
 */
export function cardText(parts: CardTextParts): CardText {
  const title = clampText(parts.title, CARD_MAX_CHARS.title);
  const when = clampText(parts.when, CARD_MAX_CHARS.when);
  const place = clampText(parts.place, CARD_MAX_CHARS.place);
  const organizer = clampText(parts.organizer, CARD_MAX_CHARS.organizer);
  const joined = [when, place].filter((part): part is string => part !== null).join(" · ");
  return {
    title,
    when,
    place,
    organizer,
    details: clampText(joined, CARD_MAX_CHARS.details),
  };
}
