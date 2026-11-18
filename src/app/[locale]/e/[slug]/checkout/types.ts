import type { BuyerField, OrderError, PlacedOrder } from "@/lib/checkout";
import type { BankDetails } from "@/lib/org-settings";

/** What create_order answered, plus the two things the action adds: the bank details (ORD-03) and the order link (2.4). */
export type PlacedOrderState = PlacedOrder & {
  /**
   * The details the buyer pays to: the event's override when set, the organization's otherwise.
   * null when neither is set — the order stands, the confirmation says the instructions will come.
   */
  bank: BankDetails | null;
  /**
   * The absolute address of the order-status page, signed with the ticket key pair under its own
   * context (AUTH-05). null when the server has no signing key (a build misconfiguration, not a
   * buyer's problem): the confirmation then shows no link block, and the order stands regardless.
   */
  statusUrl: string | null;
};

/**
 * The state of the checkout form. On success there is no redirect: ORD-03 is a page of its own
 * (the reference, the amount and the bank details to copy), so the action answers with what it
 * placed and the form becomes the confirmation.
 */
export type CheckoutState =
  | { status: "idle" }
  | {
      status: "error";
      error: OrderError;
      /** The buyer field the message belongs to; null means the whole form, or one line below. */
      field: BuyerField | null;
      /** The ticket type the message belongs to; null means no single line explains it. */
      lineTypeId: string | null;
    }
  | { status: "placed"; order: PlacedOrderState };
