import { createHash, timingSafeEqual } from "node:crypto";
import { isUuid } from "@/lib/encoding";
import { isProofPath, PROOF_BUCKET } from "@/lib/payment-proof";
import { createSecretClient } from "@/lib/supabase/secret";

const BATCH_SIZE = 50;

type Proof = {
  proof_id: string;
  event_id: string;
  order_id: string;
  storage_path: string;
};

function reply(body: object, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

async function run(request: Request, apply: boolean): Promise<Response> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return reply({ error: "retention_disabled" }, 503);
  const authorization = request.headers.get("authorization");
  if (!authorization || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
    return reply({ error: "not_authenticated" }, 401);
  }

  const configuredDays = process.env.PAYMENT_PROOF_RETENTION_DAYS?.trim() || "90";
  const days = Number(configuredDays);
  if (!/^\d{1,5}$/.test(configuredDays) || days > 36500) {
    return reply({ error: "invalid_retention_days" }, 503);
  }

  try {
    const supabase = createSecretClient();
    const { data, error } = await supabase.rpc("payment_proof_retention_batch", {
      p_days: days, p_apply: apply,
    });
    if (error || !Array.isArray(data)) return reply({ error: "retention_batch_failed" }, 503);

    const candidates: Proof[] = data;
    const valid = candidates.filter(({ proof_id, event_id, order_id, storage_path }) =>
      typeof proof_id === "string" && isUuid(proof_id)
      && typeof event_id === "string" && typeof order_id === "string"
      && isProofPath(event_id, order_id, storage_path),
    );
    const counts = {
      candidates: candidates.length,
      invalid: candidates.length - valid.length,
      batchFull: candidates.length === BATCH_SIZE,
    };
    if (!apply) return reply(counts);

    if (valid.length === 0) return reply({ ...counts, removed: 0 }, counts.invalid ? 500 : 200);

    // A missing object is a valid retry result after a prior Storage deletion.
    const { error: storageError } = await supabase.storage.from(PROOF_BUCKET).remove(
      valid.map(({ storage_path }) => storage_path),
    );
    if (storageError) return reply({ error: "retention_storage_failed", ...counts }, 503);

    const { data: removed, error: finishError } = await supabase.rpc("finish_payment_proof_retention", {
      p_proofs: valid.map(({ proof_id }) => proof_id),
    });
    if (finishError || !Number.isInteger(removed)) {
      return reply({ error: "retention_finish_failed", ...counts }, 503);
    }
    return reply({ ...counts, removed }, counts.invalid ? 500 : 200);
  } catch {
    return reply({ error: "retention_failed" }, 503);
  }
}

export function GET(request: Request): Promise<Response> {
  return run(request, false);
}

export function POST(request: Request): Promise<Response> {
  return run(request, true);
}
