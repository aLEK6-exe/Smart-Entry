// Keeps the proof helpers and the database from drifting apart (step 2.3).
//
// payment-proof.ts repeats four things the database decides: the bucket's size limit and file
// types (schema v0), the shape of a proof object name, the statuses of an order that accepts a
// proof, and the messages attach_payment_proof raises. This reads the two migrations as plain
// text and checks them against the helpers. It runs no SQL: what the function and the policies do
// is covered by supabase/tests/database (npm run db:test, attach_payment_proof.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { mapProofError, PROOF_MAX_BYTES, PROOF_MIME, PROOF_KINDS, proofObjectName } from "./payment-proof";

const SCHEMA_MIGRATION = "supabase/migrations/20261110120000_schema_v0.sql";
const ATTACH_MIGRATION = "supabase/migrations/20261118120000_attach_payment_proof.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

describe("the payment-proofs bucket and payment-proof.ts", () => {
  const sql = flat(read(SCHEMA_MIGRATION));

  it("has the same name, size limit and file types", () => {
    const mimes = PROOF_KINDS.map((kind) => `'${PROOF_MIME[kind]}'`).join(", ");
    expect(sql).toContain(
      `values ('payment-proofs', 'payment-proofs', false, ${PROOF_MAX_BYTES}, array[${mimes}])`,
    );
  });

  it("is private, because a proof is a screenshot of somebody's bank transfer", () => {
    expect(sql).toContain(`'payment-proofs', 'payment-proofs', false,`);
  });
});

describe("attach_payment_proof and mapProofError", () => {
  const sql = read(ATTACH_MIGRATION);

  const raised: [string, string][] = [
    ["mime_invalid", "22023"],
    ["size_invalid", "22023"],
    ["hash_invalid", "22023"],
    ["storage_path_invalid", "22023"],
    ["order_not_found", "P0002"],
    ["order_closed", "55000"],
    ["hold_expired", "22023"],
    ["storage_path_taken", "23505"],
  ];

  it.each(raised)("raises %s with SQLSTATE %s", (message, code) => {
    expect(sql).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("raises no message this list does not know", () => {
    const found = new Set([...sql.matchAll(/raise exception '([^']+)'/g)].map((match) => match[1] ?? ""));
    const known = new Set(raised.map(([message]) => message));
    expect([...found].filter((message) => !known.has(message))).toEqual([]);
  });

  it.each(raised)("mapProofError turns %s [%s] into the buyer's message", (message, code) => {
    expect(mapProofError({ message, code })).toBe(message);
  });

  it("accepts only the orders that take a proof: the first upload, the correction, the re-upload", () => {
    expect(flat(sql)).toContain("v_status not in ('pending_payment', 'proof_submitted', 'rejected')");
  });

  it("refuses a size over the same limit the bucket and the helper pin", () => {
    expect(flat(sql)).toContain(`not between 1 and ${PROOF_MAX_BYTES}`);
  });

  it("checks the path's segments and extension with the pattern the helper mirrors", () => {
    const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    const extensions = "(jpg|png|webp|pdf)";
    expect(sql).toContain(`'${uuid}'`);
    expect(sql).toContain(`'\\.${extensions}$'`);
    // The same pattern, run in JavaScript, accepts every name the helper builds.
    const pattern = new RegExp(`^${uuid}/${uuid}/${uuid}\\.${extensions}$`);
    const event = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const order = "123e4567-e89b-42d3-a456-426614174000";
    const file = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    for (const kind of PROOF_KINDS) {
      expect(pattern.test(proofObjectName(event, order, kind, file))).toBe(true);
    }
  });
});
