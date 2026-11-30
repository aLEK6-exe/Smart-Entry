// The bodies of this product's e-mails (step 2.7, DLV-01/03/04, UX-11): pure string work — the
// WORDS are resolved by the caller (next-intl, in the senders' own files), this file only gives
// them a shape that survives every mail client: inline styles (no <style> block survives most of
// them), simple divs, the Daylight violet header with the product's name, and a light body with
// dark text so both light and dark clients render one legible thing (UX-11's rule). An e-mail
// has no theme toggle and a mail app may force its own colours, so it wears the LIGHT theme and
// states every colour it uses.
//
// EVERY LINK IS A BUTTON (UI redesign, rollout step 9): a violet button with a word on it. The
// tickets mail shows only that button — a long ticket address under every code is what made the
// message huge. The other mails still print the address in small type under the button, because
// a mail app can strip a button's look and those messages are the link. The button is one table
// cell: it is what makes the fill and the padding hold in Outlook.
//
// THE QR (DLV-01): one attachment per ticket, `image/png`, referred to as `cid:qr-N` from the HTML
// and carried as Content-ID by the MIME builder — inline by the standard's own mechanism, no
// data-URI that half the clients block.
//
// ESCAPING: every dynamic word (an event title, a holder name, an organizer's rejection reason) is
// somebody else's text and an e-mail client is a browser — escapeHtml on all of it, in ONE place,
// here. URLs are the one exception: they are built by pageUrl from our own tokens and slugs, and
// an escaped & would break the one query they carry.

import {
  escapeHtml,
  type MailAttachment,
} from "@/lib/mail-message";

/**
 * The colours, which are Daylight's light theme: the names are the e-mail's, the values are the
 * design's. `EMAIL_TOKENS` says which token of `src/app/globals.css` each one is, and the test
 * compares them, so an e-mail cannot drift into its own look.
 */
export const EMAIL_COLORS = {
  /** The header's fill, and the button's. */
  accent: "#7c3aed",
  /** What is written on the accent: the product's name, the button's word. */
  onAccent: "#ffffff",
  /** The event's title under the product's name, on the accent. */
  headerSub: "#ede9fe",
  /** The page behind the words. */
  page: "#faf8f5",
  /** A ticket's card. */
  card: "#ffffff",
  text: "#1c1523",
  muted: "#5f566b",
  border: "#e7e2dc",
  /** The address under a button. */
  link: "#6d28d9",
} as const;

/** Which token each colour is. `onAccent` and `card` are plain white: the accent's own rule and surface 1. */
export const EMAIL_TOKENS: Record<keyof typeof EMAIL_COLORS, string | null> = {
  accent: "--accent",
  onAccent: null,
  headerSub: "--color-accent-soft",
  page: "--color-page",
  card: "--color-surface-1",
  text: "--color-fg",
  muted: "--color-fg-muted",
  border: "--color-line",
  link: "--color-accent-text",
};

const HEADER_BG = EMAIL_COLORS.accent;
const HEADER_TITLE = EMAIL_COLORS.onAccent;
const HEADER_SUB = EMAIL_COLORS.headerSub;

const BODY_BG = EMAIL_COLORS.page;
const BODY_TEXT = EMAIL_COLORS.text;
const BODY_MUTED = EMAIL_COLORS.muted;
const BODY_BORDER = EMAIL_COLORS.border;
const LINK = EMAIL_COLORS.link;

const FONT = "Arial, Helvetica, sans-serif";

function header(appName: string, eventTitle: string | null): string {
  const sub =
    eventTitle === null
      ? ""
      : `\n      <p style="margin:6px 0 0;font:16px/1.4 ${FONT};color:${HEADER_SUB};">${escapeHtml(eventTitle)}</p>`;
  return `  <div style="background:${HEADER_BG};padding:28px 16px;text-align:center;">
      <p style="margin:0;font:700 22px/1.2 ${FONT};color:${HEADER_TITLE};letter-spacing:.04em;">${escapeHtml(appName)}</p>${sub}
    </div>`;
}

function paragraph(text: string, muted: boolean): string {
  const color = muted ? BODY_MUTED : BODY_TEXT;
  return `  <p style="margin:0 0 16px;font:16px/1.5 ${FONT};color:${color};">${escapeHtml(text)}</p>`;
}

function greetingLine(text: string): string {
  return `  <p style="margin:0 0 8px;font:700 22px/1.25 ${FONT};color:${BODY_TEXT};">${escapeHtml(text)}</p>`;
}

