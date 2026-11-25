"use server";

import { ORDER_LINKS_COOLDOWN_MS } from "@/lib/email-log";
import { isEmailShape } from "@/lib/mail-message";
import { sendOrderLinksEmail, type OrderLinkFact } from "@/lib/mail/tickets-email";
import { createSecretClient } from "@/lib/supabase/secret";
import type { ResendState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// DLV-03's buyer half, the write side: the public "resend my tickets" door. The buyer types an
// e-mail address; the server answers with ONE SENTENCE FOR EVERY OUTCOME — an address with no
// orders, an address whose orders are all in the cooldown window and an address whose links are on
// their way all read the same "if this address has orders, an e-mail is on its way" — so the form
// can never be used to learn whether an address ever bought anything (the enumeration guard the
// order page's 404 taught, applied to a form).
//
// WHAT THE DOOR DOES: the newest ≤10 orders of the address (any status — the link leads to the
// order's own page, which tells the buyer where it stands, and a buyer whose orders were all
// rejected still deserves the links to see that), each one held back only by the COOLDOWN: an
// order_links 'sent' row in the log inside the ten-minute window takes that order out of this
// request, so an attacker who types a victim's address cannot make the victim's inbox a drum. A
// 'failed' or 'skipped' row does NOT hold the door (no e-mail reached the inbox, so there is no
// drum to beat — the buyer may retry immediately). The send itself is sendOrderLinksEmail's: one
// e-mail, one log row per order, never throws. Address comparisons are case-insensitive the way
// create_order stored them: lowercased here, matched exactly there.

async function orderLinksFor(email: string): Promise<readonly OrderLinkFact[]> {
  const supabase = createSecretClient();
  const { data: orders } = await supabase
    .from("orders")
    .select(`id, reference, events ( title )`)
    .eq("buyer_email", email)
    .order("created_at", { ascending: false })
    .limit(10);
  if (orders === null || !Array.isArray(orders)) return [];

  const facts: OrderLinkFact[] = [];
  const ids: string[] = [];
  for (const row of orders) {
    if (typeof row !== "object" || row === null) continue;
    const { id, reference, events: eventValue } = row as Record<string, unknown>;
    // A row that does not vouch is a row without a link — skipped quietly, because the form's one
    // sentence never named how many orders it found in the first place.
    if (typeof id !== "string" || !UUID.test(id)) continue;
    if (typeof reference !== "string" || reference === "" || reference.length > 8) continue;
    let event = eventValue;
    if (Array.isArray(event)) event = event[0];
    if (typeof event !== "object" || event === null) continue;
    const title = (event as Record<string, unknown>).title;
    if (typeof title !== "string" || title.trim() === "" || title.length > 140) continue;
    facts.push({ orderId: id, reference, eventTitle: title });
    ids.push(id);
  }
  if (ids.length === 0) return [];

  // The cooldown, read from the append-only log: which of these orders got an order_links e-mail
  // (status 'sent') inside the window?
  const cutoff = new Date(Date.now() - ORDER_LINKS_COOLDOWN_MS).toISOString();
  const { data: logRows, error: logError } = await supabase
    .from("email_log")
    .select("order_id")
    .eq("type", "order_links")
    .eq("status", "sent")
    .gte("created_at", cutoff)
    .in("order_id", ids);
  // A failed cooldown read cannot establish permission to send again.
  if (logError || !Array.isArray(logRows)) return [];
  const cooled = new Set<string>();
  if (Array.isArray(logRows)) {
    for (const row of logRows) {
      if (typeof row === "object" && row !== null) {
        const orderId = (row as Record<string, unknown>).order_id;
        if (typeof orderId === "string") cooled.add(orderId);
      }
    }
  }
  return facts.filter((fact) => !cooled.has(fact.orderId));
}

export async function requestOrderLinks(_previous: ResendState, formData: FormData): Promise<ResendState> {
  const emailValue = formData.get("email");
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  // The buyer's own typo is the one answer the form may give away: an address that cannot be sent
  // to is not an address that never ordered.
  if (email === "" || !isEmailShape(email) || email.length > 320) {
    return { status: "error", error: "email_invalid" };
  }

  const facts = await orderLinksFor(email);
  // The one send, whatever the facts are: zero orders is a send of nothing (sendOrderLinksEmail
  // answers 'skipped' without logging), and the sentence below is the same either way.
  await sendOrderLinksEmail(email, facts);
  return { status: "sent" };
}
