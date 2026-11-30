import "server-only";

import { getTranslations } from "next-intl/server";

import { APP_NAME } from "@/lib/constants";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { orderLinkToken } from "@/lib/order-link-server";
import { orderLinkPath } from "@/lib/order-link";
import { pageUrl } from "@/lib/page-url";
import { configuredOrigin } from "@/lib/site-url";
import { createSecretClient } from "@/lib/supabase/secret";
import { ticketQrPngBase64 } from "@/lib/ticket-qr";
import { signTicketToken } from "@/lib/ticket-token";
import { ticketSigner } from "@/lib/ticket-signer-server";
import { readOrderEmailFacts, readTicketEmailFacts } from "@/lib/ticket-view";
import { ticketPagePath } from "@/lib/ticket-link";
import type { EmailStatus, EmailType } from "@/lib/email-log";
import { composeSimpleEmail, composeTicketsEmail, type TicketsEmailTicket } from "./email-compose";
import { sendMail, type EmailOutcome } from "./send";

// The four sends of step 2.7 (DLV-01, DLV-03, ORD-10's e-mail half, ORD-14's e-mail half), and the
// one thing they all share: every send is LOGGED (log_email, Part 2) and NO send ever throws — the
// approval, the rejection and the buyer's proof upload all stand whatever the mail door does, and
// the outcome is a word the queue can show, not an exception the action must catch.
//
// THE LANGUAGE IS SPANISH, on purpose (a decision written down here so nobody hunts it): the buyer
// base is Paraguay (D6's "Spanish first", .impeccable.md's audience note), there is no locale on an
// order to read, and an organizer's dashboard language must never leak into a buyer's inbox. The
// EN words exist in messages (the parity test keeps them honest) so a later door — a stored buyer
// locale — switches languages without inventing any.
//
// THE LOG'S ERROR TEXT never names the buyer's address (append-only log; the migration's header
// pins the rule, the senders carry it): failures are short words like order_read_failed,
// no_signing_key, resend_429, smtp_rcpt_550.
//
// THE ADDRESSES A SEND IS WORTH: the buyer's address is read with the secret client from the order
// row the action already proved it owns (create_order judged the shape at placement), and the
// organizer list comes from list_organizer_emails (Part 2), never from a page.

/** The send's own outcome, in the log's words, plus what the log wants beside it. */
type Delivery = { status: EmailStatus; providerId: string | null; error: string | null };

async function logDelivery(orderId: string | null, eventId: string | null, type: EmailType, delivery: Delivery): Promise<void> {
  try {
    const supabase = createSecretClient();
    const { error } = await supabase.rpc("log_email", {
      p_event: eventId,
      p_order: orderId,
      p_type: type,
      p_status: delivery.status,
      p_provider_id: delivery.providerId,
      p_error: delivery.error,
    });
    if (error !== null) {
      console.warn("[mail] log_email refused", type, delivery.status, error.message);
    }
  } catch (error) {
    // The log is the trail, but a send that happened is not undone by a log that failed; the
    // server console is where the answer lives.
    console.warn("[mail] log_email failed", type, delivery.status, error);
  }
}

function outcome(delivery: Delivery): EmailOutcome {
  return delivery.status;
}

const skipped = (error: string): Delivery => ({ status: "skipped", providerId: null, error });
const failed = (error: string): Delivery => ({ status: "failed", providerId: null, error });

async function fromSendResult(result: Awaited<ReturnType<typeof sendMail>>): Promise<Delivery> {
  if (result.status === "sent") return { status: "sent", providerId: result.providerId, error: null };
  return { status: result.status, providerId: null, error: result.error };
}

// ---------------------------------------------------------------------------
// DLV-01/03: the QR e-mail, sent on approval and re-sent by an organizer.
// ---------------------------------------------------------------------------

/**
 * Sends (or re-sends) one order's tickets: one QR per issued ticket, inline, the holder's name and
 * "admits N" for a group pass, the ticket page of each ticket, and the order link. Everything is
 * read fresh through the secret client — the caller has already moved the money (the approval or
 * the resend button), so the send reads its own truth, and a row that will not vouch fails the
 * send whole (some QRs attached is worse than none).
 */
