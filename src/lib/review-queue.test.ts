import { describe, expect, it } from "vitest";
import {
  applyQueueFilters,
  countAwaiting,
  duplicateProofHashes,
  parseQueueStatus,
  readQueueOrders,
  type QueueOrder,
} from "./review-queue";
import { ORDER_STATUSES } from "./order-status";

const ID = "00000000-0000-0000-0000-000000000001";
const TYPE = "00000000-0000-0000-0000-000000000002";

/** A minimal valid row, with the caller's overrides, as the client returns it (snake_case). */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    reference: "ABCD1234",
    status: "proof_submitted",
    buyer_name: "Ana",
    buyer_email: "ana@test.dev",
    buyer_phone: "0981",
    created_at: "2026-11-17T10:00:00Z",
    expires_at: "2026-11-17T11:00:00Z",
    reject_reason: null,
    total_minor: 10000,
    currency: "PYG",
    rrpp_membership_id: null,
    order_items: [{ ticket_type_id: TYPE, quantity: 2, unit_price_minor: 5000 }],
    payment_proofs: [
      {
        storage_path: `${ID}/proof.jpg`,
        file_hash: "0a".repeat(32),
        mime_type: "image/jpeg",
        size_bytes: 12345,
        uploaded_at: "2026-11-17T10:05:00Z",
      },
    ],
    ...overrides,
  };
}

describe("parseQueueStatus", () => {
  it("defaults to awaiting: the queue's own view is the orders waiting on the organizer", () => {
    expect(parseQueueStatus(undefined)).toBe("awaiting");
    expect(parseQueueStatus("")).toBe("awaiting");
    expect(parseQueueStatus("nonsense")).toBe("awaiting");
    expect(parseQueueStatus("PENDING_PAYMENT")).toBe("awaiting");
  });

  it("accepts the six statuses, awaiting and all, and nothing else", () => {
    for (const status of ORDER_STATUSES) expect(parseQueueStatus(status)).toBe(status);
    expect(parseQueueStatus("awaiting")).toBe("awaiting");
    expect(parseQueueStatus("all")).toBe("all");
  });
});

describe("readQueueOrders", () => {
  it("reads a row back with its lines and its newest proof", () => {
    const orders = readQueueOrders([row()]);
    expect(orders).not.toBeNull();
    expect(orders).toHaveLength(1);
    const order = orders![0]!;
    expect(order).toMatchObject({
      id: ID,
      reference: "ABCD1234",
      status: "proof_submitted",
      buyerName: "Ana",
      placedAt: "2026-11-17T10:00:00Z",
      expiresAt: "2026-11-17T11:00:00Z",
      totalMinor: 10000,
      currency: "PYG",
    });
    expect(order.lines).toEqual([{ ticketTypeId: TYPE, quantity: 2, unitPriceMinor: 5000 }]);
    expect(order.proof).toMatchObject({ fileHash: "0a".repeat(32), sizeBytes: 12345 });
    expect(order.proofHashes).toEqual(["0a".repeat(32)]);
  });

  it("sorts newest first, the way a queue is worked", () => {
    const older = row({ id: "00000000-0000-0000-0000-00000000000a", reference: "OLDAAA01", created_at: "2026-11-17T08:00:00Z" });
    const newer = row({ id: "00000000-0000-0000-0000-00000000000b", reference: "NEWBBB02", created_at: "2026-11-17T09:00:00Z" });
    const orders = readQueueOrders([older, newer]);
    expect(orders).not.toBeNull();
    expect(orders!.map((order) => order.reference)).toEqual(["NEWBBB02", "OLDAAA01"]);
  });

  it("keeps the NEWEST proof as the one to review and every hash for the duplicate check", () => {
    const orders = readQueueOrders([
      row({
        payment_proofs: [
          { storage_path: `${ID}/proof-0.jpg`, file_hash: "0b".repeat(32), mime_type: "image/jpeg", size_bytes: 99, uploaded_at: "2026-11-17T10:02:00Z" },
          { storage_path: `${ID}/proof-1.pdf`, file_hash: "0c".repeat(32), mime_type: "application/pdf", size_bytes: 9999, uploaded_at: "2026-11-17T10:09:00Z" },
        ],
      }),
    ]);
    const order = orders![0]!;
    expect(order.proof!.fileHash).toBe("0c".repeat(32)); // 10:09 is the newest
    expect(order.proofHashes).toEqual(["0c".repeat(32), "0b".repeat(32)]);
  });

  it("is all-or-nothing: one unreadable row refuses the whole queue, never drops it in silence", () => {
    expect(readQueueOrders([row(), row({ total_minor: "lots" })])).toBeNull();
    expect(readQueueOrders([row({ status: "waiting" })])).toBeNull();
    expect(readQueueOrders([row({ order_items: [] })])).toBeNull();
    expect(readQueueOrders([row({ payment_proofs: [{ file_hash: "short" }] })])).toBeNull();
    expect(readQueueOrders(null)).toBeNull();
    expect(readQueueOrders("orders")).toBeNull();
  });

  it("accepts a proof-less order (pending_payment rows are in the queue under the status filter)", () => {
    const orders = readQueueOrders([row({ status: "pending_payment", payment_proofs: [] })]);
    expect(orders![0]!.proof).toBeNull();
    expect(orders![0]!.proofHashes).toEqual([]);
  });
});

