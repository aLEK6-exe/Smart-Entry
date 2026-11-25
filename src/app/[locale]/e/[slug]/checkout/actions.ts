"use server";

import { headers } from "next/headers";
import {
  attributeOrderError,
  buyerIpFromForwardedFor,
  checkoutErrorField,
  cleanBuyerForm,
  mapOrderError,
  orderItemsParam,
  preCheckLines,
  readBankRow,
  readCheckoutBankDetails,
  readCheckoutLines,
  readOrderResult,
  type BuyerField,
  type OrderError,
} from "@/lib/checkout";
import { eventSaleState } from "@/lib/public-event";
import { orderLinkPath, signOrderToken, verifyOrderToken } from "@/lib/order-link";
import { orderLinkKeys, orderLinkSigner } from "@/lib/order-link-server";
import { pageUrl } from "@/lib/page-url";
import { readRrppCode } from "@/lib/rrpp";
import { createSecretClient } from "@/lib/supabase/secret";
import { captchaEnforced, verifyCaptcha } from "@/lib/turnstile-server";
import {
  cleanTicketStructure,
  mapStructureError,
  type LineStructureInput,
} from "@/lib/ticket-structure";
import { loadPublicEvent } from "../load-event";
import type { CheckoutState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failed(error: OrderError, field: BuyerField | null, lineTypeId: string | null): CheckoutState {
  return { status: "error", error, field, lineTypeId };
}

// placeOrder() is checkout's write side (step 2.2, ORD-01/02): the FIRST caller of create_order
// (2.1), through the secret-key client, which is the only door the function left open. The buyer
// is anonymous — there is no auth.uid() to check, the checks inside the function are the whole of
// its authority, and ours exist only so the form fails fast with a message under the right field.
//
// THE ORDER OF THE WORK mirrors create_order's own order of checks (the same philosophy as
// createEvent: fail fast, never send what cannot be saved, and let the database be the referee):
//   1. The slug, sent by the form, decides which event this is. The event ID is never taken from
//      the form: the fresh read below resolves it, so a crafted hidden field cannot point an
//      order at another event. A checkout opened on one link-only type sends its id too, and the
//      read then answers that type alone (everything else reads ticket_type_not_available).
//   2. The event, fresh, through the same anonymous door the page used (get_public_event). The
//      page's data may be minutes old by the time the buyer submits; the sale may have closed and
//      the stock may have moved. A wrong slug answers event_not_on_sale, like the database's own
//      "one message for all of it" rule; a call that failed answers generic, because a hiccup is
//      not a closed sale.
//   3. The buyer fields, first among the values (a bad request never takes a lock).
//   4. The lines, read out of the form's qty-{typeId} selects and merged per type.
//   4b. The structure of every line (2.6 Part 4, ORD-19/20): the mode radio and the name fields,
//      cleaned by Part 3's friendly copy against the FRESH settings (the page's may be minutes
//      old, and EVT-10 is read at submit time here too), in the order the form rendered the
//      lines — Part 3's own rule for the structure copy.
//   5. The friendly pre-checks, in create_order's own order, against that fresh read.
//   5b. Turnstile (2.9 Part 5, ORD-13), only when TURNSTILE_SECRET_KEY is set — the env is the
//       switch: the widget's token, read from the form's hidden field, is verified server-side
//       against Cloudflare's siteverify BEFORE create_order, and a missing token (a blocked
//       script never mints one), a failed one, a siteverify that answers anything but success,
//       a network error and a timeout all refuse with captcha_failed: FAIL-CLOSED, never waved
//       through. No key: no verification at all (the demo path — no widget, no check).
//   6. create_order itself, under its locks: the price is copied there, the stock is reserved
//      (pending_payment counts as committed), and the reference is generated. When it refuses
//      anyway (something changed between the pre-check and the locks), attributeOrderError puts
//      the message under the line that broke the rule.
//   7. The bank details (ORD-03), read through the same secret client: the event's override when
//      it is set, the organization's otherwise (EVT-06, 1.10). This read can fail or answer
//      "not set" without failing the order: it exists, and the confirmation then says the
//      organizer will send the instructions.
//   8. The order link (2.4, AUTH-05): the placed order's own id, signed with the ticket key pair
//      under the order-link context (see order-link.ts), into the absolute address of the
//      order-status page. The buyer has no account (D7); this link IS the account.
//
// ORD-13 (2.9 Part 5) rides along here now: the buyer's address — the request's
// x-forwarded-for, leftmost entry, read ONCE at the top — goes to create_order as p_buyer_ip
// (null when absent, the door's "not given", which is how the local stack keeps working), and
// Turnstile is verified before the call whenever TURNSTILE_SECRET_KEY is set. The open-order
// limits themselves live inside the door (Part 3); the three friendly words are checkout.ts's
// map's.
export async function placeOrder(_previous: CheckoutState, formData: FormData): Promise<CheckoutState> {
  // 0. The buyer's address (ORD-13, 2.9 Part 5), read once, before anything else: the leftmost
  //    x-forwarded-for entry is the client the first proxy saw, and it is the address both the
  //    open-order limits count and Turnstile's siteverify scores. Absent or empty means null —
  //    never an empty string — and the door then counts no IP.
  const buyerIp = buyerIpFromForwardedFor((await headers()).get("x-forwarded-for"));

  // 1. The event, any directly linked type, and the buyer's referral.
  const slugValue = formData.get("slug");
  const slug = typeof slugValue === "string" ? slugValue.trim() : "";
  if (slug === "") return failed("generic", null, null);

  const typeValue = formData.get("ticketType");
  const ticketTypeId =
    typeof typeValue === "string" && UUID.test(typeValue.trim()) ? typeValue.trim().toLowerCase() : null;
  const rrppCode = readRrppCode(formData.get("rrppCode"));

  // 2. The event, fresh.
  const result = await loadPublicEvent(slug, ticketTypeId, rrppCode);
  if (result.status === "error") return failed("generic", null, null);
  if (result.status === "not_found") return failed("event_not_on_sale", null, null);
  const { event, ticketTypes } = result.page;
  const now = result.now;
  if (eventSaleState(event.status, event.endsAt, now) !== "on_sale") {
    return failed("event_not_on_sale", null, null);
  }

  // 3. The buyer fields.
  const buyer = cleanBuyerForm({
    name: formData.get("buyerName"),
    email: formData.get("buyerEmail"),
    phone: formData.get("buyerPhone"),
    idNumber: formData.get("buyerIdNumber"),
  });
  if (!buyer.ok) return failed(buyer.error, buyer.field, null);

  // 4. The lines.
  const lines = readCheckoutLines(formData.entries());
  if (!lines.ok) return failed(lines.error, null, null);

  // 4b. The structure of every line (2.6 Part 4, ORD-19/20): the mode radio (`mode-{typeId}`) and
  //     the name fields (`name-{typeId}-{index}`), raw from the form, cleaned by Part 3's copy
  //     against the settings of the FRESH read above. The first rule broken lands under the line
  //     that broke it; the database re-checks every rule under its locks whatever this copy says.
  //     The name fields are read by index up to the line's quantity — the only ones the form
  //     renders (a group line carries one) — and a field the form never rendered reads as absent,
  //     which is exactly what the copy's blank rule wants.
  const structures = new Map<string, LineStructureInput>();
  for (const line of lines.lines) {
    const names: unknown[] = [];
    for (let index = 0; index < line.quantity; index += 1) {
      names.push(formData.get(`name-${line.ticketTypeId}-${index}`));
    }
    const structure = cleanTicketStructure(
      {
        quantity: line.quantity,
        mode: formData.get(`mode-${line.ticketTypeId}`),
        names,
      },
      {
        allowSeparate: event.allowSeparate,
        allowGroup: event.allowGroup,
        recipientNames: event.recipientNames,
      },
    );
    if (!structure.ok) return failed(structure.error, null, line.ticketTypeId);
    structures.set(line.ticketTypeId, structure.line);
  }

  // 5. The friendly pre-checks, in create_order's order.
  const pre = preCheckLines(lines.lines, {
    types: ticketTypes.types,
    now,
    maxEntriesPerOrder: event.maxEntriesPerOrder,
  });
  if (!pre.ok) return failed(pre.error, checkoutErrorField(pre.error), pre.lineTypeId);

  // 5b. Turnstile (ORD-13, 2.9 Part 5), before the door: the env is the switch (the secret key,
  //     read inside captchaEnforced), and with it set the check FAILS CLOSED — a missing token,
  //     a failed one and a siteverify that cannot be reached all answer captcha_failed. The
  //     remoteip the verifier sends is the same leftmost address the order will count.
  if (captchaEnforced()) {
    const tokenValue = formData.get("turnstileToken");
    const token = typeof tokenValue === "string" ? tokenValue.trim() : "";
    if (!(await verifyCaptcha(token, buyerIp))) return failed("captcha_failed", null, null);
  }

  // Proof upload requires a verifiable buyer credential. Refuse before reserving stock
  // if the signer is unavailable or does not match the public key ring.
  const signer = orderLinkSigner();
  if (signer === null) return failed("generic", null, null);
  try {
    const probe = signOrderToken(event.id, signer);
    const verified = verifyOrderToken(probe, { keys: orderLinkKeys() });
    if (!verified.ok || verified.orderId !== event.id.toLowerCase()) return failed("generic", null, null);
  } catch {
    return failed("generic", null, null);
  }

  // 6. create_order, through the only door that is open.
  const supabase = createSecretClient();
  const { data, error } = await supabase.rpc("create_order", {
    p_event: event.id,
    p_buyer_name: buyer.values.name,
    p_buyer_email: buyer.values.email,
    p_buyer_phone: buyer.values.phone,
    p_buyer_id_number: buyer.values.idNumber,
    p_items: orderItemsParam(lines.lines, structures),
    // The seventh parameter (2.9 Part 3): null means "not given", and the door counts no IP.
    p_buyer_ip: buyerIp,
    p_rrpp_code: rrppCode,
  });
  if (error !== null) {
    // The structure words are ticket-structure.ts's; every other answer keeps its old map.
    const mapped = mapStructureError(error) ?? mapOrderError(error);
    const lineTypeId = attributeOrderError(mapped, lines.lines, { types: ticketTypes.types, now });
    return failed(mapped, checkoutErrorField(mapped), lineTypeId);
  }
  const order = readOrderResult(data);
  if (order === null) {
    // The order exists but the answer cannot be trusted enough to show it. Honest, and rare:
    // create_order returns what it just wrote.
    return failed("generic", null, null);
  }

  // 7. The bank details for the confirmation. A failed read never fails the placed order.
  const { data: bankRow } = await supabase
    .from("events")
    .select("bank_details_override, organizations(bank_details)")
    .eq("id", event.id)
    .maybeSingle();
  const { override, orgBank } = readBankRow(bankRow);
  const bank = readCheckoutBankDetails(override, orgBank);

  // 8. The order link (2.4, AUTH-05): the buyer's door back in, signed with the ticket key pair
  //    under its own context. It is built in the language the buyer is reading — the form's own
  //    locale, never a cookie, using the signer verified before reserving stock.
  const localeValue = formData.get("locale");
  const locale = typeof localeValue === "string" && localeValue.trim() !== "" ? localeValue.trim() : "es";
  const token = signOrderToken(order.id, signer);
  const statusUrl = await pageUrl(orderLinkPath(token), locale);

  // DELIBERATELY NO revalidatePath here. The public pages are dynamic (they read cookies for the
  // anonymous client, so the stock they show is always fresh on the next request), and a revalidate
  // would make the router refresh THIS route too: the fresh checkout render drops the type whose
  // last entries this order just took (it is sold out now), the form component unmounts with the
  // placed state inside it, and the buyer never sees the reference they must pay with — while the
  // order exists and holds its stock (found by hand: the confirmation vanished exactly when the
  // purchase left fewer entries than the type's own minimum). The confirmation belongs to the
  // buyer's own submit and must survive whatever the sale looks like afterwards.
  return { status: "placed", order: { ...order, bank, statusUrl, orderToken: token } };
}