export async function sendTicketsEmail(orderId: string, trigger: "approval" | "resend"): Promise<EmailOutcome> {
  const supabase = createSecretClient();
  const [orderRead, ticketsRead] = await Promise.all([
    supabase
      .from("orders")
      .select(
        `id, event_id, reference, status, buyer_name, buyer_email,
         events ( title, starts_at, timezone, venue_name, address ),
         order_items ( ticket_types ( id, name, sort_order, created_at ) )`,
      )
      .eq("id", orderId)
      .maybeSingle(),
    supabase
      .from("tickets")
      .select("id, ticket_type_id, holder_name, entries, status")
      .eq("order_id", orderId),
  ]);
  if (orderRead.error !== null || orderRead.data === null) {
    await logDelivery(orderId, null, "tickets", failed("order_read_failed"));
    return "failed";
  }
  if (ticketsRead.error !== null) {
    await logDelivery(orderId, null, "tickets", failed("tickets_read_failed"));
    return "failed";
  }
  const facts = readTicketEmailFacts(orderRead.data, ticketsRead.data);
  if (facts === null) {
    await logDelivery(orderId, null, "tickets", failed("order_unreadable"));
    return "failed";
  }
  if (facts.status !== "approved") {
    await logDelivery(orderId, facts.eventId, "tickets", skipped("not_approved"));
    return "skipped";
  }
  const issued = facts.tickets.filter((ticket) => ticket.status === "issued");
  if (issued.length === 0) {
    await logDelivery(orderId, facts.eventId, "tickets", skipped("no_issued_tickets"));
    return "skipped";
  }
  const signer = ticketSigner();
  if (signer === null) {
    // Approval refuses to run without a key, so this is the resend's degrade: no re-minting, no
    // half-e-mail. The tickets still exist; the pages still verify with the public ring.
    await logDelivery(orderId, facts.eventId, "tickets", skipped("no_signing_key"));
    return "skipped";
  }
  const origin = configuredOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (origin === null) {
    await logDelivery(orderId, facts.eventId, "tickets", skipped("no_site_url"));
    return "skipped";
  }

  // Mint at render: the row plus the current key ring (FRD-01's design).
  let tokens: string[];
  try {
    tokens = issued.map((ticket) =>
      signTicketToken({ eventId: facts.eventId, ticketId: ticket.ticketId, entries: ticket.entries }, signer),
    );
  } catch {
    await logDelivery(orderId, facts.eventId, "tickets", failed("mint_failed"));
    return "failed";
  }
  let qrBase64s: string[];
  try {
    qrBase64s = await Promise.all(tokens.map((token) => ticketQrPngBase64(token)));
  } catch {
    await logDelivery(orderId, facts.eventId, "tickets", failed("qr_failed"));
    return "failed";
  }

  const t = await getTranslations({ locale: "es", namespace: "TicketEmail" });
  const when = formatSaleInstant(facts.eventStartsAt, facts.eventTimezone, "es-PY");
  const tickets: TicketsEmailTicket[] = await Promise.all(
    issued.map(async (ticket, index) => ({
      typeName: facts.typeNames.get(ticket.ticketTypeId) ?? t("typeMissing"),
      holderLine: t("ticketHolder", { name: ticket.holderName }),
      admitsLine: ticket.entries > 1 ? t("ticketAdmits", { count: ticket.entries }) : null,
      qrBase64: qrBase64s[index] ?? "",
      url: await pageUrl(ticketPagePath(tokens[index] ?? ""), "es", origin),
    })),
  );
  const orderToken = orderLinkToken(orderId);
  const orderUrl = orderToken === null ? null : await pageUrl(orderLinkPath(orderToken), "es", origin);

  const email = composeTicketsEmail({
    subject: t("subject", { title: facts.eventTitle }),
    appName: APP_NAME,
    eventTitle: facts.eventTitle,
    eventWhen: when,
    eventWhere: facts.eventVenue,
    greeting: t("greeting", { name: facts.buyerName }),
    intro: trigger === "approval" ? t("intro", { reference: facts.reference }) : t("resentIntro", { reference: facts.reference }),
    tickets,
    ticketAction: t("ticketButton"),
    orderLinkLine: t("orderLinkLine"),
    orderUrl,
    orderAction: t("seeTicketsButton"),
    footer: t("footer"),
  });

  const result = await sendMail({ to: facts.buyerEmail, ...email });
  const delivery = await fromSendResult(result);
  await logDelivery(orderId, facts.eventId, "tickets", delivery);
  return outcome(delivery);
}

