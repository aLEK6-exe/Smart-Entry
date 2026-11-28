// Keeps the app and the retention migration from drifting apart (step 6.3; NFR-07).
//
// Three things are spelled in both places and must agree: what the job writes in place of a
// buyer (the app's mail door refuses that address, and its readers need those shapes), the
// names and columns of the three functions the endpoint calls, and the keys of the job's
// answer. This reads the migration as plain text and pins them, the way
// order-holds-sql.test.ts pins the hold-expiry job. It runs no SQL: what the job does is
// npm run db:test's business (data_retention.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { ANONYMIZED_EMAIL, ANONYMIZED_TEXT, isUndeliverableAddress } from "./data-retention";
import { isEmailShape } from "./mail-message";

const MIGRATION = "supabase/migrations/20261219120000_data_retention.sql";

const read = (file: string): string =>
  readFileSync(resolve(process.cwd(), file), "utf8").replace(/\s+/g, " ");

describe("the data-retention migration", () => {
  const sql = read(MIGRATION);

  it("writes the placeholders the app knows", () => {
    expect(sql).toContain(`buyer_email = '${ANONYMIZED_EMAIL}'`);
    expect(sql).toContain(`buyer_name = '${ANONYMIZED_TEXT}'`);
    expect(sql).toContain(`buyer_phone = '${ANONYMIZED_TEXT}'`);
    expect(sql).toContain(`holder_name = '${ANONYMIZED_TEXT}'`);
  });

  it("the placeholder e-mail has the shape the readers accept, and the mail door refuses it", () => {
    expect(isEmailShape(ANONYMIZED_EMAIL)).toBe(true);
    expect(ANONYMIZED_EMAIL).toBe(ANONYMIZED_EMAIL.toLowerCase());
    expect(isUndeliverableAddress(ANONYMIZED_EMAIL)).toBe(true);
  });

  it("has the three doors the endpoint calls, with the columns it reads", () => {
    expect(sql).toContain("create function public.retention_due_proofs(p_limit integer default 200)");
    expect(sql).toContain("returns table (proof_id uuid, proof_path text)");
    expect(sql).toContain("create function public.retention_delete_proofs(p_ids uuid[]) returns integer");
    expect(sql).toContain("create function public.apply_data_retention() returns jsonb");
    for (const key of ["ips_cleared", "link_attempts_deleted", "orders_anonymized"]) {
      expect(sql).toContain(`'${key}'`);
    }
  });

  it("gives the doors to service_role only", () => {
    for (const signature of [
      "public.retention_due_proofs(integer)",
      "public.retention_delete_proofs(uuid[])",
      "public.apply_data_retention()",
    ]) {
      expect(sql).toContain(`revoke execute on function ${signature} from public, anon, authenticated`);
      expect(sql).toContain(`grant execute on function ${signature} to service_role`);
    }
  });

  it("re-checks that a proof is due before deleting its row", () => {
    const dueChecks = sql.match(/e\.ends_at <= now\(\) - private\.retention_window\('proofs'\)/g) ?? [];
    expect(dueChecks.length).toBe(2);
  });

  it("schedules the job once a day under its fixed name", () => {
    expect(sql).toContain("'smartentry-data-retention', '17 6 * * *', $$select public.apply_data_retention()$$");
  });
});
