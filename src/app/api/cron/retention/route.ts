import {
  checkCronAuth,
  purgeDueProofs,
  readDueProofs,
  readRetentionCounts,
  type ProofStore,
} from "@/lib/data-retention";
import { PROOF_BUCKET } from "@/lib/payment-proof";
import { createSecretClient } from "@/lib/supabase/secret";

// POST /api/cron/retention — the daily data-retention run (NFR-07; privacy policy §7).
//
// Called by a timer on the server, never by a browser: it carries
// `Authorization: Bearer <CRON_SECRET>` and is refused without it (401), and with no secret
// configured it is closed to everyone (503). docs/ops/data-retention.md says how to schedule it.
//
// What it does, in order:
//   1. Payment proofs whose event ended 90 days ago: the FILES are removed from private storage
//      and then their rows are deleted (src/lib/data-retention.ts holds the order of the steps;
//      the database decides which proofs are due). This is the part only the server can do:
//      SQL must not delete storage files.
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
export async function POST(request: Request): Promise<Response> {
  const auth = checkCronAuth(request.headers.get("authorization"), process.env.CRON_SECRET);
  if (auth === "not_configured") {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  if (auth === "refused") {
    return Response.json({ error: "not_authorized" }, { status: 401 });
  }

  const supabase = createSecretClient();

  const store: ProofStore = {
    async dueProofs(limit) {
      const { data, error } = await supabase.rpc("retention_due_proofs", { p_limit: limit });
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

  const proofs = await purgeDueProofs(store);

  const { data, error } = await supabase.rpc("apply_data_retention");
  const counts = error ? null : readRetentionCounts(data);

  const body = {
    proofs_deleted: proofs.deleted,
    proofs_complete: proofs.complete,
    ips_cleared: counts?.ipsCleared ?? null,
    link_attempts_deleted: counts?.linkAttemptsDeleted ?? null,
    orders_anonymized: counts?.ordersAnonymized ?? null,
  };
  const failure = proofs.error ?? (counts === null ? "retention_failed" : null);
  if (failure !== null) {
    return Response.json({ error: failure, ...body }, { status: 500, headers: { "cache-control": "no-store" } });
  }
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