/** The tickets mail's main action: the order page, full width, with no address under it. */
function primaryButton(url: string, action: string): string {
  return `  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 18px;border-collapse:separate;">
      <tr><td bgcolor="${EMAIL_COLORS.accent}" align="center" style="background:${EMAIL_COLORS.accent};border-radius:12px;padding:14px 16px;"><a href="${url}" style="display:block;font:700 16px/1.2 ${FONT};color:${EMAIL_COLORS.onAccent};text-decoration:none;">${escapeHtml(action)}</a></td></tr>
    </table>`;
}

/** A ticket's own page: a quiet button under its code, with no address under it. */
function quietButton(url: string, action: string): string {
  return `  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;border-collapse:separate;">
      <tr><td align="center" style="border:1px solid ${EMAIL_COLORS.accent};border-radius:999px;padding:8px 14px;"><a href="${url}" style="display:inline-block;font:700 13px/1.2 ${FONT};color:${LINK};text-decoration:none;">${escapeHtml(action)}</a></td></tr>
    </table>`;
}

/**
 * A link: the violet button with its word, and under it the address in small type. `centered`
 * is for a ticket's card, where the button sits under the QR.
 */
function linkButton(url: string, action: string, centered = false): string {
  const align = centered ? "center" : "left";
  const table = centered ? "margin:0 auto 8px;" : "margin:0 0 8px;";
  return `  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="${table}border-collapse:separate;">
      <tr><td bgcolor="${EMAIL_COLORS.accent}" style="background:${EMAIL_COLORS.accent};border-radius:12px;padding:13px 22px;"><a href="${url}" style="display:inline-block;font:700 16px/1.2 ${FONT};color:${EMAIL_COLORS.onAccent};text-decoration:none;">${escapeHtml(action)}</a></td></tr>
    </table>
    <p style="margin:0 0 20px;text-align:${align};font:13px/1.4 ${FONT};"><a href="${url}" style="color:${LINK};word-break:break-all;">${url}</a></p>`;
}

function textHeader(appName: string, eventTitle: string | null): string {
  return eventTitle === null ? appName : `${appName} — ${eventTitle}`;
}

/** The e-mail's attachment names and Content-IDs, one per ticket: "entrada-N.png", "qr-N". */
export function qrAttachment(index: number, base64: string): MailAttachment {
  return {
    filename: `entrada-${index + 1}.png`,
    contentId: `qr-${index + 1}`,
    contentType: "image/png",
    contentBase64: base64,
  };
}

export type TicketsEmailTicket = {
  /** The ticket type's name, the card's first line. */
  typeName: string;
  /** "Titular: {name}", already worded. */
  holderLine: string;
  /** "Admite a N personas", already worded; null for a single-entry ticket (the name says it). */
  admitsLine: string | null;
  /** The QR PNG as base64 (no data: prefix). */
  qrBase64: string;
  /** The ticket page's absolute address. */
  url: string;
};

/** The word on a button, already worded by the caller ("Ver entrada"). */
export type ButtonWord = string;

export type TicketsEmailInput = {
  subject: string;
  appName: string;
  eventTitle: string;
  /** The event's when, already worded in its timezone; null shows no line. */
  eventWhen: string | null;
  /** The event's where, already worded; null shows no line. */
  eventWhere: string | null;
  greeting: string;
  intro: string;
  tickets: readonly TicketsEmailTicket[];
  /** The word on each ticket's button. */
  ticketAction: ButtonWord;
  /** "Tu pedido…", already worded. */
  orderLinkLine: string;
  orderUrl: string | null;
  /** The word on the order's button. */
  orderAction: ButtonWord;
  footer: string;
};

export type ComposedEmail = {
  subject: string;
  text: string;
  html: string;
  attachments: readonly MailAttachment[];
};

