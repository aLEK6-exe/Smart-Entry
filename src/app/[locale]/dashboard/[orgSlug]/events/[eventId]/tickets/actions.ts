"use server";

import { revalidatePath } from "next/cache";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import {
  cleanTicketTypeOptionsForm,
  mapTicketTypeOptionsError,
  parseMoveDirection,
  toMoveTicketTypeCall,
  toSetTicketTypeActiveCall,
  toSetTicketTypeOptionsCall,
} from "@/lib/ticket-type-options";
import {
  canChangeTicketTypes,
  cleanTicketTypeForm,
  emptyTicketTypeFormValues,
  mapTicketTypeError,
  ticketTypeFormValues,
  toCreateTicketTypeCall,
  toDeleteTicketTypeCall,
  toUpdateTicketTypeCall,
  type TicketTypeError,
} from "@/lib/ticket-types";
import type {
  DeleteTicketTypeState,
  HideMoveTicketTypeState,
  TicketTypeOptionsState,
  TicketTypeState,
} from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Supabase = Awaited<ReturnType<typeof createClient>>;

type Checked =
  // ticketTypeId is a UUID that belongs to the event when the caller asked for one, "" otherwise.
  | {
      ok: true;
      supabase: Supabase;
      eventId: string;
      ticketTypeId: string;
      currency: string;
      timezone: string;
    }
  | { ok: false; error: TicketTypeError };

// Everything that comes before the values, in the order of updateEventSettings: the ids (a
// value that is not a UUID makes Postgres throw, so it is stopped here), then who is asking, then
// the event. The values are cleaned AFTER this, because the database functions check authority
// before the values: a reviewer who sends bad values is told "not allowed", not what is wrong
// with them. Not exported (a "use server" file only exports actions). The add needs two ids; the
// edit and the delete (Part 4.2) pass `ticketType: true` and also get the ticket type's id, which is
// checked to be a UUID and to belong to THIS event (see the last step below).
//
// The event is read with the signed-in client and filtered by the form's organization, so an
// event of another organization is "not found" even if the person can read it. The currency is
// the EVENT'S, read here: a ticket type has none of its own and the form is never trusted for it.
// A currency that is not text becomes "", which cleanTicketTypeForm reports as currency_invalid.
// The TIMEZONE (step 1.12) is read from the same row and for the same reason: the sale window is
// typed on the event's clock and the form is never trusted for the zone. The four-field actions
// ignore it. One that is not text becomes "", which cleanTicketTypeOptionsForm refuses as
// sale_window_invalid when a window is typed (with no window the zone is not needed).
async function checkRequest(
  formData: FormData,
  options: { ticketType: boolean } = { ticketType: false },
): Promise<Checked> {
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const ticketTypeIdValue = formData.get("ticketTypeId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  const ticketTypeId =
    options.ticketType && typeof ticketTypeIdValue === "string" ? ticketTypeIdValue.trim() : "";
  if (!UUID.test(orgId) || !UUID.test(eventId)) return { ok: false, error: "generic" };
  if (options.ticketType && !UUID.test(ticketTypeId)) return { ok: false, error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_allowed" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_events")) return { ok: false, error: "not_allowed" };

  const { data: event, error: readError } = await supabase
    .from("events")
    .select("id, status, currency, timezone")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "generic" };
  if (!event) return { ok: false, error: "not_found" };
  if (!canChangeTicketTypes(event.status)) return { ok: false, error: "event_locked" };

  // Part 4.2 decision: an edit or a delete first reads the ticket type, filtered by THIS event.
  // The database functions only take the ticket type's id and work out the event and the
  // organization from it, and they cannot tell a row that is gone from a foreign one (both are
  // "not allowed", Part 2 decision (a)). Without this read, a price typed for one event could be
  // read with that event's currency and saved on a ticket type of another event of the same
  // person (only with a hand-made form, but the currency is what turns the typed price into the
  // stored one), and a type deleted in another tab would be answered with "you can't change the
  // ticket types of this organization" instead of "not found". It is not the authority: the
  // function checks again, and a row that goes between this read and the call still comes back
  // from the database as not_allowed, which the page also treats as out of date.
  if (options.ticketType) {
    const { data: ticketType, error: ticketTypeError } = await supabase
      .from("ticket_types")
      .select("id")
      .eq("id", ticketTypeId)
      .eq("event_id", eventId)
      .maybeSingle();
    if (ticketTypeError) return { ok: false, error: "generic" };
    if (!ticketType) return { ok: false, error: "not_found" };
  }

  const currency = typeof event.currency === "string" ? event.currency : "";
  const timezone = typeof event.timezone === "string" ? event.timezone : "";
  return { ok: true, supabase, eventId, ticketTypeId, currency, timezone };
}

