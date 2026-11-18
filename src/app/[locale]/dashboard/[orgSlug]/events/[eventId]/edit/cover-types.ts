import type { CoverError } from "@/lib/event-cover";

export type CoverState =
  | { status: "idle" }
  // The cover saves at once and the page shows it from what is stored, so the two successes only
  // say which message to show: there is no redirect and no other data to carry.
  | { status: "uploaded" }
  | { status: "removed" }
  | { status: "error"; error: CoverError };
