import type { OrgSettings, OrgSettingsError } from "@/lib/org-settings";

export type SettingsState =
  | { status: "idle" }
  // The values as they were cleaned and stored, so the form can show exactly what was saved.
  | { status: "saved"; settings: OrgSettings }
  | { status: "error"; error: OrgSettingsError };
