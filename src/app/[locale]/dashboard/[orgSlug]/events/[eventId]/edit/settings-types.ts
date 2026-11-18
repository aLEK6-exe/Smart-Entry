import type { EventSettings, EventSettingsError } from "@/lib/event-settings";

export type EventSettingsState =
  | { status: "idle" }
  // The values as they were cleaned and stored, so the form can show exactly what was saved.
  | { status: "saved"; settings: EventSettings }
  | { status: "error"; error: EventSettingsError };