/** The QR e-mail (DLV-01): one card per ticket, each with its inline QR and its page link. */
export function composeTicketsEmail(input: TicketsEmailInput): ComposedEmail {
  const attachments = input.tickets.map((ticket, index) => qrAttachment(index, ticket.qrBase64));

  const cards = input.tickets
    .map((ticket, index) => {
      const admits =
        ticket.admitsLine === null
          ? ""
          : `\n        <p style="margin:0 0 4px;font:16px/1.5 ${FONT};color:${BODY_MUTED};">${escapeHtml(ticket.admitsLine)}</p>`;
      // The QR sits on plain white whatever the theme of the mail app: a tinted or inverted QR
      // is one a door cannot read (UX-07).
      return `    <div style="background:${EMAIL_COLORS.card};border:1px solid ${BODY_BORDER};border-radius:14px;padding:12px 12px 14px;margin:0 0 12px;">
        <p style="margin:0;font:700 15px/1.3 ${FONT};color:${BODY_TEXT};">${escapeHtml(ticket.typeName)}</p>
        <p style="margin:2px 0 0;font:14px/1.4 ${FONT};color:${BODY_MUTED};">${escapeHtml(ticket.holderLine)}</p>${admits}
        <img src="cid:qr-${index + 1}" alt="QR" width="132" height="132" style="display:block;width:132px;height:132px;margin:10px auto 8px;background:#ffffff;border-radius:8px;" />
      ${quietButton(ticket.url, input.ticketAction)}
      </div>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:${BODY_BG};">
${header(input.appName, input.eventTitle)}
  <div style="max-width:480px;margin:0 auto;padding:20px 16px 8px;font:16px/1.5 ${FONT};color:${BODY_TEXT};">
${greetingLine(input.greeting)}
${paragraph(input.intro, false)}
${paragraph(input.eventWhen === null ? "" : input.eventWhen, true)}
${paragraph(input.eventWhere === null ? "" : input.eventWhere, true)}
${input.orderUrl === null ? "" : primaryButton(input.orderUrl, input.orderAction)}
${cards}
${paragraph(input.footer, true)}
  </div>
</body>
</html>`;

  // The text version: every card's facts and link, so a plain-text client loses nothing but ink.
  const textTickets = input.tickets
    .map((ticket) => {
      const admits = ticket.admitsLine === null ? "" : `\n${ticket.admitsLine}`;
      return `${ticket.typeName}\n${ticket.holderLine}${admits}\n${ticket.url}`;
    })
    .join("\n\n");
  const text = [
    textHeader(input.appName, input.eventTitle),
    "",
    input.greeting,
    input.intro,
    ...(input.eventWhen === null ? [] : [input.eventWhen]),
    ...(input.eventWhere === null ? [] : [input.eventWhere]),
    "",
    textTickets,
    "",
    input.orderLinkLine,
    ...(input.orderUrl === null ? [] : [input.orderUrl]),
    "",
    input.footer,
  ].join("\n");

  return { subject: input.subject, text, html, attachments };
}

export type SimpleEmailInput = {
  subject: string;
  appName: string;
  eventTitle: string | null;
  /** The words, in order. */
  paragraphs: readonly string[];
  /**
   * The organizer's rejection reason (ORD-10), shown verbatim in its own block — the buyer earned
   * the answer exactly as it was written, the same rule the buyer's page follows.
   */
  reason: string | null;
  /** Link sections: a worded label line, then the button with its word, then the address. */
  links: readonly { label: string; url: string; action: ButtonWord }[];
  footer: string | null;
};

/** The links / rejection / proof-notice e-mails: words, an optional verbatim reason, links. */
export function composeSimpleEmail(input: SimpleEmailInput): ComposedEmail {
  const reasonBlock =
    input.reason === null
      ? ""
      : `  <blockquote style="margin:0 0 16px;padding:12px 16px;border-left:4px solid ${BODY_BORDER};font:16px/1.5 ${FONT};color:${BODY_TEXT};white-space:pre-line;">${escapeHtml(input.reason)}</blockquote>`;

  const linkBlocks = input.links
    .map((link) => `${paragraph(link.label, false)}\n${linkButton(link.url, link.action)}`)
    .join("\n");

  const html = `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:${BODY_BG};">
${header(input.appName, input.eventTitle)}
  <div style="max-width:480px;margin:0 auto;padding:24px 16px;font:16px/1.5 ${FONT};color:${BODY_TEXT};">
${input.paragraphs.map((text) => paragraph(text, false)).join("\n")}
${reasonBlock}
${linkBlocks}
${input.footer === null ? "" : paragraph(input.footer, true)}
  </div>
</body>
</html>`;

  const text = [
    textHeader(input.appName, input.eventTitle),
    "",
    ...input.paragraphs,
    ...(input.reason === null ? [] : ["", input.reason]),
    ...input.links.flatMap((link) => ["", link.label, link.url]),
    ...(input.footer === null ? [] : ["", input.footer]),
  ].join("\n");

  return { subject: input.subject, text, html, attachments: [] };
}
