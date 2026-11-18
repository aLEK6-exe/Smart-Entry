import type { AcceptError } from "@/lib/invitations";

// "not_signed_in" never reaches the screen: the action sends the person to sign in instead.
export type AcceptState =
  | { status: "idle" }
  | { status: "error"; error: Exclude<AcceptError, "not_signed_in"> };
