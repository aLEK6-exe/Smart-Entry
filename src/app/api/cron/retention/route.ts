import {
  checkCronAuth,
  purgeDueProofs,
  readDueProofs,
  readRetentionCounts,
  readRetentionPreview,
  type DueProof,
  type ProofStore,
} from "@/lib/data-retention";
import { isProofPath, PROOF_BUCKET } from "@/lib/payment-proof";
import { createSecretClient } from "@/lib/supabase/secret";

// /api/cron/retention — the daily data-retention run (NFR-07; privacy policy §7).
//
// Called by a timer on the server, never by a browser: it carries
// `Authorization: Bearer <CRON_SECRET>` and is refused without it (401), and with no secret
// configured it is closed to everyone (503). docs/ops/data-retention.md says how to schedule it.
//
//   GET  is a PREVIEW: how many rows a run would touch. It deletes and changes nothing.
//   POST is the run.
//
// What a run does, in order:
//   1. Payment proofs that are due (their event ended, and they were uploaded, 90 days ago):
//      the FILES are removed from private storage and then their rows are deleted
//      (src/lib/data-retention.ts holds the order of the steps; the database decides which
//      proofs are due). This is the part only the server can do: SQL must not delete storage
//      files. A file is removed ONLY when its path is `{event}/{order}/{file}` for the very
//      event and order the database names (isProofPath): a row with any other path is left
//      alone, file and row, counted, and the run answers 500 so somebody looks at it.
//   2. public.apply_data_retention(): the pure SQL part (old IP addresses, old link attempts,
//      the buyers of events that ended 24 months ago). The database also runs it on its own
//      schedule; calling it here as well is harmless (it is idempotent) and puts its counts in
//      this answer.
//
// It uses the secret-key client: there is no signed-in person, the doors are granted to
// service_role only, and the proofs bucket is private.
//
// The answer is the counts, as JSON. A failure answers 500 WITH the counts of what was done
// before it: a run that deleted 400 proofs and then lost the database is not "nothing happened".
// Safe to call again at any time: everything it does is "delete what is due".

const NO_STORE = { "cache-control": "no-store" };

/** How many of the due proofs a preview looks at for a bad path (one read, not the whole list). */
const PREVIEW_PATH_SAMPLE = 1000;

const isDeletable = (proof: DueProof): boolean => isProofPath(proof.eventId, proof.orderId, proof.path);

function refuse(request: Request): Response | null {
  const auth = checkCronAuth(request.headers.get("authorization"), process.env.CRON_SECRET);
  if (auth === "not_configured") return Response.json({ error: "not_configured" }, { status: 503 });
  if (auth === "refused") return Response.json({ error: "not_authorized" }, { status: 401 });
  return null;
}

export async function GET(request: Request): Promise<Response> {
  const refused = refuse(request);
  if (refused) return refused;

  const supabase = createSecretClient();
  const [counts, sample] = await Promise.all([
    supabase.rpc("preview_data_retention"),
    supabase.rpc("retention_due_proofs", { p_limit: PREVIEW_PATH_SAMPLE, p_offset: 0 }),
  ]);
  const preview = counts.error ? null : readRetentionPreview(counts.data);
  const proofs = sample.error ? null : readDueProofs(sample.data);
  if (preview === null || proofs === null) {
    return Response.json({ error: "preview_failed" }, { status: 500, headers: NO_STORE });
  }

  return Response.json(
    {
      preview: true,
      proofs_due: preview.proofsDue,
      // Of the first proofs due (up to the sample), how many a run would refuse to delete.
      proofs_invalid: proofs.filter((proof) => !isDeletable(proof)).length,
      proofs_checked: proofs.length,
      ips_to_clear: preview.ipsToClear,
      link_attempts_to_delete: preview.linkAttemptsToDelete,
      orders_to_anonymize: preview.ordersToAnonymize,
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request): Promise<Response> {
  const refused = refuse(request);
  if (refused) return refused;

  const supabase = createSecretClient();

  const store: ProofStore = {
    async dueProofs(limit, offset) {
      const { data, error } = await supabase.rpc("retention_due_proofs", { p_limit: limit, p_offset: offset });
      return error ? null : readDueProofs(data);
    },
    async removeFiles(paths) {
      const { error } = await supabase.storage.from(PROOF_BUCKET).remove(paths);
      return error === null;
    },
    async deleteProofRows(ids) {
      const { data, error } = await supabase.rpc("retention_delete_proofs", { p_ids: ids });
      return error || typeof data !== "number" ? null : data;
    },
  };

  const proofs = await purgeDueProofs(store, { isDeletable });

  const { data, error } = await supabase.rpc("apply_data_retention");
  const counts = error ? null : readRetentionCounts(data);

  const body = {
    proofs_deleted: proofs.deleted,
    proofs_invalid: proofs.invalid,
    proofs_complete: proofs.complete,
    ips_cleared: counts?.ipsCleared ?? null,
    link_attempts_deleted: counts?.linkAttemptsDeleted ?? null,
    orders_anonymized: counts?.ordersAnonymized ?? null,
  };
  const failure =
    proofs.error ?? (counts === null ? "retention_failed" : proofs.invalid > 0 ? "invalid_paths" : null);
  if (failure !== null) {
    return Response.json({ error: failure, ...body }, { status: 500, headers: NO_STORE });
  }
  return Response.json(body, { headers: NO_STORE });
}
