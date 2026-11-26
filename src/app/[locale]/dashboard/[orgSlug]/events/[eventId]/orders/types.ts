import type { ReviewError, HoldError, VoidError } from "@/lib/review";
import type { EmailOutcome } from "@/lib/mail/send";

// Approve and reject share one state shape: success refreshes the page (the row leaves the
// awaiting view, the counts catch up), so the only thing left to show for it is what the money
// move did to the buyer's inbox — 2.7 adds that: `email` is the send's one-word outcome
// (sent / failed / skipped), present exactly when the action moved the order and tried a send.
// The delivery log on the row (Part 5) carries the detail; this word is the organizer's instant
// answer, the same shape the team's change-role and remove share otherwise.
export type ReviewActionState =
  | { status: "idle"; email?: EmailOutcome }
  | { status: "error"; error: ReviewError };

// 2.8 Part 3: the hold doors' state. Extend and reopen send no e-mail (ORD-06 asks for none — the
// buyer learns from the order page), so there is no email word here; the `ok` word is what the
// press itself did ("extended" / "reopened"), shown once on the state the press produced — the
// row it leaves behind on refresh carries the moved deadline and the restored badge instead.
export type HoldActionState =
  | { status: "idle"; ok?: "extended" | "reopened" }
  | { status: "error"; error: HoldError };

// 2.9 Part 4: the void door's state, the hold doors' shape exactly. No e-mail (ORD-12 asks for
// none — the tickets simply stop working), and the `ok` word is the press itself; the row it
// leaves behind on refresh carries the 'voided' badge, and the queue's approved filters drop it.
export type VoidActionState =
  | { status: "idle"; ok?: "voided" }
  | { status: "error"; error: VoidError };

export type RrppAssignmentState =
  | { status: "idle" | "saved" }
  | { status: "error"; error: "notAllowed" | "unavailable" | "generic" };
