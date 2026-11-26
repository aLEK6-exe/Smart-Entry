"use server";

import { headers } from "next/headers";

import { buyerIpFromForwardedFor } from "@/lib/checkout";
import { isEmailShape } from "@/lib/mail-message";
import { sendOrderLinksEmail, type OrderLinkFact } from "@/lib/mail/tickets-email";
import { createSecretClient } from "@/lib/supabase/secret";
import type { ResendState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// DLV-03's buyer half, the write side: the public "resend my tickets" door. The buyer types an
// e-mail address; the server answers with ONE SENTENCE FOR EVERY OUTCOME — an address with no
// orders, an address whose orders are all in the cooldown window, an address the attempt limit
// refused, and an address whose links are on their way all read the same "if this address has
// orders, an e-mail is on its way" — so the form can never be used to learn whether an address
// ever bought anything.
//
// THE ATTEMPT comes first, before the order lookup. allow_order_link_attempt counts the
// caller's address (the leftmost x-forwarded-for entry, the same reading checkout uses) and
// refuses the sixth try inside ten minutes. No address, which is the local stack, is not
// counted. A failed call cannot establish permission to continue.
//
// THE CLAIM comes after the lookup and before the send. claim_order_link_sends locks each
// order and writes a claim row. A second request finds that row and is given nothing to send,
// even when the first request has not written its 'sent' log row yet. A later 'failed' or
// 'skipped' log row releases the claim, so a buyer whose mail did not go out can ask again.
// A 'sent' row keeps the ten-minute window on its own.

async function allowAttempt(ip: string | null): Promise<boolean | null> {
  const supabase = createSecretClient();
  const { data, error } = await supabase.rpc("allow_order_link_attempt", { p_buyer_ip: ip });
  if (error || typeof data !== "boolean") return null;
  return data;
}

async function orderLinksFor(email: string): Promise<readonly OrderLinkFact[] | null> {
  const supabase = createSecretClient();
  const { data: orders, error: orderError } = await supabase
    .from("orders")
    .select(`id, reference, events ( title )`)
    .eq("buyer_email", email)
    .order("created_at", { ascending: false })
    .limit(10);
  if (orderError || !Array.isArray(orders)) return null;

  const facts: OrderLinkFact[] = [];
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
  }
  if (facts.length === 0) return [];

  const { data, error } = await supabase.rpc("claim_order_link_sends", {
    p_orders: facts.map((fact) => fact.orderId),
  });
  // A failed claim cannot establish permission to send.
  if (error || !Array.isArray(data)) return null;
  const claimed = new Set<string>();
  for (const id of data) {
    if (typeof id !== "string" || !UUID.test(id)) return null;
    claimed.add(id);
  }
  return facts.filter((fact) => claimed.has(fact.orderId));
}

export async function requestOrderLinks(_previous: ResendState, formData: FormData): Promise<ResendState> {
  const emailValue = formData.get("email");
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  // The buyer's own typo is the one answer the form may give away: an address that cannot be sent
  // to is not an address that never ordered.
  if (email === "" || !isEmailShape(email) || email.length > 320) {
    return { status: "error", error: "email_invalid" };
  }

  const allowed = await allowAttempt(buyerIpFromForwardedFor((await headers()).get("x-forwarded-for")));
  if (allowed !== true) return { status: "sent" };

  const facts = await orderLinksFor(email);
  // The response is the same whether or not there are eligible orders to send.
  if (facts !== null && facts.length > 0) await sendOrderLinksEmail(email, facts);
  return { status: "sent" };
}
