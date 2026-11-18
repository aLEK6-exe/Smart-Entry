// Pure helpers for sharing an event on WhatsApp (step 1.15, Part 1). DLV-05 asks for a "Share on
// WhatsApp" button that uses a `wa.me` link with prefilled text and the URL (and, when Phase 4
// exists, the RRPP code).
//
// WHY A LINK AND NOT THE SHARE SHEET: the requirement names WhatsApp, and an `<a href>` needs no
// JavaScript, works on a slow phone and inside the in-app browsers of WhatsApp and Instagram (which
// 2.3 tests). `navigator.share` would open a chooser instead, and would add a client bundle to the
// one page that has to be fast on 4G (EVT-04).
//
// THE MESSAGE'S SHAPE — the only thing this file decides, because the WORDS come from the page:
//
//     *Noche Neón*                                 the title, in WhatsApp's bold (asterisks)
//     jue, 15 jul 2027 · 20:00 · Club Paraguay      the details the page passes, joined by " · "
//     https://smartentry.lat/e/noche-neon           the address, ALONE on the last line
//
// The address goes last and alone because WhatsApp attaches its preview to the last link of a
// message: a line that continues after the URL can lose the picture and the title card. The title
// is bolded because a shared event should look written on purpose, not pasted.
//
// A part that is missing is LEFT OUT, not printed as an empty gap: an event with no venue shows the
// date only, and an event with no cover or no date still shares its title and address. Only the
// address is required — without it there is nothing to share, and the helper answers null so the
// caller can decide not to show the button.
//
// NO PHONE NUMBER in the `wa.me` address, so WhatsApp opens the chat chooser and the person picks
// who to send it to. The text is encoded with `encodeURIComponent`, which is what turns a space
// into %20, a newline into %0A, "ñ" into %C3%B1 and — the part that matters — "&", "#" and "?" into
// something that cannot end the query string early.
//
// WHAT THIS FILE DOES NOT KNOW: the RRPP code of DLV-05 (Phase 4 gives the type its own link and
// the caller passes that address), the site's origin (`site-origin.ts`), or any Spanish or English
// word.

export const WHATSAPP_SHARE_ORIGIN = "https://wa.me/";

/** The separator between the details ("jue 15 · 20:00 · Club Paraguay"). */
const DETAIL_SEPARATOR = " · ";

/** WhatsApp's bold marker. `*text*` renders bold in a chat; it is plain text in a preview. */
const BOLD = "*";

/** One line of text with its inner whitespace collapsed; null when there is nothing to print. */
function oneLine(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

/** The address, kept exactly as given but only when it is a plain http(s) URL. */
function shareableUrl(value: unknown): string | null {
  const text = oneLine(value);
  if (text === null) return null;
  try {
    const parsed = new URL(text);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? text : null;
  } catch {
    return null;
  }
}

export type ShareMessageParts = {
  /** The event's title. Bolded. */
  title?: string | null;
  /** When it happens, already formatted and already in the page's language. */
  when?: string | null;
  /** Where it happens: the venue, or the address when there is no venue. */
  place?: string | null;
  /** The address being shared. Required. */
  url?: string | null;
};

/**
 * The message a person sends: the bolded title, the details joined by " · ", and the address alone
 * on the last line. null when there is no usable address, because there would be nothing to share.
 */
export function shareMessage(parts: ShareMessageParts): string | null {
  const url = shareableUrl(parts.url);
  if (url === null) return null;

  const title = oneLine(parts.title);
  const details = [oneLine(parts.when), oneLine(parts.place)]
    .filter((part): part is string => part !== null)
    .join(DETAIL_SEPARATOR);

  const lines: string[] = [];
  if (title !== null) lines.push(`${BOLD}${title}${BOLD}`);
  if (details !== "") lines.push(details);
  lines.push(url);
  return lines.join("\n");
}

/**
 * The `wa.me` address that opens WhatsApp with `text` already written, or null when the text is
 * blank. The text is not changed, only encoded, so what the sharer sees is what was composed.
 */
export function whatsappShareUrl(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const message = text.trim();
  if (message === "") return null;
  return `${WHATSAPP_SHARE_ORIGIN}?text=${encodeURIComponent(message)}`;
}
