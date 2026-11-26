"use server";

import {
  attributeOrderError,
  checkoutErrorField,
  cleanBuyerForm,
  orderItemsParam,
  preCheckLines,
  readCheckoutLines,
  type BuyerField,
} from "@/lib/checkout";
import { mapCompError, readCompOrderResult, readCompSource, type CompError } from "@/lib/comp-order";
import { eventSaleState } from "@/lib/public-event";
import { loadPublicEvent } from "@/app/[locale]/e/[slug]/load-event";
import { can, type OrgRole } from "@/lib/permissions";
import { sendTicketsEmail } from "@/lib/mail/tickets-email";
import { createClient } from "@/lib/supabase/server";
import { cleanTicketStructure, type LineStructureInput } from "@/lib/ticket-structure";
import { ticketSigner } from "@/lib/ticket-signer-server";
import { revalidateOrganizerPages } from "../revalidate";
import type { CompState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failed(error: CompError, field: BuyerField | null, lineTypeId: string | null): CompState {
  return { status: "error", error, field, lineTypeId };
}

// createCompCashOrder() is the comp/cash form's write side (step 2.9, Part 4, ORD-11): the
// organizer's press behind the door Part 1 built. The call goes through the SIGNED-IN client —
// the door is granted to authenticated, and its own owner/manager check (plus every buying
// rule, through the create_order core it composes) is the referee; our checks exist so the form
// fails fast with a message under the right field, never to widen anything.
//
// THE ORDER OF THE WORK mirrors the door's own (placeOrder's philosophy, replayed for the
// organizer):
//   1. The two ids, stopped here when they are not UUIDs (a value that is not a UUID makes
//      Postgres throw).
//   2. Who is asking — create_comp_orders, the capability that is exactly the owner/manager set
//      the door checks inside; a reviewer's stale page answers not_allowed before any read.
//   3. The event's slug, re-read through the signed-in client and scoped to the org of the
//      address (the queue's own rule: an event of another organization is not this page's
//      business). The slug resolves the form's event id the way the buyer form's slug resolves
//      the event — the FRESH public read below is the referee on everything the sale decides.
//   4. The event, fresh, through the same public door the checkout uses (loadPublicEvent): the
//      sale state, the structure settings (EVT-10, read at submit time exactly as placeOrder
//      reads them), the cap and the types with their live remaining. A not-found answer is
//      event_not_on_sale — the one-word rule both doors share; the comp door would refuse the
//      same sale one step later, with the same word.
//   5. The source (the select's two words, refused here with the door's own word).
//   6. The buyer fields, the lines, the structure of every line — the buyer form's own helpers,
//      the second caller they ever had, never a copy.
//   7. The friendly pre-checks, in create_order's own order.
//   8. The signing kid: no usable key means no comp (approveOrder's own decision — the door
//      issues tickets under the kid, and rows nothing can ever sign are worse than a refused
//      press).
//   9. The door itself, through the signed-in client. When it refuses anyway (the stock moved
//      between the pre-check and the locks), attributeOrderError puts the message under the
//      line that broke the rule.
//  10. 2.7's tickets e-mail, sent exactly the way approveOrder sends it: the door writes no
//      e-mail rows (Part 1's rule — the audit log names the caller, the inbox is the buyer's
//      own business), so the action sends it and the sender itself writes the log rows. The
//      send is an outcome to show, never a decision to undo: the order exists, the tickets are
//      issued, and a mail door that hiccuped is one word on the confirmation plus the queue's
//      "Reenviar entradas".
export async function createCompCashOrder(_previous: CompState, formData: FormData): Promise<CompState> {
  // 1. The ids.
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  if (!UUID.test(orgId) || !UUID.test(eventId)) return failed("generic", null, null);

  // 2. Who is asking.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return failed("comp_not_allowed", null, null);
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "create_comp_orders")) return failed("comp_not_allowed", null, null);

  // 3. The event's slug, scoped to the org of the address.
  const { data: eventRow } = await supabase
    .from("events")
    .select("slug")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .maybeSingle();
  const slug = typeof eventRow?.slug === "string" ? eventRow.slug : "";
  if (slug === "") return failed("comp_not_allowed", null, null);

  // 4. The event, fresh, through the public door.
  const result = await loadPublicEvent(slug);
  if (result.status === "error") return failed("generic", null, null);
  if (result.status === "not_found") return failed("event_not_on_sale", null, null);
  const { event, ticketTypes } = result.page;
  const now = result.now;
  if (eventSaleState(event.status, event.endsAt, now) !== "on_sale") {
    return failed("event_not_on_sale", null, null);
  }

  // 5. The source.
  const source = readCompSource(formData.get("source"));
  if (source === null) return failed("source_invalid", null, null);
  const rrpp = formData.get("rrppMembershipId");
  if (rrpp !== null && rrpp !== "" && (source !== "cash" || typeof rrpp !== "string" || !UUID.test(rrpp))) {
    return failed("rrpp_not_available", null, null);
  }

  // 6. The buyer fields, the lines, the structure — the buyer form's own helpers.
  const buyer = cleanBuyerForm({
    name: formData.get("buyerName"),
    email: formData.get("buyerEmail"),
    phone: formData.get("buyerPhone"),
    idNumber: formData.get("buyerIdNumber"),
  });
  if (!buyer.ok) return failed(buyer.error, buyer.field, null);

  const lines = readCheckoutLines(formData.entries());
  if (!lines.ok) return failed(lines.error, null, null);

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

  // 7. The friendly pre-checks, in create_order's order.
  const pre = preCheckLines(lines.lines, {
    types: ticketTypes.types,
    now,
    maxEntriesPerOrder: event.maxEntriesPerOrder,
  });
  if (!pre.ok) return failed(pre.error, checkoutErrorField(pre.error), pre.lineTypeId);

  // 8. No usable key means no comp: the door issues tickets, and rows nothing can ever sign are
  //    worse than a refused press (approveOrder's own decision, replayed).
  const signer = ticketSigner();
  if (signer === null) return failed("generic", null, null);

  // 9. The door, through the signed-in client — the one client the door is granted to.
  const { data, error } = await supabase.rpc("create_comp_cash_order", {
    p_event: event.id,
    p_source: source,
    p_buyer_name: buyer.values.name,
    p_buyer_email: buyer.values.email,
    p_buyer_phone: buyer.values.phone,
    p_buyer_id_number: buyer.values.idNumber,
    p_items: orderItemsParam(lines.lines, structures),
    p_kid: signer.kid,
    ...(typeof rrpp === "string" && rrpp !== "" ? { p_rrpp_membership: rrpp } : {}),
  });
  if (error !== null) {
    const mapped = mapCompError(error);
    // The organizer fields and authority errors belong to the whole form.
    if (mapped === "source_invalid" || mapped === "comp_not_allowed" || mapped === "rrpp_not_available") {
      return failed(mapped, null, null);
    }
    const lineTypeId = attributeOrderError(mapped, lines.lines, { types: ticketTypes.types, now });
    return failed(mapped, checkoutErrorField(mapped), lineTypeId);
  }
  const order = readCompOrderResult(data);
  if (order === null) {
    // The order exists but the answer cannot be trusted enough to show it: honest, and rare —
    // the door returns what it just wrote.
    return failed("generic", null, null);
  }

  // The organizer's own pages re-read; this form keeps its created state the way the buyer's
  // checkout keeps its placed one (no revalidation of the form's own route — a re-render would
  // drop the reference the organizer is still reading).
  revalidateOrganizerPages();

  // 10. The tickets e-mail, the approveOrder way: fire-logged, never fire-and-forgotten, and
  //     never an exception back at the press — the order stands whatever the mail door does.
  const email = await sendTicketsEmail(order.id, "approval");
  return { status: "created", order, email };
}
