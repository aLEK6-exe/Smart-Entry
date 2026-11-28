import type { DoorAssignmentsError } from "@/lib/door-assignments";

export type DoorStaffState =
  | { status: "idle" | "saved" }
  | { status: "error"; error: DoorAssignmentsError | "not_allowed" | "generic" };
