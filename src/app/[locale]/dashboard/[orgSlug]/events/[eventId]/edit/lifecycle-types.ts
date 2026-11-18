import type { EventLifecycleError, LifecycleMove } from "@/lib/event-lifecycle";

export type LifecycleState =
  | { status: "idle" }
  // The move that was made (or that was already made: a repeat is not an error), so the section can
  // say which one.
  | { status: "done"; move: LifecycleMove }
  | { status: "error"; error: EventLifecycleError };
