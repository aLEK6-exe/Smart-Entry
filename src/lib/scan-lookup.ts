// The manual lookup's pure halves (3.5, SCN-09): the pack search and the typed-code handle.
// The pack is the whole world — lookup never fetches — so everything here is a pure walk over
// the parsed EventPack, and the typed code is the CAMERA'S own ladder (verifyWithPack +
// decideScan in scan-decision.ts), never a second decision.
//
// The three handles (3.5 DECISION 1):
//   · the holder's NAME — a case-insensitive substring over the pack's tickets;
//   · the ORDER REFERENCE — the human word (orders.reference, e.g. 5CR46F5G), the one handle
//     staff can read off a buyer's e-mail: an exact, case-insensitive match;
//   · the TICKET CODE — the QR's token text typed verbatim, or the buyer's link pasted
//     (ticketCodeOf takes the link's last path segment, where the token lives). It runs the
//     same §6.3 ladder a scan runs, so a typed code answers exactly what the camera would
//     have said, reds and amber included — and it writes the camera's words too.

import type { EventPack, EventPackTicket } from "@/lib/event-pack";
import type { VerifyResult } from "@/lib/ticket-token";

/** How many matches one search may list. A single letter can match a whole event; the cap
 *  keeps the panel a door tool — keep typing, narrow the list — instead of a scroll. */
export const MAX_LOOKUP_MATCHES = 50;

/**
 * The pack search (the name and reference handles). Voided tickets match too — they ride the
 * pack's revocation list by 2.9's decision, and the row shows its voided badge; picking one
 * answers its own red. @param query the raw typed text; trimmed and lowered here.
 */
export function lookupMatches(pack: EventPack, query: string): EventPackTicket[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];
  return pack.tickets
    .filter(
      (ticket) =>
        ticket.holder.toLowerCase().includes(needle) ||
        (ticket.orderRef !== null && ticket.orderRef.toLowerCase() === needle),
    )
    .slice(0, MAX_LOOKUP_MATCHES);
}

/**
 * The typed-code handle's text: the raw query, or — when the buyer's LINK was pasted — the
 * link's last path segment, where the token lives (/[locale]/ticket/<token>). A name or a
 * reference comes back unchanged; a URL whose last segment is not a token simply answers
 * malformed at the verifier and falls to the pack search.
 */
export function ticketCodeOf(text: string): string {
  const trimmed = text.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  try {
    const parts = new URL(trimmed).pathname.split("/").filter((part) => part !== "");
    return parts[parts.length - 1] ?? "";
  } catch {
    return trimmed;
  }
}

/**
 * Is the typed text a ticket CODE at all? A token answers something other than "malformed" at
 * the structure step (unknown kid, bad signature, wrong event or fully verified are all
 * token-shaped answers); a holder's name or an order reference is always malformed, because
 * the token's binary shape cannot hold them. Only a token-shaped answer walks the camera's
 * ladder — the search never eats a code, and a code never eats the search.
 */
export function isTokenShaped(verified: VerifyResult): boolean {
  return !(verified.ok === false && verified.reason === "malformed");
}