// ---------------------------------------------------------------------------
// ORD-10's e-mail half: the rejection, reason verbatim, with the order link.
// ---------------------------------------------------------------------------

/** Sends the rejection the buyer's page already tells them about: the reason, verbatim, and the
 *  link back to the order (the re-upload is that page's own door). */
export async function sendRejectionEmail(orderId: string, reason: string): Promise<EmailOutcome> {
  const supabase = createSecretClient();
  const { data, error } = await supabase
    .from("orders")
    .select(`id, event_id, reference, buyer_name, buyer_email, events ( title, organizations ( slug ) )`)
    .eq("id", orderId)
    .maybeSingle();
  const facts = error !== null || data === null ? null : readOrderEmailFacts(data);
  if (facts === null) {
    await logDelivery(orderId, null, "rejection", failed("order_read_failed"));
    return "failed";
  }

  const t = await getTranslations({ locale: "es", namespace: "TicketEmail" });
  const orderToken = orderLinkToken(orderId);
  const origin = configuredOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  const orderUrl = orderToken === null || origin === null
    ? null
    : await pageUrl(orderLinkPath(orderToken), "es", origin);

  const email = composeSimpleEmail({
    subject: t("rejectionSubject", { reference: facts.reference }),
    appName: APP_NAME,
    eventTitle: facts.eventTitle,
    paragraphs: [t("rejectionIntro", { reference: facts.reference })],
    reason,
    links:
      orderUrl === null
        ? []
        : [{ label: t("rejectionLink"), url: orderUrl, action: t("orderButton") }],
    footer: null,
  });
  const result = await sendMail({ to: facts.buyerEmail, ...email });
  const delivery = await fromSendResult(result);
  await logDelivery(orderId, facts.eventId, "rejection", delivery);
  return outcome(delivery);
}

// ---------------------------------------------------------------------------
// ORD-14's e-mail half: a proof landed, the organizers are told.
// ---------------------------------------------------------------------------

/** Reads the addresses the proof notice goes to (Part 2's list, service-role door). */
async function organizerEmails(eventId: string): Promise<string[]> {
  const supabase = createSecretClient();
  const { data, error } = await supabase.rpc("list_organizer_emails", { p_event: eventId });
  if (error !== null || !Array.isArray(data)) return [];
  const addresses: string[] = [];
  for (const entry of data) {
    if (typeof entry === "object" && entry !== null) {
      // PostgREST returns rows as {email: "..."} for a table-returning function.
      const value = (entry as Record<string, unknown>).email;
      if (typeof value === "string" && value !== "" && value.length <= 320) addresses.push(value);
    } else if (typeof entry === "string" && entry !== "" && entry.length <= 320) {
      addresses.push(entry);
    }
  }
  return addresses;
}

/**
 * Tells the event's owners and managers that a proof landed (ORD-14's e-mail half — the dashboard
 * count was 2.5's). One e-mail per recipient, one log row per order: the log answers "was the team
 * told", not "who exactly opened what", and a partial send is recorded as `sent` with the count in
 * the error text (sent_2_of_3 — a number, never an address).
 */
export async function sendProofNoticeEmail(orderId: string): Promise<EmailOutcome> {
  const supabase = createSecretClient();
  const { data, error } = await supabase
    .from("orders")
    .select(`id, event_id, reference, buyer_name, buyer_email, events ( title, organizations ( slug ) )`)
    .eq("id", orderId)
    .maybeSingle();
  const facts = error !== null || data === null ? null : readOrderEmailFacts(data);
  if (facts === null) {
    await logDelivery(orderId, null, "proof_notice", failed("order_read_failed"));
    return "failed";
  }
  const recipients = await organizerEmails(facts.eventId);
  if (recipients.length === 0) {
    await logDelivery(orderId, facts.eventId, "proof_notice", skipped("no_recipients"));
    return "skipped";
  }

  const t = await getTranslations({ locale: "es", namespace: "TicketEmail" });
  const queueUrl = await pageUrl(`/dashboard/${facts.orgSlug}/events/${facts.eventId}/orders`, "es");
  const email = composeSimpleEmail({
    subject: t("proofSubject", { reference: facts.reference }),
    appName: APP_NAME,
    eventTitle: facts.eventTitle,
    paragraphs: [t("proofIntro", { name: facts.buyerName, reference: facts.reference, title: facts.eventTitle })],
    reason: null,
    links: [{ label: t("proofAction"), url: queueUrl, action: t("proofButton") }],
    footer: null,
  });

  let sentCount = 0;
  await Promise.all(
    recipients.map(async (recipient) => {
      const result = await sendMail({ to: recipient, ...email });
      if (result.status === "sent") sentCount += 1;
    }),
  );
  const delivery: Delivery =
    sentCount === 0
      ? failed("all_recipients_failed")
      : {
          status: "sent",
          providerId: null,
          error: sentCount < recipients.length ? `sent_${sentCount}_of_${recipients.length}` : null,
        };
  await logDelivery(orderId, facts.eventId, "proof_notice", delivery);
  return outcome(delivery);
}