describe("countAwaiting", () => {
  it("counts exactly the proof_submitted rows", () => {
    const orders: QueueOrder[] = [
      readQueueOrders([row({ id: "00000000-0000-0000-0000-00000000000a", reference: "AAAAAA01" })])![0]!,
      readQueueOrders([row({ id: "00000000-0000-0000-0000-00000000000b", reference: "BBBBBB02", status: "pending_payment" })])![0]!,
      readQueueOrders([row({ id: "00000000-0000-0000-0000-00000000000c", reference: "CCCCCC03", status: "rejected" })])![0]!,
    ];
    expect(countAwaiting(orders)).toBe(1);
    expect(countAwaiting([])).toBe(0);
  });
});

describe("applyQueueFilters", () => {
  const mk = (status: string, typeId: string, quantity = 1): QueueOrder =>
    readQueueOrders([
      row({
        status,
        order_items: [{ ticket_type_id: typeId, quantity, unit_price_minor: 5000 }],
      }),
    ])![0]!;

  it("awaiting shows only proof_submitted", () => {
    const orders = [mk("proof_submitted", TYPE), mk("pending_payment", TYPE), mk("rejected", TYPE)];
    expect(applyQueueFilters(orders, "awaiting", null)).toHaveLength(1);
  });

  it("one status shows only that status; all shows everything", () => {
    const orders = [mk("pending_payment", TYPE), mk("rejected", TYPE)];
    expect(applyQueueFilters(orders, "pending_payment", null)).toHaveLength(1);
    expect(applyQueueFilters(orders, "all", null)).toHaveLength(2);
  });

  it("the type filter keeps the orders that have a line of that type", () => {
    const other = "00000000-0000-0000-0000-000000000003";
    const orders = [mk("pending_payment", TYPE), mk("pending_payment", other)];
    expect(applyQueueFilters(orders, "all", TYPE)).toHaveLength(1);
    expect(applyQueueFilters(orders, "all", null)).toHaveLength(2);
  });

  it("combines RRPP attribution with status and ticket type", () => {
    const promoter = "00000000-0000-0000-0000-000000000004";
    const referred = readQueueOrders([row({ rrpp_membership_id: promoter })])![0]!;
    const direct = mk("proof_submitted", TYPE);
    expect(applyQueueFilters([direct, referred], "awaiting", TYPE, promoter)).toEqual([referred]);
    expect(applyQueueFilters([direct, referred], "awaiting", TYPE, "none")).toEqual([direct]);
    expect(applyQueueFilters([direct, referred], "pending_payment", TYPE, promoter)).toEqual([]);
  });
});

describe("duplicateProofHashes", () => {
  const order = (id: string, hashes: string[]): QueueOrder =>
    readQueueOrders([
      row({
        id,
        reference: `REF${id.slice(-2)}`,
        payment_proofs: hashes.map((hash, index) => ({
          storage_path: `${id}/proof-${index}.jpg`,
          file_hash: hash,
          mime_type: "image/jpeg",
          size_bytes: 100 + index,
          uploaded_at: `2026-11-17T10:0${index}:00Z`,
        })),
      }),
    ])![0]!;

  it("finds a hash shared by two orders, and only that", () => {
    const shared = "0d".repeat(32);
    const dup = duplicateProofHashes([
      order("00000000-0000-0000-0000-00000000000a", [shared, "0e".repeat(32)]),
      order("00000000-0000-0000-0000-00000000000b", [shared, "0f".repeat(32)]),
      order("00000000-0000-0000-0000-00000000000c", ["0f".repeat(32)]),
    ]);
    // 0f is shared too (orders b and c) — both shared hashes are flagged.
    expect([...dup].sort()).toEqual([shared, "0f".repeat(32)].sort());
  });

  it("an order's own re-upload is its own history, not a duplicate", () => {
    const same = "0d".repeat(32);
    const dup = duplicateProofHashes([order("00000000-0000-0000-0000-00000000000a", [same, same])]);
    expect(dup.size).toBe(0);
  });
});
