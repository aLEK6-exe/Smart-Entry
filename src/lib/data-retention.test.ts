import { describe, expect, it } from "vitest";
import {
  ANONYMIZED_EMAIL,
  checkCronAuth,
  isUndeliverableAddress,
  purgeDueProofs,
  readDueProofs,
  readRetentionCounts,
  readRetentionPreview,
  type DueProof,
  type ProofStore,
} from "./data-retention";

const SECRET = "a-long-enough-cron-secret";

describe("checkCronAuth", () => {
  it("lets the right secret in", () => {
    expect(checkCronAuth(`Bearer ${SECRET}`, SECRET)).toBe("ok");
    expect(checkCronAuth(`Bearer ${SECRET}`, `  ${SECRET}\n`)).toBe("ok");
  });

  it("refuses a wrong, partial, longer or missing secret", () => {
    expect(checkCronAuth(`Bearer ${SECRET}x`, SECRET)).toBe("refused");
    expect(checkCronAuth(`Bearer ${SECRET.slice(0, -1)}`, SECRET)).toBe("refused");
    expect(checkCronAuth(`Bearer ${SECRET.toUpperCase()}`, SECRET)).toBe("refused");
    expect(checkCronAuth(SECRET, SECRET)).toBe("refused");
    expect(checkCronAuth(`bearer ${SECRET}`, SECRET)).toBe("refused");
    expect(checkCronAuth("", SECRET)).toBe("refused");
    expect(checkCronAuth(null, SECRET)).toBe("refused");
  });

  it("stays closed when no secret, or a short one, is configured", () => {
    expect(checkCronAuth("Bearer ", undefined)).toBe("not_configured");
    expect(checkCronAuth("Bearer ", "")).toBe("not_configured");
    expect(checkCronAuth("Bearer short", "short")).toBe("not_configured");
    expect(checkCronAuth(null, "   ")).toBe("not_configured");
  });
});

describe("isUndeliverableAddress", () => {
  it("knows the placeholder and anything under .invalid", () => {
    expect(isUndeliverableAddress(ANONYMIZED_EMAIL)).toBe(true);
    expect(isUndeliverableAddress("someone@example.INVALID ")).toBe(true);
  });

  it("leaves real addresses alone", () => {
    expect(isUndeliverableAddress("ana@example.com")).toBe(false);
    expect(isUndeliverableAddress("invalid@example.com")).toBe(false);
    expect(isUndeliverableAddress("ana@invalid.com")).toBe(false);
  });
});

/**
 * A stand-in for the database and the storage: `rows` are the proofs still due, in the list's
 * order. Like the real list, it answers from `offset` and drops a row once it is deleted.
 */
function fakeStore(rows: DueProof[], failAt?: "read" | "remove" | "delete" | "stuck") {
  const calls: string[] = [];
  const removed: string[] = [];
  const store: ProofStore = {
    async dueProofs(limit, offset) {
      calls.push(`due:${limit}@${offset}`);
      return failAt === "read" ? null : rows.slice(offset, offset + limit);
    },
    async removeFiles(paths) {
      calls.push(`remove:${paths.join(",")}`);
      if (failAt === "remove") return false;
      removed.push(...paths);
      return true;
    },
    async deleteProofRows(ids) {
      calls.push(`delete:${ids.join(",")}`);
      if (failAt === "delete") return null;
      if (failAt === "stuck") return 0;
      const before = rows.length;
      for (const id of ids) {
        const index = rows.findIndex((row) => row.id === id);
        if (index >= 0) rows.splice(index, 1);
      }
      return before - rows.length;
    },
  };
  return { store, calls, removed, rows };
}

const proof = (name: string): DueProof => ({ id: `id${name}`, eventId: "e", orderId: "o", path: `path${name}` });
const proofs = (count: number): DueProof[] => Array.from({ length: count }, (_, index) => proof(String(index)));

/** A path a run must not delete: this test's stand-in for "not in its own order's folder". */
const bad = (name: string): DueProof => ({ ...proof(name), path: `elsewhere/${name}` });
const isDeletable = (candidate: DueProof): boolean => candidate.path.startsWith("path");

