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
// The follow-up that replaced the proofs' doors: the list gained the order, the event and an
// offset, the delete reads the same "due" rule, and a preview was added.
const PROOFS_MIGRATION = "supabase/migrations/20261220120000_data_retention_proofs.sql";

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

  it("has the job's door, with the keys the endpoint reads", () => {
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

  it("schedules the job once a day under its fixed name", () => {
    expect(sql).toContain("'smartentry-data-retention', '17 6 * * *', $$select public.apply_data_retention()$$");
  });
});

describe("the proofs follow-up migration", () => {
  const sql = read(PROOFS_MIGRATION);

  it("the list has the columns the endpoint reads, and takes an offset", () => {
    expect(sql).toContain(
      "create function public.retention_due_proofs(p_limit integer default 200, p_offset integer default 0)",
    );
    expect(sql).toContain("returns table (proof_id uuid, proof_event uuid, proof_order uuid, proof_path text)");
    expect(sql).toContain("order by p.uploaded_at, p.id");
  });

  it("a proof is due only when the event's end AND its own upload are old enough", () => {
    expect(sql).toContain(
      "select greatest(p_event_ends_at, p_uploaded_at) <= now() - private.retention_window('proofs')",
    );
  });

  it("the list, the delete and the preview all read that one rule", () => {
    const uses = sql.match(/private\.proof_retention_due\(e\.ends_at, p\.uploaded_at\)/g) ?? [];
    expect(uses.length).toBe(3);
  });

  it("the preview answers the four keys the endpoint reads", () => {
    expect(sql).toContain("create function public.preview_data_retention() returns jsonb");
    for (const key of ["proofs_due", "ips_to_clear", "link_attempts_to_delete", "orders_to_anonymize"]) {
      expect(sql).toContain(`'${key}'`);
    }
  });

  it("gives the new doors to service_role only", () => {
    for (const signature of ["public.retention_due_proofs(integer, integer)", "public.preview_data_retention()"]) {
      expect(sql).toContain(`revoke execute on function ${signature} from public, anon, authenticated`);
      expect(sql).toContain(`grant execute on function ${signature} to service_role`);
    }
  });
});
