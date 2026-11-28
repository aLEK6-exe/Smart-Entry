// Data retention, the app's half (NFR-07; privacy policy §7).
//
// The database decides WHAT is due and does everything that is plain SQL, on its own daily
// schedule (supabase/migrations/20261219120000_data_retention.sql: its header is the spec).
// One thing SQL must not do is delete a file from storage, and a payment proof is a file. So
// the server does that part: it asks the database which proofs are due, removes those files
// through the Storage API, and only then asks the database to delete their rows. This file is
// the order of those steps, with the database and the storage passed in, so it can be tested
// without either. The endpoint that runs it is POST /api/cron/retention.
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

export type DueProof = { id: string; path: string };

/** The three things the proof clean-up needs done for it. Each answers null (or false) on failure. */
export type ProofStore = {
  /** The oldest proofs whose event ended long enough ago, at most `limit`. */
  dueProofs(limit: number): Promise<DueProof[] | null>;
  /** Removes the files. Removing a file that is already gone counts as success. */
  removeFiles(paths: string[]): Promise<boolean>;
  /** Deletes the rows and answers how many went. */
  deleteProofRows(ids: string[]): Promise<number | null>;
};

export type ProofPurgeError = "read_failed" | "remove_failed" | "delete_failed" | "no_progress";

export type ProofPurge = {
  /** Proof rows deleted, their files with them. */
  deleted: number;
  /** False when the run stopped with proofs still due: an error, or the batch limit. */
  complete: boolean;
  error: ProofPurgeError | null;
};

export const PROOF_BATCH_SIZE = 200;
export const PROOF_MAX_BATCHES = 20;

/**
 * Deletes the proofs that are due, a batch at a time: files first, rows second. If a batch's
 * files cannot be removed its rows are kept, so the next run finds them again; if the files go
 * and the rows do not, the next run removes nothing (the files are already gone) and deletes
 * the rows. A run never leaves a row pointing at a file it deleted and then forgot about.
 *
 * It stops at the first failure, and after `maxBatches` batches, so one call is bounded.
 */
export async function purgeDueProofs(
  store: ProofStore,
  { batchSize = PROOF_BATCH_SIZE, maxBatches = PROOF_MAX_BATCHES } = {},
): Promise<ProofPurge> {
  let deleted = 0;
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const due = await store.dueProofs(batchSize);
    if (due === null) return { deleted, complete: false, error: "read_failed" };
    if (due.length === 0) return { deleted, complete: true, error: null };

    if (!(await store.removeFiles(due.map((proof) => proof.path)))) {
      return { deleted, complete: false, error: "remove_failed" };
    }
    const rows = await store.deleteProofRows(due.map((proof) => proof.id));
    if (rows === null) return { deleted, complete: false, error: "delete_failed" };
    // The database said these were due and then deleted none of them: asking again would loop.
    if (rows === 0) return { deleted, complete: false, error: "no_progress" };
    deleted += rows;
  }
  return { deleted, complete: false, error: null };
}

/** Reads one row of `retention_due_proofs`. Anything that is not a proof is dropped. */
export function readDueProofs(rows: unknown): DueProof[] | null {
  if (!Array.isArray(rows)) return null;
  const proofs: DueProof[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const { proof_id: id, proof_path: path } = row as Record<string, unknown>;
    if (typeof id !== "string" || typeof path !== "string" || path === "") return null;
    proofs.push({ id, path });
  }
  return proofs;
}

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
  const isCount = (count: unknown): count is number =>
    typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
  if (!isCount(ips) || !isCount(attempts) || !isCount(orders)) return null;
  return { ipsCleared: ips, linkAttemptsDeleted: attempts, ordersAnonymized: orders };
}