// ---------------------------------------------------------------------------
// RPT-09's e-mail half (3.6 decision 6): an over-admission alert opened, the organizers are
// told. ORD-14's own mechanism: the same recipients door, the same one-mail-per-recipient, the
// same fire-logged discipline — the sync ROUTE fires this after a successful call, and it NEVER
// throws and NEVER blocks the phone's sync (the caller holds the fire-and-forget; this function
// itself catches every failure into the delivery log).
// ---------------------------------------------------------------------------

/** One alert the sync door reports as newly opened: the door's own three facts. The holder and
 *  the order reference are enrichments this sender reads itself, never the caller's word. */
export type AlertEmailFact = { ticket: string; entries: number; entriesAdmitted: number };

/** Reads the tickets the alerts name, for the holder and the order reference the mail shows. A
 *  read that fails sends the mail anyway — the allowance, the total and the excess (the door's
 *  own facts) are the sentence, and a name that will not resolve becomes the ticket's first
 *  eight characters, a fact nobody needs a query for. */
async function readAlertTicketFacts(
  supabase: ReturnType<typeof createSecretClient>,
  ticketIds: readonly string[],
): Promise<Map<string, { holder: string | null; orderRef: string | null }>> {
  const map = new Map<string, { holder: string | null; orderRef: string | null }>();
  const { data, error } = await supabase
    .from("tickets")
    .select("id, holder_name, orders ( reference )")
    .in("id", ticketIds);
  if (error !== null || !Array.isArray(data)) return map;
  for (const row of data) {
    if (typeof row !== "object" || row === null) continue;
    const id = (row as Record<string, unknown>).id;
    if (typeof id !== "string") continue;
    const holderName = (row as Record<string, unknown>).holder_name;
    const order = (row as Record<string, unknown>).orders;
    const reference =
      typeof order === "object" && order !== null
        ? (order as Record<string, unknown>).reference
        : null;
    map.set(id, {
      holder: typeof holderName === "string" && holderName !== "" ? holderName : null,
      orderRef: typeof reference === "string" && reference !== "" ? reference : null,
    });
  }
  return map;
}

/**
 * Tells the event's owners and managers that over-admission alerts opened (one mail per
 * recipient, the proof notice's own shape). One log row per EVENT with type alert_notice and
 * no order (email_log's p_order has been nullable for exactly this send since the door was
 * written); the partial-send word is a count, never an address. The caller is the sync route,
 * which fires this detached — so this function never throws, whatever the mail door does.
 */
