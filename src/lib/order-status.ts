// How an order's status reads on the buyer's status page (step 2.4, ORD-05): which steps of the
// timeline are done, where the order stands, what colour the badge is, and which statuses still
// take a payment proof. Pure data-to-presentation, so the page renders and this decides — the
// same division of work as saleWindowState on the public side. The statuses themselves are the
// database's (public.order_status); nothing here writes anything.

/** The words of the database enum order_status, in life order. */
export const ORDER_STATUSES = [
  "pending_payment",
  "proof_submitted",
  "approved",
  "rejected",
  "expired",
  "voided",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Reads the enum back from an untrusted row; null for anything the page must not trust. */
export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);
}

/** The three milestones every buyer's order walks, in walk order. */
export type OrderStepName = "placed" | "proof" | "approved";

/** done: passed · current: where the order stands · danger: the step that failed · todo: not yet. */
export type OrderStepState = "done" | "current" | "danger" | "todo";

/**
 * The timeline each status shows, in walk order (placed, proof, approved).
 *
 *   pending_payment  [current, todo,     todo    ] the order exists, the payment is on the buyer
 *   proof_submitted  [done,   current,   todo    ] the proof is in, the review is on the organizer
 *   approved         [done,   done,      done    ] nothing left to show but the way out
 *   rejected         [done,   danger,    todo    ] the proof failed; the re-upload starts here
 *   expired          [danger, todo,      todo    ] the hold elapsed before a proof was accepted
 *   voided           [todo,   todo,      todo    ] the organizer annulled it; no walk to show
 */
export function orderStepStates(status: OrderStatus): Record<OrderStepName, OrderStepState> {
  switch (status) {
    case "pending_payment":
      return { placed: "current", proof: "todo", approved: "todo" };
    case "proof_submitted":
      return { placed: "done", proof: "current", approved: "todo" };
    case "approved":
      return { placed: "done", proof: "done", approved: "done" };
    case "rejected":
      return { placed: "done", proof: "danger", approved: "todo" };
    case "expired":
      return { placed: "danger", proof: "todo", approved: "todo" };
    case "voided":
      return { placed: "todo", proof: "todo", approved: "todo" };
  }
}

/**
 * The Badge tone of each status. The 1.13 finding left "no success tone yet — decide when Phase 2
 * needs them" to this step: the decision is to use the tones that exist. `accent` reads positive on
 * Noche Neón (an approved order is the product's happy ending), `cyan` is the in-progress pair
 * (waiting on the buyer, waiting on the organizer), `danger` speaks for itself, and the two
 * dead ends are `neutral`. A green success tone can still come when a page needs more contrast
 * than violet gives, not before.
 */
export function orderBadgeTone(
  status: OrderStatus,
): "accent" | "cyan" | "danger" | "neutral" {
  switch (status) {
    case "approved":
      return "accent";
    case "pending_payment":
    case "proof_submitted":
      return "cyan";
    case "rejected":
      return "danger";
    case "expired":
    case "voided":
      return "neutral";
  }
}

/**
 * The statuses whose page still shows the hold's deadline. They are exactly the ones whose orders
 * the expiry job (2.8) will move to `expired`, and exactly the ones the proof RPC accepts — the
 * buyer's page and the database agree on what "still alive" means without either reading the other.
 */
export function orderHolding(status: OrderStatus): boolean {
  return status === "pending_payment" || status === "proof_submitted" || status === "rejected";
}
