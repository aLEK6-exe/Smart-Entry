// Pure helpers for the event lifecycle (step 1.10, Part 2.1): which moves are allowed from which
// status, which buttons a status shows, the name and arguments of the database function behind each
// move, and making the database errors friendly. No database or framework imports, so they are easy
// to unit test. The three database functions stay the real authority: everything here only decides
// which buttons to offer, tells the person what went wrong, and makes database errors friendly. If a
// rule here and the database ever disagree, the database wins and the person sees a friendly error
// instead of a broken move. Builds on event-edit.ts (which statuses are final); nothing is copied
// from it and it is not changed.
//
// The statuses (the database enum event_status): draft, published, sales_closed, ended, cancelled.
//
// The three moves (EVT-02), each its own database function so the app can never ask for an arbitrary
// status:
//   publish      publish_event(p_event)      draft to published
//   close sales  close_event_sales(p_event)  published to sales_closed
//   cancel       cancel_event(p_event)       draft, published or sales_closed to cancelled
//
//   from \ move     publish        close sales    cancel
//   draft           moves          not allowed    moves
//   published       already there  moves          moves
//   sales_closed    not allowed    already there  moves
//   ended           locked         locked         locked
//   cancelled       locked         locked         already there
//   unknown/missing locked         locked         locked        (it fails closed)
//
//   * "moves": the status changes, one audit entry is written.
//   * "already there": the event is already in the status the move leads to. Nothing is written, no
//     audit entry, and no error: a second click, or a click in a second tab, is harmless.
//   * "not allowed" (transition_invalid): the event is still alive but this move does not lead from
//     here. There is no way back: a published event cannot become a draft again, and sales that were
//     closed cannot be reopened (no reopen button in this step; to stop selling for good, cancel).
//   * "locked" (event_locked): ended and cancelled are final, and so is any status this file does
//     not know. This is the same set isEventEditable refuses, so an event that cannot be edited
//     cannot be moved either.
//
// Other rules:
//   * Publishing an event whose end is already in the past is refused (ends_in_past). From step 1.8
//     decision (b): a draft may have any dates, and publishing is where an event that is over is
//     stopped. The check is `ends_at <= now()`: an event that ends this very second is over. Closing
//     sales and cancelling have no date rule: an event that is over can still be cancelled while it is
//     not ended.
//   * Ticket types come in step 1.11, so publishing cannot require one yet. When 1.11 is done,
//     publishing an event with no ticket type should be refused, and that rule goes into publish_event
//     (a new migration) and into this file.
//   * Cancel only changes the status. Voiding tickets and telling buyers is EVT-09 (a Should) and waits
//     for orders (Phase 2).
//   * No button sets `ended`, and nothing sets it yet. The sales-closed to ended move and a job that
//     marks events as ended after their end time belong to a later step; until then, `ended` is only
//     a status the table and these functions already treat as final.
//   * Cancelling asks for a confirmation (the page, Part 2.2): see moveNeedsConfirmation. Closing
//     sales is also final in this step (no reopen button), which the page may want to say.
//
// What the three functions raise (SQLSTATE in brackets), in this order, the first problem
// being the one reported:
//   not authenticated [28000] · not allowed [42501] · event_locked, transition_invalid [55000]
//   ends_in_past [22023]
//   event_not_found [P0002]
// not allowed also answers an unknown event, so nobody can probe which event ids exist;
// event_not_found is only left for the event disappearing between the first check and the lock.
// event_locked and transition_invalid are checked right after authority and again after the locks are
// taken, because a status may change while a call waits. ends_in_past is only checked when the event
// really moves to published (a publish on an event that is already published does nothing and never
// complains about its date), and again after the locks, because update_event may have moved the end.
//
// What the database must check for itself, because it cannot trust this file:
//   * authority: owner or manager of the EVENT'S organization, before anything else, and again after
//     the organization lock and then the event lock (a removal or a suspension may commit meanwhile);
//   * the move table above, read from the status AFTER the locks are taken, so two clicks, or a click
//     and a change made behind the app's back, cannot both win;
//   * ends_at later than now() when publishing;
//   * the audit entry: event.published, event.sales_closed or event.cancelled, with the old and the
//     new status ({"from": ..., "to": ...}) and nothing else.

import { isEventEditable } from "./event-edit";

// ---------------------------------------------------------------------------
// Statuses and moves
// ---------------------------------------------------------------------------

