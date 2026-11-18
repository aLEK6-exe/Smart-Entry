export type CreateOrgState =
  | { status: "idle" }
  | { status: "error"; error: "name_invalid" | "slug_invalid" | "slug_taken" | "generic" };