describe("purgeDueProofs", () => {
  it("with nothing due it reads once and is done", async () => {
    const { store, calls } = fakeStore([]);
    expect(await purgeDueProofs(store)).toEqual({ deleted: 0, invalid: 0, complete: true, error: null });
    expect(calls).toEqual(["due:200@0"]);
  });

  it("removes the files before it deletes the rows, batch by batch", async () => {
    const { store, calls, removed, rows } = fakeStore(proofs(3));
    expect(await purgeDueProofs(store, { batchSize: 2 })).toEqual({
      deleted: 3,
      invalid: 0,
      complete: true,
      error: null,
    });
    expect(calls).toEqual([
      "due:2@0",
      "remove:path0,path1",
      "delete:id0,id1",
      "due:2@0",
      "remove:path2",
      "delete:id2",
      "due:2@0",
    ]);
    expect(removed).toEqual(["path0", "path1", "path2"]);
    expect(rows).toEqual([]);
  });

  it("keeps the rows when the files could not be removed", async () => {
    const { store, calls, rows } = fakeStore(proofs(2), "remove");
    expect(await purgeDueProofs(store)).toEqual({
      deleted: 0,
      invalid: 0,
      complete: false,
      error: "remove_failed",
    });
    expect(calls.some((call) => call.startsWith("delete:"))).toBe(false);
    expect(rows).toHaveLength(2);
  });

  it("stops when the list cannot be read, or the rows cannot be deleted", async () => {
    expect(await purgeDueProofs(fakeStore(proofs(1), "read").store)).toEqual({
      deleted: 0,
      invalid: 0,
      complete: false,
      error: "read_failed",
    });
    expect(await purgeDueProofs(fakeStore(proofs(1), "delete").store)).toEqual({
      deleted: 0,
      invalid: 0,
      complete: false,
      error: "delete_failed",
    });
  });

  it("does not loop when the database deletes nothing", async () => {
    const { store, calls } = fakeStore(proofs(1), "stuck");
    expect(await purgeDueProofs(store)).toEqual({
      deleted: 0,
      invalid: 0,
      complete: false,
      error: "no_progress",
    });
    expect(calls).toHaveLength(3);
  });

  it("is bounded: after the last batch it says it is not finished", async () => {
    const { store, rows } = fakeStore(proofs(5));
    expect(await purgeDueProofs(store, { batchSize: 2, maxBatches: 2 })).toEqual({
      deleted: 4,
      invalid: 0,
      complete: false,
      error: null,
    });
    expect(rows).toHaveLength(1);
  });

  it("never touches a proof whose path it may not delete: neither the file nor the row", async () => {
    const { store, removed, rows } = fakeStore([bad("a"), proof("1"), bad("b"), proof("2")]);
    expect(await purgeDueProofs(store, { isDeletable })).toEqual({
      deleted: 2,
      invalid: 2,
      complete: true,
      error: null,
    });
    expect(removed).toEqual(["path1", "path2"]);
    expect(rows.map((row) => row.id)).toEqual(["ida", "idb"]);
  });

  it("steps past the bad ones instead of meeting them again at the head of each batch", async () => {
    const { store, calls, rows } = fakeStore([bad("a"), bad("b"), proof("1"), bad("c"), proof("2"), proof("3")]);
    expect(await purgeDueProofs(store, { batchSize: 2, isDeletable })).toEqual({
      deleted: 3,
      invalid: 3,
      complete: true,
      error: null,
    });
    expect(calls).toEqual([
      "due:2@0", // a, b: both bad, nothing to delete
      "due:2@2", // 1, c
      "remove:path1",
      "delete:id1",
      "due:2@3", // 2, 3
      "remove:path2,path3",
      "delete:id2,id3",
      "due:2@3", // nothing left past the three bad ones
    ]);
    expect(rows.map((row) => row.id)).toEqual(["ida", "idb", "idc"]);
  });

  it("a list of nothing but bad paths ends without deleting anything", async () => {
    const { store, calls } = fakeStore([bad("a"), bad("b")]);
    expect(await purgeDueProofs(store, { isDeletable })).toEqual({
      deleted: 0,
      invalid: 2,
      complete: true,
      error: null,
    });
    expect(calls).toEqual(["due:200@0", "due:200@2"]);
  });
});

describe("readDueProofs", () => {
  it("reads the rows of retention_due_proofs", () => {
    expect(
      readDueProofs([{ proof_id: "a", proof_event: "e", proof_order: "o", proof_path: "e/o/f.png" }]),
    ).toEqual([{ id: "a", eventId: "e", orderId: "o", path: "e/o/f.png" }]);
    expect(readDueProofs([])).toEqual([]);
  });

  it("answers null for anything else, so a bad answer deletes nothing", () => {
    const row = { proof_id: "a", proof_event: "e", proof_order: "o", proof_path: "x" };
    expect(readDueProofs(null)).toBeNull();
    expect(readDueProofs({})).toBeNull();
    expect(readDueProofs([{ ...row, proof_path: undefined }])).toBeNull();
    expect(readDueProofs([{ ...row, proof_path: "" }])).toBeNull();
    expect(readDueProofs([{ ...row, proof_id: 1 }])).toBeNull();
    expect(readDueProofs([{ ...row, proof_event: null }])).toBeNull();
    expect(readDueProofs([{ ...row, proof_order: undefined }])).toBeNull();
    expect(readDueProofs(["a"])).toBeNull();
  });
});

describe("readRetentionCounts", () => {
  it("reads the job's three counts", () => {
    expect(
      readRetentionCounts({ ips_cleared: 2, link_attempts_deleted: 0, orders_anonymized: 5 }),
    ).toEqual({ ipsCleared: 2, linkAttemptsDeleted: 0, ordersAnonymized: 5 });
  });

  it("answers null when a count is missing or is not a count", () => {
    expect(readRetentionCounts(null)).toBeNull();
    expect(readRetentionCounts({ ips_cleared: 1, link_attempts_deleted: 1 })).toBeNull();
    expect(
      readRetentionCounts({ ips_cleared: -1, link_attempts_deleted: 0, orders_anonymized: 0 }),
    ).toBeNull();
    expect(
      readRetentionCounts({ ips_cleared: "1", link_attempts_deleted: 0, orders_anonymized: 0 }),
    ).toBeNull();
  });
});

describe("readRetentionPreview", () => {
  it("reads the preview's four counts", () => {
    expect(
      readRetentionPreview({
        proofs_due: 7,
        ips_to_clear: 2,
        link_attempts_to_delete: 0,
        orders_to_anonymize: 5,
      }),
    ).toEqual({ proofsDue: 7, ipsToClear: 2, linkAttemptsToDelete: 0, ordersToAnonymize: 5 });
  });

  it("answers null when a count is missing or is not a count", () => {
    expect(readRetentionPreview(null)).toBeNull();
    expect(readRetentionPreview({ proofs_due: 1, ips_to_clear: 1, link_attempts_to_delete: 1 })).toBeNull();
    expect(
      readRetentionPreview({
        proofs_due: 1.5,
        ips_to_clear: 0,
        link_attempts_to_delete: 0,
        orders_to_anonymize: 0,
      }),
    ).toBeNull();
  });
});
