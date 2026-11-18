import type { ReviewError } from "@/lib/review";

// Approve and reject share one state shape: success refreshes the page (the row leaves the
// awaiting view, the counts catch up), so there is nothing to show for it — the same shape the
// team's change-role and remove share.
export type ReviewActionState = { status: "idle" } | { status: "error"; error: ReviewError };
