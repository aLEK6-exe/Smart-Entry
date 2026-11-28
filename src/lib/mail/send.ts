import "server-only";

import {
  buildEmailMime,
  domainOfAddress,
  formatRfc5322Date,
  isEmailShape,
  isReservedTestAddress,
  type MailAttachment,
} from "@/lib/mail-message";
import { isUndeliverableAddress } from "@/lib/data-retention";
import { resolveMailTransport, type MailTransport } from "@/lib/mail-transport";
import { SmtpError, sendViaSmtp } from "./smtp";

// The one door a send leaves through (step 2.7, DLV-01/03/04): the transport is resolved HERE and
// nowhere else (RESEND_API_KEY, EMAIL_FROM, MAIL_DEV_SMTP_HOST/PORT, NODE_ENV — the rules live in
// mail-transport.ts, the env reading lives here, the site-origin.ts / site-url.ts split). A build
// with no transport answers `skipped`, never throws: the buyer's order, approval and tickets all
// stand, and the delivery log records the skip — e-mail is an extra door, not a load-bearing one.
//
// WHAT A SEND RETURNS, in the words the log and the queue speak (email-log.ts):
//   sent    the transport took it (Resend answers an id; the dev door has none — null, and the
//           queue's block shows the status, not the id)
//   failed  the transport refused — the error is a SHORT SANITIZED WORD (resend_429, smtp_rcpt_550,
//           bad_address), never a reply text and never the buyer's address: the log is append-only
//   skipped nothing was sent and nothing went wrong: this build cannot send (no_transport), the
//           buyer was deleted by the retention job (address_deleted), or the real door was asked
//           to mail a domain reserved for tests (test_address)
//
// Resend's API: POST /emails with {from, to, subject, text, html, attachments:[{filename, content,
// content_type, content_id}]}, the attachments' content as bare base64 and the HTML referring to
// them as `cid:…` — the same references our MIME's Content-ID headers carry, so one shape of
// message body serves both doors.

export type MailSendInput = {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: readonly MailAttachment[];
};

export type MailSendResult =
  | { status: "sent"; providerId: string | null }
  | { status: "failed"; error: string }
  | { status: "skipped"; error: string };

/** The outcome the actions show ("sent" / "failed" / "skipped"), one word, no detail. */
export type EmailOutcome = "sent" | "failed" | "skipped";

const RESEND_ENDPOINT = "https://api.resend.com/emails";

function transport(): MailTransport | null {
  const portText = process.env.MAIL_DEV_SMTP_PORT;
  return resolveMailTransport({
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM,
    devHost: process.env.MAIL_DEV_SMTP_HOST,
    devPort: portText === undefined ? undefined : Number(portText),
    dev: process.env.NODE_ENV === "development",
  });
}

async function sendViaResend(
  apiKey: string,
  from: string,
  input: MailSendInput,
): Promise<MailSendResult> {
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: input.to,
        subject: input.subject,
        text: input.text,
        html: input.html,
        attachments: input.attachments.map((attachment) => ({
          filename: attachment.filename,
          content: attachment.contentBase64,
          content_type: attachment.contentType,
          content_id: attachment.contentId,
        })),
      }),
    });
    if (!response.ok) {
      return { status: "failed", error: `resend_${response.status}` };
    }
    const data: unknown = await response.json().catch(() => null);
    const id =
      typeof data === "object" && data !== null && typeof (data as Record<string, unknown>).id === "string"
        ? ((data as Record<string, unknown>).id as string)
        : null;
    return { status: "sent", providerId: id === "" ? null : id };
  } catch {
    // Unreachable, refused, timeout: one word for all of them (the server log has the fetch).
    return { status: "failed", error: "resend_unreachable" };
  }
}

async function sendViaDevSmtp(
  host: string,
  port: number,
  from: string,
  input: MailSendInput,
): Promise<MailSendResult> {
  const messageId = `<${crypto.randomUUID()}@${domainOfAddress(from)}>`;
  let mime: string;
  try {
    mime = buildEmailMime({
      from,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: input.attachments,
      date: formatRfc5322Date(new Date()),
      messageId,
    });
  } catch {
    return { status: "failed", error: "mime_unbuildable" };
  }
  try {
    await sendViaSmtp({ host, port, from, to: input.to, mime });
    return { status: "sent", providerId: null };
  } catch (error) {
    if (error instanceof SmtpError) {
      return { status: "failed", error: error.message.slice(0, 100) };
    }
    return { status: "failed", error: "smtp_failed" };
  }
}

/** Sends one e-mail through whichever door this build has. Never throws. */
export async function sendMail(input: MailSendInput): Promise<MailSendResult> {
  const resolved = transport();
  if (resolved === null) return { status: "skipped", error: "no_transport" };
  // The last guard before any door: an address no door would accept fails the send here, with a
  // word that never names it.
  if (!isEmailShape(input.to)) return { status: "failed", error: "bad_address" };
  // The buyer of this order was deleted by the retention job (their address is a placeholder
  // under .invalid): there is nobody to write to, and a send would only bounce.
  if (isUndeliverableAddress(input.to)) return { status: "skipped", error: "address_deleted" };

  if (resolved.kind === "resend") {
    // The real door never mails a domain reserved for tests (buyer@example.test): nobody is
    // there, the message would bounce, and bounces count against the sending domain. This is
    // what keeps a developer's machine that holds a real key from mailing its test data.
    if (isReservedTestAddress(input.to)) return { status: "skipped", error: "test_address" };
    return sendViaResend(resolved.apiKey, resolved.from, input);
  }
  return sendViaDevSmtp(resolved.host, resolved.port, resolved.from, input);
}
