// The color an order's status badge wears (UI redesign), in one place so the buyer's order page
// and every organizer list agree. Approved is the good state, a proof waiting for review asks
// for attention, a pending payment is only information, rejected is the bad one, and the two
// dead ends are quiet.

import type { BadgeTone } from "@/components/ui/badge";
import { isOrderStatus, type OrderStatus } from "./order-status";

const TONES: Record<OrderStatus, BadgeTone> = {
  pending_payment: "info",
  proof_submitted: "warning",
  approved: "success",
  rejected: "danger",
  expired: "neutral",
  voided: "neutral",
};

/** A status the product does not know (one added to the enum later) is neutral. */
export function orderStatusTone(status: unknown): BadgeTone {
  return isOrderStatus(status) ? TONES[status] : "neutral";
}
