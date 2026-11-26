// The review queue's read side (step 2.5, Part 3): what one order row looks like once it has been
// read sceptically out of the organizer's client, which status filter the address carries, how the
// filters apply, and which proof hashes are duplicates across orders (ORD-15). Pure data work, no
// I/O, testable without a server — the page decides, this file is the decision's arithmetic.
//
// The reader is sceptic and ALL-OR-NOTHING, unlike the ticket-types list: an unreadable row there
// keeps its place with a notice, but a queue row is MONEY, and a queue that quietly drops an order
// is a queue an organizer may approve or reject half of. A read that cannot read every row is null,
// and the page says "we could not load the orders" — the honest failure, the same one the buyer's
// order page makes when its read fails.

import { isOrderStatus, type OrderStatus } from "@/lib/order-status";

// ---------------------------------------------------------------------------
// The filter the address carries
// ---------------------------------------------------------------------------

/** "awaiting" (the default: proof_submitted, the ones waiting on the organizer) · a status · "all". */
export type QueueStatusFilter = "awaiting" | OrderStatus | "all";

/** Reads the ?status= of the address; anything the page does not know is the default. */
export function parseQueueStatus(raw: string | undefined): QueueStatusFilter {
  if (raw === "all") return "all";
  if (raw === "awaiting") return "awaiting";
  if (isOrderStatus(raw)) return raw;
  return "awaiting";
}

// ---------------------------------------------------------------------------
// The row, read sceptically
// ---------------------------------------------------------------------------

export type QueueLine = {
  ticketTypeId: string;
  quantity: number;
  unitPriceMinor: number;
};

export type QueueProof = {
  /** The bucket path of the bytes; Part 4's preview mints its short-lived URL from it. */
  storagePath: string;
  fileHash: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
};

export type QueueOrder = {
  id: string;
  reference: string;
  status: OrderStatus;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  placedAt: string;
  /** ISO text or null; the deadline line only shows while the hold runs. */
  expiresAt: string | null;
  rejectReason: string | null;
  totalMinor: number;
  currency: string;
  rrppMembershipId: string | null;
  lines: QueueLine[];
  /** The newest proof: the one the queue reviews. */
  proof: QueueProof | null;
  /** Every proof's hash, newest first: the duplicate check reads all of them. */
  proofHashes: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function readLine(raw: unknown): QueueLine | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const { ticket_type_id, quantity, unit_price_minor } = row;
  if (typeof ticket_type_id !== "string" || !UUID.test(ticket_type_id)) return null;
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) return null;
  if (
    typeof unit_price_minor !== "number" ||
    !Number.isSafeInteger(unit_price_minor) ||
    unit_price_minor < 0
  ) {
    return null;
  }
  return { ticketTypeId: ticket_type_id, quantity, unitPriceMinor: unit_price_minor };
}

function readProof(raw: unknown): QueueProof | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  // payment_proofs' clock column is named uploaded_at (schema v0), unlike the orders' created_at.
  const { storage_path, file_hash, mime_type, size_bytes, uploaded_at } = row;
  if (typeof storage_path !== "string" || storage_path === "") return null;
  if (typeof file_hash !== "string" || !/^[0-9a-f]{64}$/.test(file_hash)) return null;
  if (typeof mime_type !== "string" || mime_type === "") return null;
  if (typeof size_bytes !== "number" || !Number.isSafeInteger(size_bytes) || size_bytes < 1) {
    return null;
  }
  if (typeof uploaded_at !== "string" || uploaded_at === "") return null;
  return {
    storagePath: storage_path,
    fileHash: file_hash,
    mimeType: mime_type,
    sizeBytes: size_bytes,
    uploadedAt: uploaded_at,
  };
}

