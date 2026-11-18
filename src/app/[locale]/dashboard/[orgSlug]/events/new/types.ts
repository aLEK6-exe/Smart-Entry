import type { EventError } from "@/lib/events";

export type CreateEventState =
  | { status: "idle" }
  // On success there is no state: the action redirects to the organization home.
  | { status: "error"; error: EventError };
