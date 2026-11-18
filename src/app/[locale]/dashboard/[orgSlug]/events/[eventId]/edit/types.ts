import type { EventUpdateError } from "@/lib/event-edit";

export type UpdateEventState =
  | { status: "idle" }
  // On success the person stays on the form (no redirect), so success is a state of its own.
  | { status: "saved" }
  | { status: "error"; error: EventUpdateError };