function readOrder(raw: unknown): QueueOrder | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const { id, reference, status, buyer_name, buyer_email, buyer_phone, created_at, expires_at, reject_reason, total_minor, currency } = row;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof reference !== "string" || reference === "") return null;
  if (!isOrderStatus(status)) return null;
  if (typeof buyer_name !== "string" || buyer_name === "") return null;
  if (typeof buyer_email !== "string" || buyer_email === "") return null;
  if (typeof buyer_phone !== "string") return null;
  if (typeof created_at !== "string" || created_at === "") return null;
  if (expires_at !== null && typeof expires_at !== "string") return null;
  if (reject_reason !== null && typeof reject_reason !== "string") return null;
  if (typeof total_minor !== "number" || !Number.isSafeInteger(total_minor) || total_minor < 0) {
    return null;
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  const rrppMembershipId = row.rrpp_membership_id;
  if (rrppMembershipId !== null &&
      (typeof rrppMembershipId !== "string" || !UUID.test(rrppMembershipId))) return null;

  if (!Array.isArray(row.order_items) || row.order_items.length === 0) return null;
  const lines: QueueLine[] = [];
  for (const item of row.order_items) {
    const line = readLine(item);
    if (line === null) return null;
    lines.push(line);
  }

  const proofsRaw = Array.isArray(row.payment_proofs) ? row.payment_proofs : [];
  const proofs: QueueProof[] = [];
  for (const item of proofsRaw) {
    const proof = readProof(item);
    if (proof === null) return null;
    proofs.push(proof);
  }
  // Newest first: the queue reviews the newest, the duplicate check reads all.
  proofs.sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : -1));

  return {
    id,
    reference,
    status,
    buyerName: buyer_name,
    buyerEmail: buyer_email,
    buyerPhone: buyer_phone,
    placedAt: created_at,
    expiresAt: expires_at,
    rejectReason: reject_reason,
    totalMinor: total_minor,
    currency,
    rrppMembershipId,
    lines,
    proof: proofs[0] ?? null,
    proofHashes: proofs.map((proof) => proof.fileHash),
  };
}

/**
 * The whole queue, read sceptically — or null when the load failed or ANY row could not be read
 * (all-or-nothing: a queue that quietly drops a money row is worse than no queue).
 */
export function readQueueOrders(data: unknown): QueueOrder[] | null {
  if (!Array.isArray(data)) return null;
  const orders: QueueOrder[] = [];
  for (const raw of data) {
    const order = readOrder(raw);
    if (order === null) return null;
    orders.push(order);
  }
  // Newest order first, the way a queue is worked.
  orders.sort((a, b) => (a.placedAt < b.placedAt ? 1 : -1));
  return orders;
}

// ---------------------------------------------------------------------------
// The filters
// ---------------------------------------------------------------------------

/** The queue's own default view: the orders waiting on the organizer. */
export function countAwaiting(orders: readonly QueueOrder[]): number {
  return orders.filter((order) => order.status === "proof_submitted").length;
}

/**
 * Applies the two filters of ORD-08 as they exist at this step: the status (awaiting =
 * proof_submitted, one status, or all) and the ticket type (an order that has a line of that type).
 * The RRPP filter can select a membership, unattributed orders, or all orders.
 */
export function applyQueueFilters(
  orders: readonly QueueOrder[],
  statusFilter: QueueStatusFilter,
  ticketTypeId: string | null,
  rrppFilter: string | null = null,
): QueueOrder[] {
  return orders.filter((order) => {
    if (statusFilter === "awaiting" ? order.status !== "proof_submitted" : statusFilter !== "all" && order.status !== statusFilter) {
      return false;
    }
    if (ticketTypeId !== null && !order.lines.some((line) => line.ticketTypeId === ticketTypeId)) {
      return false;
    }
    return rrppFilter === null || order.rrppMembershipId === (rrppFilter === "none" ? null : rrppFilter);
  });
}

// ---------------------------------------------------------------------------
// ORD-15: the same screenshot sent for two orders is what the queue wants to SEE, not to block
// ---------------------------------------------------------------------------

/**
 * The proof hashes used by MORE THAN ONE order of this event — computed across every order's every
 * proof (a buyer may correct a mistaken upload; only a hash that two DIFFERENT orders share is a
 * duplicate), and shown on each row that carries one.
 */
export function duplicateProofHashes(orders: readonly QueueOrder[]): Set<string> {
  const byHash = new Map<string, number>();
  for (const order of orders) {
    // One order's own re-upload is its own history, not a duplicate.
    const hashes = new Set(order.proofHashes);
    for (const hash of hashes) byHash.set(hash, (byHash.get(hash) ?? 0) + 1);
  }
  return new Set([...byHash.entries()].filter(([, count]) => count > 1).map(([hash]) => hash));
}
