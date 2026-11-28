// Data retention, the app's half (NFR-07; privacy policy §7).
//
// The database decides WHAT is due and does everything that is plain SQL, on its own daily
// schedule (supabase/migrations/20261219120000_data_retention.sql and
// 20261220120000_data_retention_proofs.sql: their headers are the spec). One thing SQL must not
// do is delete a file from storage, and a payment proof is a file. So the server does that
// part: it asks the database which proofs are due, checks that each file sits where a proof of
// that order must sit, removes those files through the Storage API, and only then asks the
// database to delete their rows. This file is the order of those steps, with the database and
// the storage passed in, so it can be tested without either. The endpoint that runs it is
// /api/cron/retention.
//
// Pure: no request, no environment, no Supabase client here.

/** What the job writes in place of a buyer's e-mail. The migration spells the same value. */
export const ANONYMIZED_EMAIL = "deleted@smartentry.invalid";
/** What the job writes in place of a buyer's name, phone and ticket holder. */
export const ANONYMIZED_TEXT = "—";

/**
 * True for an address that can never receive mail: the placeholder above, or anything under the
 * reserved `.invalid` domain. The mail door refuses these, so "resend the tickets" on an
 * anonymized order sends nothing instead of bouncing.
 */
export function isUndeliverableAddress(address: string): boolean {
  return /\.invalid$/i.test(address.trim());
}

/** A secret shorter than this is treated as not set: the endpoint stays closed. */
export const CRON_SECRET_MIN_LENGTH = 16;

export type CronAuth = "ok" | "not_configured" | "refused";

/**
 * Checks the `Authorization: Bearer <CRON_SECRET>` header of a cron call. With no secret
 * configured nothing gets in. The comparison looks at every character whatever it finds, so
 * the time it takes does not tell a caller how much of a guess was right.
 */
export function checkCronAuth(header: string | null, secret: string | undefined): CronAuth {
  const expected = secret?.trim() ?? "";
  if (expected.length < CRON_SECRET_MIN_LENGTH) return "not_configured";
  const given = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  let difference = given.length ^ expected.length;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ (given.charCodeAt(index) || 0);
  }
  return difference === 0 ? "ok" : "refused";
}

/** One proof the database says is due, with the order and event its file must belong to. */
export type DueProof = { id: string; eventId: string; orderId: string; path: string };

/** The three things the proof clean-up needs done for it. Each answers null (or false) on failure. */
export type ProofStore = {
  /**
   * The oldest proofs that are due, at most `limit`, stepping past the first `offset` of them.
   * The order is stable from one call to the next.
   */
  dueProofs(limit: number, offset: number): Promise<DueProof[] | null>;
  /** Removes the files. Removing a file that is already gone counts as success. */
  removeFiles(paths: string[]): Promise<boolean>;
  /** Deletes the rows and answers how many went. */
  deleteProofRows(ids: string[]): Promise<number | null>;
};

export type ProofPurgeError = "read_failed" | "remove_failed" | "delete_failed" | "no_progress";

export type ProofPurge = {
  /** Proof rows deleted, their files with them. */
  deleted: number;
  /**
   * Proofs that are due but whose path is not where a proof of that order lives. Nothing was
   * removed or deleted for them: a person has to look at those rows.
   */
  invalid: number;
  /** False when the run stopped with proofs still to handle: an error, or the batch limit. */
  complete: boolean;
  error: ProofPurgeError | null;
};

export const PROOF_BATCH_SIZE = 200;
export const PROOF_MAX_BATCHES = 20;

export type ProofPurgeOptions = {
  batchSize?: number;
  maxBatches?: number;
  /**
   * Whether a proof's path is one this run may delete. The endpoint passes the check that the
   * file sits in its own order's folder (isProofPath); with none given every path is taken.
   */
  isDeletable?: (proof: DueProof) => boolean;
};

