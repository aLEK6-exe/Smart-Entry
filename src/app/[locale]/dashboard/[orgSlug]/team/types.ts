import type { CancelError, InviteError } from "@/lib/invitations";
import type { MemberError } from "@/lib/members";
import type { CommissionRuleFormError } from "./commission-rule";

export type InviteState =
  | { status: "idle" }
  | {
      status: "created";
      // The link exists only in this response: the database keeps just a hash of the token.
      link: string;
      role: string;
      email: string | null;
      expiresAt: string;
    }
  | { status: "error"; error: InviteError };

export type CancelState = { status: "idle" } | { status: "error"; error: CancelError };

// Change role and remove share one state shape: success refreshes the page (the row changes or
// disappears), so there is nothing to show for it.
export type MemberState = { status: "idle" } | { status: "error"; error: MemberError };

export type CommissionRuleState =
  | { status: "idle" | "saved" }
  | { status: "error"; error: CommissionRuleFormError | "not_allowed" | "unavailable" | "generic" };
