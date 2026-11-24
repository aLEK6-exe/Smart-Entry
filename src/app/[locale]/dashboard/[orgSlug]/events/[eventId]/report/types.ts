import type { AlertActionError } from "@/lib/alerts";

// The alert lifecycle's state (3.6 Part 2), the hold doors' shape exactly: no e-mail (the alert
// e-mail is the SYNC route's own fire, decision 6 — a press is the human closing the loop, not
// the door opening it), and the `ok` word is what the press itself did ("acknowledged" /
// "resolved"), shown once on the state the press produced — the row it leaves behind on refresh
// carries the status, the note and the audit trail instead.
export type AlertActionState =
  | { status: "idle"; ok?: "acknowledged" | "resolved" }
  | { status: "error"; error: AlertActionError };
