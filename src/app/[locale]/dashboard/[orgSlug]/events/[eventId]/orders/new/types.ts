import type { CompError } from "@/lib/comp-order";
import type { BuyerField } from "@/lib/checkout";
import type { EmailOutcome } from "@/lib/mail/send";
import type { CompOrderResult } from "@/lib/comp-order";

/**
 * The state of the comp/cash form. On success there is no redirect: the confirmation is the
 * form's own answer (the reference, the total, the tickets the door issued, and what the
 * e-mail did), because the queue the order joins is one link away and the organizer may want to
 * place the next comp immediately — the buyer form's own rule (a refresh loses the placed
 * state, and a second order must never be an accident).
 */
export type CompState =
  | { status: "idle" }
  | {
      status: "error";
      error: CompError;
      /** The buyer field the message belongs to; null means the whole form, or one line below. */
      field: BuyerField | null;
      /** The ticket type the message belongs to; null means no single line explains it. */
      lineTypeId: string | null;
    }
  | { status: "created"; order: CompOrderResult; email: EmailOutcome };
