// The bodies of this product's e-mails (step 2.7, DLV-01/03/04, UX-11): pure string work — the
// WORDS are resolved by the caller (next-intl, in the senders' own files), this file only gives
// them a shape that survives every mail client: inline styles (no <style> block survives most of
// them), table-free simple divs, a dark violet header that is the brand's, and a white body with
// dark text so both light and dark clients render one legible thing (UX-11's rule).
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

/** The dark header's two lines: the product's name and, under it, the event's title. */
const HEADER_BG = "#270c43";
const HEADER_TITLE = "#ffffff";
const HEADER_SUB = "#c9b8e8";

const BODY_BG = "#f4f1f7";
const BODY_TEXT = "#1c1523";
const BODY_MUTED = "#574b66";
const BODY_BORDER = "#d9d2e3";
const LINK = "#6d3bd8";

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

function linkLine(url: string): string {
  return `  <p style="margin:0 0 20px;font:16px/1.5 ${FONT};"><a href="${url}" style="color:${LINK};word-break:break-all;">${url}</a></p>`;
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
  /** "Tu pedido…", already worded. */
  orderLinkLine: string;
  orderUrl: string | null;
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
      return `    <div style="border:1px solid ${BODY_BORDER};border-radius:12px;padding:16px;margin:0 0 16px;">
        <p style="margin:0 0 4px;font:700 16px/1.4 ${FONT};color:${BODY_TEXT};">${escapeHtml(ticket.typeName)}</p>
        <p style="margin:0 0 4px;font:16px/1.5 ${FONT};color:${BODY_MUTED};">${escapeHtml(ticket.holderLine)}</p>${admits}
        <img src="cid:qr-${index + 1}" alt="QR" width="240" height="240" style="display:block;margin:12px auto 4px;background:#ffffff;border-radius:8px;" />
        <p style="margin:0;text-align:center;font:16px/1.5 ${FONT};"><a href="${ticket.url}" style="color:${LINK};">${ticket.url}</a></p>
      </div>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:${BODY_BG};">
${header(input.appName, input.eventTitle)}
  <div style="max-width:480px;margin:0 auto;padding:24px 16px;font:16px/1.5 ${FONT};color:${BODY_TEXT};">
${paragraph(input.greeting, false)}
${paragraph(input.intro, false)}
${paragraph(input.eventWhen === null ? "" : input.eventWhen, true)}
${paragraph(input.eventWhere === null ? "" : input.eventWhere, true)}
${cards}
${paragraph(input.orderLinkLine, false)}
${input.orderUrl === null ? "" : linkLine(input.orderUrl)}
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
  /** Link sections: a worded label line, then the address on its own line. */
  links: readonly { label: string; url: string }[];
  footer: string | null;
};

/** The links / rejection / proof-notice e-mails: words, an optional verbatim reason, links. */
export function composeSimpleEmail(input: SimpleEmailInput): ComposedEmail {
  const reasonBlock =
    input.reason === null
      ? ""
      : `  <blockquote style="margin:0 0 16px;padding:12px 16px;border-left:4px solid ${BODY_BORDER};font:16px/1.5 ${FONT};color:${BODY_TEXT};white-space:pre-line;">${escapeHtml(input.reason)}</blockquote>`;

  const linkBlocks = input.links
    .map((link) => `${paragraph(link.label, false)}${linkLine(link.url)}`)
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