/**
 * Deletes the proofs that are due, a batch at a time: files first, rows second. If a batch's
 * files cannot be removed its rows are kept, so the next run finds them again; if the files go
 * and the rows do not, the next run removes nothing (the files are already gone) and deletes
 * the rows. A run never leaves a row pointing at a file it deleted and then forgot about.
 *
 * A proof whose path fails `isDeletable` is left exactly as it is, file and row, and counted.
 * It stays at the head of the database's list, so each later batch asks the database to step
 * past the ones already seen (the offset) instead of meeting them again.
 *
 * It stops at the first failure, and after `maxBatches` batches, so one call is bounded.
 */
export async function purgeDueProofs(
  store: ProofStore,
  { batchSize = PROOF_BATCH_SIZE, maxBatches = PROOF_MAX_BATCHES, isDeletable = () => true }: ProofPurgeOptions = {},
): Promise<ProofPurge> {
  let deleted = 0;
  let invalid = 0;
  for (let batch = 0; batch < maxBatches; batch += 1) {
    // Everything deleted so far left the list; everything invalid is still at its head.
    const due = await store.dueProofs(batchSize, invalid);
    if (due === null) return { deleted, invalid, complete: false, error: "read_failed" };
    if (due.length === 0) return { deleted, invalid, complete: true, error: null };

    const deletable = due.filter(isDeletable);
    invalid += due.length - deletable.length;
    if (deletable.length === 0) continue;

    if (!(await store.removeFiles(deletable.map((proof) => proof.path)))) {
      return { deleted, invalid, complete: false, error: "remove_failed" };
    }
    const rows = await store.deleteProofRows(deletable.map((proof) => proof.id));
    if (rows === null) return { deleted, invalid, complete: false, error: "delete_failed" };
    // The database said these were due and then deleted none of them: asking again would loop.
    if (rows === 0) return { deleted, invalid, complete: false, error: "no_progress" };
    deleted += rows;
  }
  return { deleted, invalid, complete: false, error: null };
}

/** Reads the rows of `retention_due_proofs`. Null when any row is not a proof: nothing is deleted on a bad answer. */
export function readDueProofs(rows: unknown): DueProof[] | null {
  if (!Array.isArray(rows)) return null;
  const proofs: DueProof[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const {
      proof_id: id,
      proof_event: eventId,
      proof_order: orderId,
      proof_path: path,
    } = row as Record<string, unknown>;
    if (typeof id !== "string" || typeof eventId !== "string" || typeof orderId !== "string") return null;
    if (typeof path !== "string" || path === "") return null;
    proofs.push({ id, eventId, orderId, path });
  }
  return proofs;
}

const isCount = (count: unknown): count is number =>
  typeof count === "number" && Number.isSafeInteger(count) && count >= 0;

export type RetentionCounts = {
  ipsCleared: number;
  linkAttemptsDeleted: number;
  ordersAnonymized: number;
};

/** Reads the answer of `apply_data_retention`: three counts, or null when it is not that. */
export function readRetentionCounts(value: unknown): RetentionCounts | null {
  if (typeof value !== "object" || value === null) return null;
  const {
    ips_cleared: ips,
    link_attempts_deleted: attempts,
    orders_anonymized: orders,
  } = value as Record<string, unknown>;
  if (!isCount(ips) || !isCount(attempts) || !isCount(orders)) return null;
  return { ipsCleared: ips, linkAttemptsDeleted: attempts, ordersAnonymized: orders };
}

export type RetentionPreview = {
  proofsDue: number;
  ipsToClear: number;
  linkAttemptsToDelete: number;
  ordersToAnonymize: number;
};

/** Reads the answer of `preview_data_retention`: four counts, or null when it is not that. */
export function readRetentionPreview(value: unknown): RetentionPreview | null {
  if (typeof value !== "object" || value === null) return null;
  const {
    proofs_due: proofs,
    ips_to_clear: ips,
    link_attempts_to_delete: attempts,
    orders_to_anonymize: orders,
  } = value as Record<string, unknown>;
  if (!isCount(proofs) || !isCount(ips) || !isCount(attempts) || !isCount(orders)) return null;
  return { proofsDue: proofs, ipsToClear: ips, linkAttemptsToDelete: attempts, ordersToAnonymize: orders };
}
