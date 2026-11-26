"use server";

import { can, type Capability, type OrgRole } from "@/lib/permissions";
import {
  cleanRejectReason,
  cleanVoidReason,
  mapHoldError,
  mapReviewError,
  mapVoidError,
  readHoldResult,
  readReviewResult,
  readVoidResult,
} from "@/lib/review";
import { createClient } from "@/lib/supabase/server";
import { ticketSigner } from "@/lib/ticket-signer-server";
import { sendRejectionEmail, sendTicketsEmail } from "@/lib/mail/tickets-email";
import { revalidateOrganizerPages } from "./revalidate";
import type { ReviewActionState, HoldActionState, VoidActionState, RrppAssignmentState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The queue's write side (step 2.5, Part 4): approve_order and reject_order do the moving (the
// migration of Part 2, with its pgTAP suite). They check that the caller is an owner, a manager
// or a payment_reviewer of the order's event, take the order's row lock, re-check the authority
// under it, refuse anything but proof_submitted, and write the audit log. We check the role first
// so a request that could never work fails fast with a clear message — the same order moveEvent
// uses: the two ids (a value that is not a UUID makes Postgres throw, so it is stopped here),
// then who is asking, then the call, then the friendly error. The calls go through the signed-in
// client, never the service role, so row-level security and the functions' own checks always
// apply.
//
// The page is refreshed by revalidatePath ONLY where the organizer's own screens must show the
// change: the queue itself (the row leaves the awaiting view), the org home and the edit page
// (both carry ORD-14's awaiting count). The buyer's page is deliberately NOT revalidated — the
// organizer does not hold the buyer's token, and the buyer's page re-reads on its own visits.
//
// Stale presses are not errors to hide: a second click, or a click in a second tab, meets
// order_not_reviewable and the row shows "this order was already reviewed" with a Refresh button
// (review-controls.tsx) — the row re-reads by hand, the same way a removed member's row does.

async function reviewAction(
  formData: FormData,
  call: (supabase: Awaited<ReturnType<typeof createClient>>, orderId: string) => Promise<ReviewActionState>,
): Promise<ReviewActionState> {
  return doorAction(
    formData,
    "review_payments",
    (stage): ReviewActionState => ({
      status: "error",
      error: stage === "badIds" ? "generic" : "not_allowed",
    }),
    call,
  );
}

// The part every queue door shares (2.8 Part 3 lifted it out of reviewAction unchanged; 2.9
// Part 4 added the capability, because the queue's doors stopped sharing one): the two ids
// (a value that is not a UUID makes Postgres throw, so it is stopped here), then who is asking
// — each door's own capability, which is exactly the set the database checks inside — then the
// call. A request that could never work fails fast with the caller's own word for it (the
// words are the same; the shape is what differs, and the shape is the caller's business, not
// this helper's).
async function doorAction<T>(
  formData: FormData,
  capability: Capability,
  fail: (stage: "badIds" | "notAllowed") => T,
  call: (supabase: Awaited<ReturnType<typeof createClient>>, orderId: string, eventId: string) => Promise<T>,
): Promise<T> {
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const orderIdValue = formData.get("orderId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  const orderId = typeof orderIdValue === "string" ? orderIdValue.trim() : "";
  if (!UUID.test(orgId) || !UUID.test(eventId) || !UUID.test(orderId)) {
    return fail("badIds");
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("notAllowed");

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, capability)) return fail("notAllowed");

  // Bind every submitted identifier to the same authorized tenant. In particular,
  // resendTicketsEmail invokes a privileged sender without an intervening review RPC.
  const { data: event, error: eventError } = await supabase
    .from("events")
    .select("id, organizations!inner(id)")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .is("organizations.suspended_at", null)
    .maybeSingle();
  if (eventError || !event) return fail("notAllowed");

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id")
    .eq("id", orderId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (orderError || !order) return fail("notAllowed");

  return call(supabase, order.id, event.id);
}

export async function reassignOrderRrpp(
  _previous: RrppAssignmentState,
  formData: FormData,
): Promise<RrppAssignmentState> {
  const membershipId = formData.get("rrppMembershipId");
  if (typeof membershipId !== "string" || (membershipId !== "" && !UUID.test(membershipId))) {
    return { status: "error", error: "unavailable" };
  }
  return doorAction(
    formData,
    "reassign_order_attribution",
    (stage): RrppAssignmentState => ({
      status: "error", error: stage === "notAllowed" ? "notAllowed" : "generic",
    }),
    async (supabase, orderId, eventId) => {
      const { error } = await supabase.rpc("reassign_order_rrpp", {
        p_event: eventId, p_order: orderId, p_membership: membershipId || null,
      });
      if (error?.message === "rrpp_not_available") return { status: "error", error: "unavailable" };
      if (error?.code === "42501") return { status: "error", error: "notAllowed" };
      if (error) return { status: "error", error: "generic" };
      revalidateOrganizerPages();
      return { status: "saved" };
    },
  );
}

export async function approveOrder(
  _previous: ReviewActionState,
  formData: FormData,
): Promise<ReviewActionState> {
  return reviewAction(formData, async (supabase, orderId) => {
    // The signing kid rides the approval (2.6 Part 2): the tickets the approval issues record which
    // key minted the QRs the buyer will hold. No usable key on this server means no approval — the
    // ticket is load-bearing (unlike the order link), and issuing rows nothing can sign is worse
    // than refusing the press. The buyer's page is never revalidated either way (the header above).
    const signer = ticketSigner();
    if (signer === null) return { status: "error", error: "generic" };
    const { data, error } = await supabase.rpc("approve_order", { p_order: orderId, p_kid: signer.kid });
    if (error) return { status: "error", error: mapReviewError(error) };
    // A result that does not read back is not a result (readReviewResult): refuse rather than
    // act on a shape nobody can name.
    if (readReviewResult(data) === null) return { status: "error", error: "generic" };

    revalidateOrganizerPages();
    // ORD-09's e-mail half (2.7, DLV-01): the tickets are issued, so the buyer is told — one QR
    // per ticket, inline. The send is fire-logged, never fire-and-forgotten (the delivery log on
    // the row is the trail), and NEVER throws back at the approval: the money moved, the tickets
    // exist, and a mail door that hiccuped is an outcome to show, not a decision to undo. Awaiting
    // it (not `void`) keeps the send inside the action's request: pageUrl needs the request's
    // headers, and a detached promise in a server action is a promise Next may never run.
    const email = await sendTicketsEmail(orderId, "approval");
    return { status: "idle", email };
  });
}

export async function rejectOrder(
  _previous: ReviewActionState,
  formData: FormData,
): Promise<ReviewActionState> {
  // The reason is cleaned HERE, first (the buyer is told why — ORD-10 — so an empty reason is a
  // silent rejection and never leaves the browser). The database re-cleans and re-counts anyway;
  // its word is the referee, ours is only the early answer.
  const reason = cleanRejectReason(formData.get("reason"));
  if (reason === null) return { status: "error", error: "reason_invalid" };

  return reviewAction(formData, async (supabase, orderId) => {
    const { data, error } = await supabase.rpc("reject_order", {
      p_order: orderId,
      p_reason: reason,
    });
    if (error) return { status: "error", error: mapReviewError(error) };
    if (readReviewResult(data) === null) return { status: "error", error: "generic" };

    revalidateOrganizerPages();
    // ORD-10's e-mail half (2.7): the buyer's page shows the reason; the e-mail carries it too,
    // verbatim, with the order link (the re-upload is that page's own door). Same rule as the
    // approval's send: an outcome to show, never a decision to undo.
    const email = await sendRejectionEmail(orderId, reason);
    return { status: "idle", email };
  });
}

// DLV-03's organizer half: the "Resend tickets" button on an approved row. The same review_payments
// authority the approval needed (the money decision and the inbox it fills are one power), the same
// sender the approval used (trigger "resend" — the e-mail's own words say "te reenviamos"), and the
// sender itself re-reads the order and re-checks that it is approved: a stale press on a row that
// was voided in another tab sends nothing and answers 'skipped', never an e-mail for tickets that
// no longer admit. The outcome lands in ReviewActionState.email, the EmailNote word the queue
// already shows, and the delivery log on the row is the trail.
export async function resendTicketsEmail(
  _previous: ReviewActionState,
  formData: FormData,
): Promise<ReviewActionState> {
  return reviewAction(formData, async (_supabase, orderId) => {
    const email = await sendTicketsEmail(orderId, "resend");
    revalidateOrganizerPages();
    return { status: "idle", email };
  });
}

// 2.8 Part 3, ORD-06: the hold doors. The same review_payments authority the approvals need (the
// queue's team is the money team, and a deadline is money's clock), the same generic-early failure
// shape, and NO e-mail at the end — ORD-06 asks for none; the buyer's page shows the moved deadline
// and the queue's row re-reads it, so there is nothing to "send" here. Stale presses are the minute
// window's business: an extend that lands after the hold elapsed answers hold_elapsed, a reopen on
// an unflipped order answers order_not_expired, and both read "try again in a minute" — the door
// never bends (the migration header's seventh decision).
export async function extendOrderHold(
  _previous: HoldActionState,
  formData: FormData,
): Promise<HoldActionState> {
  return doorAction(
    formData,
    "review_payments",
    (stage): HoldActionState => ({
      status: "error",
      error: stage === "badIds" ? "generic" : "not_allowed",
    }),
    async (supabase, orderId) => {
      const { data, error } = await supabase.rpc("extend_order_hold", { p_order: orderId });
      if (error) return { status: "error", error: mapHoldError(error) };
      // A result that does not read back is not a result: the returned status must be the row's
      // own word, and anything else is refused rather than acted on.
      if (readHoldResult(data) === null) return { status: "error", error: "generic" };
      revalidateOrganizerPages();
      return { status: "idle", ok: "extended" };
    },
  );
}

export async function reopenExpiredOrder(
  _previous: HoldActionState,
  formData: FormData,
): Promise<HoldActionState> {
  return doorAction(
    formData,
    "review_payments",
    (stage): HoldActionState => ({
      status: "error",
      error: stage === "badIds" ? "generic" : "not_allowed",
    }),
    async (supabase, orderId) => {
      const { data, error } = await supabase.rpc("reopen_expired_order", { p_order: orderId });
      if (error) return { status: "error", error: mapHoldError(error) };
      if (readHoldResult(data) === null) return { status: "error", error: "generic" };
      revalidateOrganizerPages();
      return { status: "idle", ok: "reopened" };
    },
  );
}

// 2.9 Part 4, ORD-12: the void door. Owner/manager only — the void_tickets capability, the same
// set void_order checks inside (the payment_reviewer who may APPROVE may not un-approve; the
// database's own row, mirrored here so a reviewer's stale page never even sends the request).
// The reason is cleaned HERE, first, the reject's own shape with its one branch not copied: the
// reason is OPTIONAL, so a blank textarea sends null (the door's metadata writes 'unset'), and
// only a real reason over 500 characters is refused. NO e-mail (ORD-12 asks for none; the
// tickets simply stop working, the buyer's own page and 6.3's terms say the rest), and the
// ticket page's voided badge and notice are the buyer's honest answer.
export async function voidOrder(
  _previous: VoidActionState,
  formData: FormData,
): Promise<VoidActionState> {
  const reason = cleanVoidReason(formData.get("reason"));
  if (!reason.ok) return { status: "error", error: "reason_too_long" };

  return doorAction(
    formData,
    "void_tickets",
    (stage): VoidActionState => ({
      status: "error",
      error: stage === "badIds" ? "generic" : "void_not_allowed",
    }),
    async (supabase, orderId) => {
      const { data, error } = await supabase.rpc("void_order", {
        p_order: orderId,
        p_reason: reason.reason,
      });
      if (error) return { status: "error", error: mapVoidError(error) };
      // A result that does not read back is not a result: the row, the status it wrote and the
      // count of tickets it revoked, read whole or refused whole.
      if (readVoidResult(data) === null) return { status: "error", error: "generic" };
      revalidateOrganizerPages();
      return { status: "idle", ok: "voided" };
    },
  );
}
