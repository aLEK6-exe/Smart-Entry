// An e-mail as bytes (step 2.7, DLV-01/03/04): one builder that produces the MIME text both doors
// understand. Pure string work — the transport (mail/send.ts) and the words (mail/tickets-email.ts)
// live elsewhere, and everything here is unit tested, because an e-mail that is subtly malformed
// fails in ways no type checker catches (a boundary that appears in the content, a subject with a
// raw accent, a line the SMTP reader splits wrongly).
//
// THE SHAPE (multipart/related, because DLV-01 inlines one QR image per ticket):
//
//   From / To / Subject / Date / Message-ID / MIME-Version
//   multipart/related
//     multipart/alternative
//       text/plain  charset=utf-8, base64      the words every client shows
//       text/html   charset=utf-8, base64      the branded body (UX-11)
//     image/png     inline, Content-ID         one attachment per ticket QR
//
// WHY BASE64 FOR THE BODIES: the words are Spanish and English (UTF-8), and the alternative would
// be quoted-printable with its escaping rules; base64 cannot contain a boundary, needs no escaping
// of "From " lines or 8-bit characters, and every client decodes it. The QR PNGs are base64 by
// nature. One encoding, one set of rules, no borderline case.
//
// WHY CRLF EVERYWHERE: SMTP is a line protocol that defines lines as CRLF (RFC 5322 §2.1); a
// MIME built with bare LF is misparsed by strict servers. The builder is the one place that
// decides, and `dotStuffed` below works on the same CRLF lines.
//
// THE SUBJECT is one header word, encoded with RFC 2047 B-encoding only when it needs it: the
// Spanish words carry accents ("Tus entradas — Noche Neón"), and a raw 8-bit subject is accepted
// by many clients but not promised by any. ASCII subjects pass through unchanged so the common
// case stays readable in logs.
//
// Date and Message-ID are PASSED IN (the caller owns the clock and the randomness); the builder
// stays pure and testable.

/** One inline attachment: the PNG of one ticket's QR. */
export type MailAttachment = {
  filename: string;
  /** What the HTML refers to (`<img src="cid:…">`); unique per message. */
  contentId: string;
  contentType: string;
  /** The file's bytes as base64 (no data: prefix). */
  contentBase64: string;
};

export type MailMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: readonly MailAttachment[];
  /** Already-formatted RFC 5322 date, e.g. "Wed, 18 Nov 2026 06:00:00 GMT". */
  date: string;
  /** Already-formed "<uuid@domain>"; the builder writes it verbatim. */
  messageId: string;
};

const CRLF = "\r\n";
/** RFC 2045: encoded lines are at most 76 characters. */
const BASE64_LINE = 76;

/**
 * "Tus entradas" -> "Tus entradas"; "Tus entradas — Noche Neón" -> one encoded word. The whole
 * subject must be one word (no folding): our subjects are short, and a folder would only give
 * middle-of-the-road clients a way to disagree.
 */
export function encodeHeaderWord(text: string): string {
  if (text === "") return "";
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const encoded = Buffer.from(text, "utf8").toString("base64");
  return `=?UTF-8?B?${encoded}?=`;
}

/** "AAAA…" -> the same bytes wrapped at 76 characters, CRLF between the lines. */
export function wrapBase64(base64: string, lineLength: number = BASE64_LINE): string {
  if (lineLength < 1) throw new RangeError("lineLength must be at least 1");
  const lines: string[] = [];
  for (let index = 0; index < base64.length; index += lineLength) {
    lines.push(base64.slice(index, index + lineLength));
  }
  return lines.join(CRLF);
}

/**
 * A last guard before the transport: one @, a local part of 1..64 characters, a host with at least
 * two dot-separated labels. create_order already judged the buyer's address with the same intent;
 * this mirror stops a send to an address no door would accept (the words say "we could not send",
 * never "this address is wrong" — the log carries the detail).
 */
export function isEmailShape(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  const at = trimmed.indexOf("@");
  if (at < 1 || trimmed.lastIndexOf("@") !== at) return false;
  const local = trimmed.slice(0, at);
  const host = trimmed.slice(at + 1);
  if (local.length > 64 || host.length < 3 || host.length > 255) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  return labels.every((label) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(label) && label.length <= 63);
}

// Domains nobody can own, set aside for tests and documentation (RFC 2606 and RFC 6761): the
// top-level names .test, .example, .invalid and .localhost, and example.com, example.net and
// example.org with everything under them.
const RESERVED_TOP_LEVEL = new Set(["test", "example", "invalid", "localhost"]);
const RESERVED_DOMAINS = ["example.com", "example.net", "example.org"];

/**
 * True for an address on a domain that is reserved for tests and can never receive mail, such as
 * `buyer@example.test`. The local test data is full of them. The real mail door (Resend) skips
 * these: sending one only produces a bounce, and bounces count against the sending domain. The
 * development door (Mailpit) still takes them, since catching test mail is what it is for.
 */