export async function sendAlertEmail(eventId: string, alerts: readonly AlertEmailFact[]): Promise<void> {
  if (alerts.length === 0) return;
  try {
    const supabase = createSecretClient();
    const { data: eventRow, error: eventError } = await supabase
      .from("events")
      .select("id, title, organizations ( slug )")
      .eq("id", eventId)
      .maybeSingle();
    if (eventError !== null || eventRow === null || typeof eventRow !== "object") {
      await logDelivery(null, eventId, "alert_notice", failed("event_read_failed"));
      return;
    }
    const record = eventRow as Record<string, unknown>;
    const title = typeof record.title === "string" && record.title !== "" ? record.title : "";
    const org = record.organizations;
    const orgSlug =
      typeof org === "object" && org !== null && typeof (org as Record<string, unknown>).slug === "string"
        ? ((org as Record<string, unknown>).slug as string)
        : null;

    const ticketFacts = await readAlertTicketFacts(supabase, alerts.map((alert) => alert.ticket));
    const recipients = await organizerEmails(eventId);
    if (recipients.length === 0) {
      await logDelivery(null, eventId, "alert_notice", skipped("no_recipients"));
      return;
    }

    const t = await getTranslations({ locale: "es", namespace: "TicketEmail" });
    const paragraphs: string[] = [t("alertIntro", { title })];
    for (const alert of alerts) {
      const facts = ticketFacts.get(alert.ticket);
      // The name that will not resolve becomes the ticket's first eight characters — the mail's
      // job is to tell the team NOW; the polish of a name is the report page's, where the join
      // has its own door.
      const holder = facts?.holder ?? alert.ticket.slice(0, 8);
      paragraphs.push(
        t("alertLine", {
          holder,
          reference: facts?.orderRef ?? "—",
          admitted: alert.entriesAdmitted,
          allowance: alert.entries,
          excess: alert.entriesAdmitted - alert.entries,
        }),
      );
    }
    const reportUrl =
      orgSlug === null ? null : await pageUrl(`/dashboard/${orgSlug}/events/${eventId}/report`, "es");
    const email = composeSimpleEmail({
      subject: t("alertSubject", { title }),
      appName: APP_NAME,
      eventTitle: title === "" ? null : title,
      paragraphs,
      reason: null,
      links: reportUrl === null ? [] : [{ label: t("alertAction"), url: reportUrl, action: t("alertButton") }],
      footer: null,
    });

    let sentCount = 0;
    await Promise.all(
      recipients.map(async (recipient) => {
        const result = await sendMail({ to: recipient, ...email });
        if (result.status === "sent") sentCount += 1;
      }),
    );
    const delivery: Delivery =
      sentCount === 0
        ? failed("all_recipients_failed")
        : {
            status: "sent",
            providerId: null,
            error: sentCount < recipients.length ? `sent_${sentCount}_of_${recipients.length}` : null,
          };
    await logDelivery(null, eventId, "alert_notice", delivery);
  } catch (error) {
    // The fire-and-forget caller has no answer to give; the console is the trail's trail.
    console.warn("[mail] alert send failed", eventId, error);
  }
}

// ---------------------------------------------------------------------------
// DLV-03's buyer half: the self-service "resend my tickets" — an e-mail of order links.
// ---------------------------------------------------------------------------

export type OrderLinkFact = {
  orderId: string;
  reference: string;
  eventTitle: string;
};

/**
 * Sends ONE e-mail listing the buyer's order links (the link is the login, D7 — the ticket pages
 * live behind it, so this is "resend my tickets" without attaching a dozen QRs to a guess). One
 * log row per order (type order_links): the cooldown (Part 5's action) and the organizer's log
 * both read those rows.
 */
export async function sendOrderLinksEmail(buyerEmail: string, orders: readonly OrderLinkFact[]): Promise<EmailOutcome> {
  if (orders.length === 0) return "skipped";
  // Recovery can be requested anonymously. Only configuration can set the origin of
  // emailed bearer links, regardless of the request's Host and forwarding headers.
  const origin = configuredOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (origin === null) {
    for (const order of orders) await logDelivery(order.orderId, null, "order_links", skipped("no_site_url"));
    return "skipped";
  }

  const t = await getTranslations({ locale: "es", namespace: "TicketEmail" });
  const links: { label: string; url: string; action: string }[] = [];
  const logged: { orderId: string }[] = [];
  for (const order of orders) {
    const token = orderLinkToken(order.orderId);
    if (token === null) continue;
    logged.push({ orderId: order.orderId });
    links.push({
      label: t("linksLine", { reference: order.reference, title: order.eventTitle }),
      url: await pageUrl(orderLinkPath(token), "es", origin),
      action: t("linksButton"),
    });
  }
  if (links.length === 0) return "skipped";

  const email = composeSimpleEmail({
    subject: t("linksSubject", { app: APP_NAME }),
    appName: APP_NAME,
    eventTitle: null,
    paragraphs: [t("linksIntro", { app: APP_NAME })],
    reason: null,
    links,
    footer: t("linksFooter"),
  });
  const result = await sendMail({ to: buyerEmail, ...email });
  const delivery = await fromSendResult(result);
  for (const order of logged) {
    await logDelivery(order.orderId, null, "order_links", delivery);
  }
  return outcome(delivery);
}
