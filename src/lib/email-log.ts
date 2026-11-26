// The delivery log as the app reads it (step 2.7, DLV-04): schema v0 already has public.email_log
// (written by the server, read by owner/manager/admin), and this step gives it its words — the
// types this product sends, the statuses a send can end in, and the sceptical reader the queue's
// e-mail block renders from. Pure: no I/O.
//
// THE TYPES (one word per door, so the log never disagrees with the page that reads it):
//   tickets        DLV-01/03: the QR e-mail, sent on approval and re-sent by an organizer.
//   order_links    DLV-03: the buyer's self-service "resend my tickets" — an e-mail of order
//                  links (the link is the login, D7, and the ticket page lives behind it).
//   rejection      ORD-10's e-mail half: the reason, verbatim, with the order link.
//   proof_notice   ORD-14's e-mail half: a proof landed, addressed to the organizers.
//   alert_notice   RPT-09's e-mail half (3.6): an over-admission alert opened, addressed to the
//                  organizers — the same mechanism as the proof notice, fired by the sync route.
// 'bounced' and 'complained' are NOT here yet: they arrive with the provider's webhook (DLV-04's
// bounce handling, a later door) and land in the same status column — the shape has room.
//
// THE STATUSES: 'sent' (the transport took it), 'failed' (the transport refused — the log's error
// column says why, never the buyer's address: the log is append-only), 'skipped' (this build has
// no transport, or a cooldown refused the send). No 'pending': a send is synchronous; when the
// webhook arrives it can only revise what 'sent' meant.
//
// THE COOLDOWN (DLV-03's abuse guard): a buyer may ask for their order links again, but not
// endlessly — one 'order_links' e-mail per order per window. The window is claimed in the
// database (claim_order_link_sends) before the message is sent, so two requests cannot both
// pass a read of this log. ORDER_LINKS_COOLDOWN_MS is that same ten minutes; the migration
// is the authority, and this constant is what the tests pin it to.

export const EMAIL_TYPES = ["tickets", "order_links", "rejection", "proof_notice", "alert_notice"] as const;
export type EmailType = (typeof EMAIL_TYPES)[number];

export const EMAIL_STATUSES = ["sent", "failed", "skipped"] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

/** Reads the enum back from an untrusted row; false for anything the page must not trust. */
export function isEmailType(value: unknown): value is EmailType {
  return typeof value === "string" && (EMAIL_TYPES as readonly string[]).includes(value);
}

/** Reads the enum back from an untrusted row; false for anything the page must not trust. */
export function isEmailStatus(value: unknown): value is EmailStatus {
  return typeof value === "string" && (EMAIL_STATUSES as readonly string[]).includes(value);
}

/** How long one order refuses a second 'order_links' e-mail (10 minutes). */
export const ORDER_LINKS_COOLDOWN_MS = 10 * 60 * 1000;

/** One row of the log as the queue's e-mail block shows it. */
export type EmailLogEntry = {
  id: string;
  type: EmailType;
  status: EmailStatus;
  /** The provider's id when it gave one (Resend's); null for the dev door and skips. */
  providerId: string | null;
  /** Why a send failed or was skipped; never an address (the log is append-only). */
  error: string | null;
  /** ISO text; the block's clock word is the page's business. */
  createdAt: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Reads the log rows of ONE order, all-or-nothing the queue's own way: every row needs a uuid id,
 * a type and a status the enums know, a provider id that is null or 1..200 characters, an error
 * that is null or 1..500, and a non-empty createdAt, or the whole answer is null — an organizer
 * shown two of three sends would trust a log that lies. The rows keep the order the query asked
 * for (newest first); this reader only vouches for them.
 */
export function readEmailLogRows(rows: unknown): readonly EmailLogEntry[] | null {
  if (!Array.isArray(rows)) return null;
  const entries: EmailLogEntry[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const { id, type, status, provider_id, error, created_at } = row as Record<string, unknown>;
    if (typeof id !== "string" || !UUID.test(id)) return null;
    if (!isEmailType(type)) return null;
    if (!isEmailStatus(status)) return null;
    if (provider_id !== null && (typeof provider_id !== "string" || provider_id === "" || provider_id.length > 200)) {
      return null;
    }
    if (error !== null && (typeof error !== "string" || error === "" || error.length > 500)) return null;
    if (typeof created_at !== "string" || created_at === "") return null;
    entries.push({ id, type, status, providerId: provider_id, error, createdAt: created_at });
  }
  return entries;
}