// The four typed values, cleaned with the event's currency (the same for the add and the edit).
function cleanFromForm(formData: FormData, currency: string) {
  return cleanTicketTypeForm(
    {
      name: formData.get("name"),
      description: formData.get("description"),
      price: formData.get("price"),
      quantity: formData.get("quantity"),
    },
    { currency },
  );
}

const TICKETS_PAGE = "/[locale]/dashboard/[orgSlug]/events/[eventId]/tickets";

// create_ticket_type() does the saving. It checks again that the caller is an owner or a manager
// of the event's organization, that the event is not locked and that there is room (30 per event),
// takes its locks, checks every value again and writes the audit log. We still check first so the
// form fails fast with a clear message and nothing that could not be saved is ever sent. The call
// goes through the signed-in client, never the service role, so row-level security and the
// function's own checks always apply.
//
// There is no redirect: the person stays on the page and the form empties itself for the next
// one (the state carries empty values). A name that already exists, the 31st type and an event
// that was cancelled in another tab are only known to the database, and come back mapped by
// mapTicketTypeError. Two tabs adding at the same time are decided by the database's locks.
export async function createTicketType(
  _previous: TicketTypeState,
  formData: FormData,
): Promise<TicketTypeState> {
  const checked = await checkRequest(formData);
  if (!checked.ok) return { status: "error", error: checked.error };

  const cleaned = cleanFromForm(formData, checked.currency);
  if (!cleaned.ok) return { status: "error", error: cleaned.error };

  const { error } = await checked.supabase.rpc(
    "create_ticket_type",
    toCreateTicketTypeCall(checked.eventId, cleaned.ticketType),
  );
  if (error) return { status: "error", error: mapTicketTypeError(error) };

  // The tickets page lists the stored types. (The organization home does not show them.)
  revalidatePath(TICKETS_PAGE, "page");

  return { status: "saved", values: emptyTicketTypeFormValues() };
}

// update_ticket_type() does the saving, with the same checks as the create (owner or manager of
// the ticket type's organization, event not locked, locks, every value again, audit log) plus the
// quantity not below what is sold or reserved. All four values always go, never a part. The form
// is 4.1's: the state it gets back carries the values AS STORED (ticketTypeFormValues over the
// cleaned values, so "25.5" comes back as "25.50"), and the form shows them and its confirmation.
// A save that changes nothing is a success: the function writes nothing and raises nothing.
export async function updateTicketType(
  _previous: TicketTypeState,
  formData: FormData,
): Promise<TicketTypeState> {
  const checked = await checkRequest(formData, { ticketType: true });
  if (!checked.ok) return { status: "error", error: checked.error };

  const cleaned = cleanFromForm(formData, checked.currency);
  if (!cleaned.ok) return { status: "error", error: cleaned.error };

  const { error } = await checked.supabase.rpc(
    "update_ticket_type",
    toUpdateTicketTypeCall(checked.ticketTypeId, cleaned.ticketType),
  );
  if (error) return { status: "error", error: mapTicketTypeError(error) };

  revalidatePath(TICKETS_PAGE, "page");

  return {
    status: "saved",
    values: ticketTypeFormValues({ id: checked.ticketTypeId, ...cleaned.ticketType }, checked.currency),
  };
}

// delete_ticket_type() refuses a ticket type with sold or reserved entries (ticket_type_in_use:
// lower its quantity instead, TKT-04). It is called from a button, not a form, inside
// startTransition (like moveEvent), so it takes the FormData the button builds and returns the
// state. The currency is read by the helper but not needed: nothing is typed, nothing is cleaned.
export async function deleteTicketType(formData: FormData): Promise<DeleteTicketTypeState> {
  const checked = await checkRequest(formData, { ticketType: true });
  if (!checked.ok) return { status: "error", error: checked.error };

  const { error } = await checked.supabase.rpc(
    "delete_ticket_type",
    toDeleteTicketTypeCall(checked.ticketTypeId),
  );
  if (error) return { status: "error", error: mapTicketTypeError(error) };

  revalidatePath(TICKETS_PAGE, "page");

  return { status: "done" };
}