export function isReservedTestAddress(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const host = text.trim().toLowerCase().split("@").pop() ?? "";
  const top = host.split(".").pop() ?? "";
  return (
    RESERVED_TOP_LEVEL.has(top) ||
    RESERVED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
  );
}

/** The domain after the @, lower-cased; "smartentry.local" when there is none to read. */
export function domainOfAddress(email: string): string {
  const at = email.lastIndexOf("@");
  const domain = at === -1 ? "" : email.slice(at + 1).toLowerCase();
  return domain === "" ? "smartentry.local" : domain;
}

/**
 * "Wed, 18 Nov 2026 06:00:00 GMT" — Date.toUTCString() is already RFC 5322's shape ("GMT" is the
 * legacy alias of +0000 every parser accepts). Pure: the Date is passed in.
 */
export function formatRfc5322Date(date: Date): string {
  return date.toUTCString();
}

/** Reads one SMTP reply line: "250 foo" is complete, "250-foo" continues. null when no code leads. */
export function parseSmtpReply(line: string): { code: number; done: boolean } | null {
  const match = /^(\d{3})([- ])/.exec(line);
  if (match === null) return null;
  const code = Number(match[1]);
  if (code < 200 || code > 599) return null;
  return { code, done: match[2] === " " };
}

/**
 * The MIME text of one message. Throws (the caller's own mistake, the house rule) when the
 * addresses are not addresses, the subject is empty, or an attachment repeats its content id: a
 * message that cannot be sent should never be half-sent.
 */
export function buildEmailMime(message: MailMessage): string {
  if (!isEmailShape(message.from) || !isEmailShape(message.to)) {
    throw new TypeError("from and to must be e-mail addresses");
  }
  if (message.subject.trim() === "") {
    throw new TypeError("subject must not be empty");
  }
  const seenIds = new Set<string>();
  for (const attachment of message.attachments) {
    if (attachment.contentId === "" || seenIds.has(attachment.contentId)) {
      throw new TypeError("attachment content ids must be unique and non-empty");
    }
    seenIds.add(attachment.contentId);
    if (attachment.filename === "" || attachment.contentBase64 === "") {
      throw new TypeError("attachments need a filename and content");
    }
  }

  // Base64 content can never contain "-" runs that start with "--", so a boundary prefixed with
  // "--=smartentry" cannot collide with any encoded part — and the date makes two messages built
  // in the same second disagree, which is all a boundary owes.
  const outer = `--=smartentry-${Buffer.from(message.date).toString("hex").slice(-24)}`;
  const inner = `${outer}-alt`;

  const parts: string[] = [];
  parts.push(`From: ${message.from.trim()}`);
  parts.push(`To: ${message.to.trim()}`);
  parts.push(`Subject: ${encodeHeaderWord(message.subject.trim())}`);
  parts.push(`Date: ${message.date}`);
  parts.push(`Message-ID: ${message.messageId}`);
  parts.push("MIME-Version: 1.0");
  parts.push(`Content-Type: multipart/related; boundary="${outer}"`);
  parts.push("");
  parts.push(`--${outer}`);
  parts.push(`Content-Type: multipart/alternative; boundary="${inner}"`);
  parts.push("");
  parts.push(`--${inner}`);
  parts.push('Content-Type: text/plain; charset=utf-8');
  parts.push("Content-Transfer-Encoding: base64");
  parts.push("");
  parts.push(wrapBase64(Buffer.from(message.text, "utf8").toString("base64")));
  parts.push(`--${inner}`);
  parts.push('Content-Type: text/html; charset=utf-8');
  parts.push("Content-Transfer-Encoding: base64");
  parts.push("");
  parts.push(wrapBase64(Buffer.from(message.html, "utf8").toString("base64")));
  parts.push(`--${inner}--`);
  for (const attachment of message.attachments) {
    parts.push(`--${outer}`);
    parts.push(`Content-Type: ${attachment.contentType}; name="${attachment.filename}"`);
    parts.push("Content-Transfer-Encoding: base64");
    parts.push(`Content-Disposition: inline; filename="${attachment.filename}"`);
    parts.push(`Content-ID: <${attachment.contentId}>`);
    parts.push("");
    parts.push(wrapBase64(attachment.contentBase64));
  }
  parts.push(`--${outer}--`);
  return parts.join(CRLF) + CRLF;
}

/**
 * SMTP's DATA rule (RFC 5321 §4.5.2): a line that starts with "." gets one more, so the receiver
 * can tell content from the end-of-data dot. The input is the built MIME (CRLF lines); the output
 * is byte-identical except for those doubled leading dots.
 */
export function dotStuffed(mime: string): string {
  const lines = mime.split(CRLF);
  const stuffed = lines.map((line) => (line.startsWith(".") ? `.${line}` : line));
  return stuffed.join(CRLF);
}

/**
 * The one escaping an e-mail's HTML body needs (step 2.7): the dynamic words — an event title, a
 * holder name, an organizer's rejection reason — are somebody else's text, and an e-mail client is
 * a browser. Escapes the five characters HTML assigns meaning to, and nothing else (the words are
 * UTF-8, not entities).
 */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