/** The words of the database enum event_status, in life order. */
export const EVENT_STATUSES = ["draft", "published", "sales_closed", "ended", "cancelled"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** True for a status this file knows. Anything else (a typo, null, a status added later) is not. */
export function isEventStatus(value: unknown): value is EventStatus {
  return typeof value === "string" && (EVENT_STATUSES as readonly string[]).includes(value);
}

/** In the order the buttons are shown. */
export const LIFECYCLE_MOVES = ["publish", "close_sales", "cancel"] as const;
export type LifecycleMove = (typeof LIFECYCLE_MOVES)[number];

/** The move named by a form field, or null. Exact words only: the page must not guess. */
export function parseLifecycleMove(raw: unknown): LifecycleMove | null {
  return typeof raw === "string" && (LIFECYCLE_MOVES as readonly string[]).includes(raw)
    ? (raw as LifecycleMove)
    : null;
}

/** The status each move leads to. */
export const MOVE_TARGET: Readonly<Record<LifecycleMove, EventStatus>> = {
  publish: "published",
  close_sales: "sales_closed",
  cancel: "cancelled",
};

/** What happens when this move is tried from this status (see the table in the header). */
export type MoveCheck = "moves" | "already_there" | "not_allowed" | "locked";

// The rows of the table in the header. A status that is not a key here is locked (fails closed).
const MOVE_TABLE: Readonly<Record<EventStatus, Readonly<Record<LifecycleMove, MoveCheck>>>> = {
  draft: { publish: "moves", close_sales: "not_allowed", cancel: "moves" },
  published: { publish: "already_there", close_sales: "moves", cancel: "moves" },
  sales_closed: { publish: "not_allowed", close_sales: "already_there", cancel: "moves" },
  ended: { publish: "locked", close_sales: "locked", cancel: "locked" },
  cancelled: { publish: "locked", close_sales: "locked", cancel: "already_there" },
};

/** What the move would do from this status. An unknown or missing status is locked. */
export function checkEventMove(status: unknown, move: LifecycleMove): MoveCheck {
  return isEventStatus(status) ? MOVE_TABLE[status][move] : "locked";
}

/**
 * The moves a status really offers a button for (the ones that change something), in button order.
 * "already there" is not offered: a button that does nothing is noise.
 */
export function availableMoves(status: unknown): LifecycleMove[] {
  return LIFECYCLE_MOVES.filter((move) => checkEventMove(status, move) === "moves");
}

/** Is this status final: nothing can move it any more (ended, cancelled, or one this file does not know)? */
export function isEventFinal(status: unknown): boolean {
  return !isEventStatus(status) || LIFECYCLE_MOVES.every((move) => checkEventMove(status, move) !== "moves");
}

/** Does the page ask "are you sure?" before this move? Cancel does; the other two are one click. */
export function moveNeedsConfirmation(move: LifecycleMove): boolean {
  return move === "cancel";
}

// ---------------------------------------------------------------------------
// The date rule of publishing
// ---------------------------------------------------------------------------

/**
 * Is the event over at this moment? True when ends_at is at or before `now`. A value that is not a
 * valid date counts as over (fails closed): the page then offers no publish button and the database
 * decides anyway. Accepts the ISO text the database returns or a Date.
 */
export function eventEndedBy(endsAt: unknown, now: Date): boolean {
  const end = endsAt instanceof Date ? endsAt : typeof endsAt === "string" ? new Date(endsAt) : null;
  if (end === null || Number.isNaN(end.getTime()) || Number.isNaN(now.getTime())) return true;
  return end.getTime() <= now.getTime();
}

/**
 * Should the page offer "Publish" for this event right now? The status must allow the move and the
 * event must not be over. Only a convenience: publish_event decides.
 */
export function canPublishEvent(event: { status: unknown; endsAt: unknown }, now: Date): boolean {
  return checkEventMove(event.status, "publish") === "moves" && !eventEndedBy(event.endsAt, now);
}

// ---------------------------------------------------------------------------
// The database call
// ---------------------------------------------------------------------------

/** The database function behind each move. */
export const LIFECYCLE_FUNCTIONS = {
  publish: "publish_event",
  close_sales: "close_event_sales",
  cancel: "cancel_event",
} as const satisfies Record<LifecycleMove, string>;
export type LifecycleFunction = (typeof LIFECYCLE_FUNCTIONS)[LifecycleMove];

/** The function name and the named arguments, exactly as supabase.rpc wants them. */
export type LifecycleCall = { fn: LifecycleFunction; args: { p_event: string } };

export function toLifecycleCall(move: LifecycleMove, eventId: string): LifecycleCall {
  return { fn: LIFECYCLE_FUNCTIONS[move], args: { p_event: eventId } };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the lifecycle buttons may have to say about a failed move. */
export type EventLifecycleError =
  | "event_locked" // ended, cancelled (or unknown): final
  | "transition_invalid" // alive, but this move does not lead from here
  | "ends_in_past" // publishing an event that is already over
  | "not_allowed"
  | "not_found"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what the three functions raise (see the header) to a friendly key. An expired session reaches
 * the database as "anon" and fails with 42501, so it reads as not_allowed, the same way the other
 * actions treat it. A missing EXECUTE grant ("permission denied for function") is 42501 too.
 */
export function mapEventLifecycleError(error: DbError): EventLifecycleError {
  const message = error.message ?? "";
  if (message.includes("event_locked")) return "event_locked";
  if (message.includes("transition_invalid")) return "transition_invalid";
  if (message.includes("ends_in_past")) return "ends_in_past";
  if (message.includes("event_not_found") || error.code === "P0002") return "not_found";
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "not_allowed";
  }
  return "generic";
}

/**
 * Is a status one that update_event and update_event_settings accept? Kept here so the page can show
 * one notice for both without importing three files: it is exactly isEventEditable.
 */
export function canEditEventIn(status: unknown): boolean {
  return isEventEditable(status);
}
