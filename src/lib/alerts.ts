// The alert lifecycle's press halves (3.6 Part 2, RPT-09 + §6.7 rule 5): the note's cleaning,
// the doors' error map and the result's skeptic reader — pure rules, no I/O, the same division
// as review.ts. The doors themselves (acknowledge_alert / resolve_alert) are the migration's
// own spec (20261204120000_scan_report.sql, section 3); the sql-drift suite pins that this file
// and the doors agree.
//
// WHAT THE DOORS RAISE, first problem reported:
//   not authenticated [28000]  no session (an expired one arrives as anon and fails here too)
//   not allowed       [42501]  the caller is not an owner/manager of the alert's event; unknown,
//                              foreign and null ids answer the same, so ids cannot be probed
//   alert_not_found   [P0002]  the row vanished between the first check and the lock
//   note_invalid      [22023]  a note that fails cleanAlertNote here (the database re-cleans and
//                              re-counts; the action's word is never trusted)
//   alert_not_open    [P0001]  the lifecycle's one refusal word: acknowledge only from open,
//                              resolve from open OR acknowledged — a resolved alert answers the
//                              same word on a second press, the void door's own honesty
//
// DECISIONS (the step's own, from requirements.md's 3.6 DECISION 5):
//   * The note is MANDATORY (the table's own check says a non-open alert carries one). ONE error
//     key covers empty-after-clean and too-long, the rejection's own shape: same field, same fix.
//   * The note is cleaned in the bank notes' own shape (cleanMultiLine): the report renders it
//     with whitespace-pre-line, so the line breaks the organizer wrote are kept, not flattened.
//   * A stale press (alert_not_open, alert_not_found) is not an error to hide: the row re-reads
//     by hand with a Refresh button, the review controls' own shape.

import { charLength, cleanMultiLine } from "@/lib/org-settings";
import { isAlertStatus, type AlertStatus } from "@/lib/scan-report";

/** The note's own limit, the void door's rule: 500 code points after the cleaning. */
export const ALERT_NOTE_MAX = 500;

export type AlertActionError =
  | "alert_not_found"
  | "alert_not_open"
  | "not_allowed"
  | "note_invalid"
  | "generic";

/** Cleans a note the door would take: 1..500 code points after cleanMultiLine, or null. The note
 *  is mandatory, so an empty note is invalid — there is no "optional" branch to copy from the
 *  void reason's shape. */
export function cleanAlertNote(raw: unknown): string | null {
  const note = cleanMultiLine(raw);
  if (note === "") return null;
  if (charLength(note) > ALERT_NOTE_MAX) return null;
  return note;
}

type DbError = { message?: string | null; code?: string | null };

/** Maps what the lifecycle doors raise to a friendly key. The keep-out rule is every action's:
 *  an unknown alert id reads "not allowed", never "not found", so a guesser cannot learn which
 *  ids exist — alert_not_found is the row that vanished between the read and the lock, which is
 *  a stale press, not a probe. */
export function mapAlertError(error: DbError): AlertActionError {
  const message = error.message ?? "";
  if (message.includes("alert_not_found") || error.code === "P0002") return "alert_not_found";
  if (message.includes("alert_not_open") || error.code === "P0001") return "alert_not_open";
  if (message.includes("note_invalid") || error.code === "22023") return "note_invalid";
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

/** What the lifecycle doors return: the id it wrote and the status it left, nothing more. */
export type AlertActionResult = { id: string; status: AlertStatus };

/** The skeptic reader (the readOrderResult habit): a result that does not read back — a wrong
 *  uuid, a status outside the lifecycle — is null, and the press answers generic rather than
 *  acting on a shape nobody can name. */
export function readAlertActionResult(value: unknown): AlertActionResult | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id = record.id;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return null;
  }
  if (!isAlertStatus(record.status)) return null;
  // The press's own answer: the status the press itself wrote, never the one it found.
  if (record.status !== "acknowledged" && record.status !== "resolved") return null;
  return { id, status: record.status };
}
