import type { ProofError } from "@/lib/payment-proof";

/**
 * The state of the proof upload in the confirmation. Like the cover, the proof saves at once, so
 * the only success is "saved" and there is no redirect and no other data to carry: the buyer sees
 * the organizer will review it, and the order-status page (2.4) is where the follow-up lives.
 */
export type ProofState =
  | { status: "idle" }
  | { status: "uploaded" }
  | { status: "error"; error: ProofError };