// set_ticket_type_options() does the saving (step 1.12, Part 4.1): owner or manager, event not
// locked, locks, every value checked again, nothing written when nothing differs, audit log. All six
// values always go, never a part; an empty field is "no limit" (min: 1), not "leave as it is". The
// window is cleaned on the EVENT'S timezone from checkRequest, never one from the form. No redirect:
// the form stays open and shows its own confirmation. Signed-in client only, never the service role.
export async function updateTicketTypeOptions(
  _previous: TicketTypeOptionsState,
  formData: FormData,
): Promise<TicketTypeOptionsState> {
  const checked = await checkRequest(formData, { ticketType: true });
  if (!checked.ok) return { status: "error", error: checked.error };

  const cleaned = cleanTicketTypeOptionsForm(
    {
      saleStartsAt: formData.get("saleStartsAt"),
      saleEndsAt: formData.get("saleEndsAt"),
      minPerOrder: formData.get("minPerOrder"),
      maxPerOrder: formData.get("maxPerOrder"),
      visibility: formData.get("visibility"),
      perkLabel: formData.get("perkLabel"),
    },
    checked.timezone,
  );
  if (!cleaned.ok) return { status: "error", error: cleaned.error };

  const { error } = await checked.supabase.rpc(
    "set_ticket_type_options",
    toSetTicketTypeOptionsCall(checked.ticketTypeId, cleaned.options),
  );
  if (error) return { status: "error", error: mapTicketTypeOptionsError(error) };

  revalidatePath(TICKETS_PAGE, "page");

  return { status: "saved" };
}

// set_ticket_type_active() does the hiding and the showing (step 1.12, Part 4.2): owner or manager,
// event not locked, locks, nothing written when nothing differs, audit log. Called from a button
// inside startTransition, like deleteTicketType, so it takes the FormData the button builds and
// returns the state. Authority comes first (checkRequest), the value after, as in 4.1: a reviewer who
// sends a bad value is told "not allowed". The form data carries the TARGET value, "true" or "false"
// and nothing else (anything else is generic), never a toggle: a stale page cannot flip a type back,
// and a repeat is a success. No redirect; signed-in client only, never the service role.
export async function setTicketTypeActive(formData: FormData): Promise<HideMoveTicketTypeState> {
  const checked = await checkRequest(formData, { ticketType: true });
  if (!checked.ok) return { status: "error", error: checked.error };

  const target = formData.get("isActive");
  if (target !== "true" && target !== "false") return { status: "error", error: "generic" };

  const { error } = await checked.supabase.rpc(
    "set_ticket_type_active",
    toSetTicketTypeActiveCall(checked.ticketTypeId, target === "true"),
  );
  if (error) return { status: "error", error: mapTicketTypeOptionsError(error) };

  revalidatePath(TICKETS_PAGE, "page");

  return { status: "done" };
}

// move_ticket_type() moves a type ONE place, up or down, from where it is NOW in the database (so a
// stale page never writes a stale number). Same shape and order as setTicketTypeActive: authority
// first, then the direction, read with parseMoveDirection (null is direction_invalid). At the first
// or last place the function does nothing and that is a success.
export async function moveTicketType(formData: FormData): Promise<HideMoveTicketTypeState> {
  const checked = await checkRequest(formData, { ticketType: true });
  if (!checked.ok) return { status: "error", error: checked.error };

  const direction = parseMoveDirection(formData.get("direction"));
  if (direction === null) return { status: "error", error: "direction_invalid" };

  const { error } = await checked.supabase.rpc(
    "move_ticket_type",
    toMoveTicketTypeCall(checked.ticketTypeId, direction),
  );
  if (error) return { status: "error", error: mapTicketTypeOptionsError(error) };

  revalidatePath(TICKETS_PAGE, "page");

  return { status: "done" };
}
