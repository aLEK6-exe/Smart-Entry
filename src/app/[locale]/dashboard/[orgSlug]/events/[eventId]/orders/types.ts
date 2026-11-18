import type { ReviewError } from "@/lib/review";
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
