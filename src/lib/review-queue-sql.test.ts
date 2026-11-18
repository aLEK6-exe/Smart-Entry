// Keeps the queue's read and the database's columns from drifting apart (step 2.5, Part 3).
//
// The loader embeds payment_proofs with its clock column, and the first draft of the queue called
// that column created_at — the ORDERS' clock's name. PostgREST refuses an unknown column with an
// error, so the queue would have answered "we could not load the orders" forever, on every event,
// with every row perfectly fine behind it. The hand test caught it; this keeps it caught: the
// embed must use the column the schema actually has. It runs no SQL — the same text-pinner shape
// as review-orders-sql.test.ts.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const LOADER =
  "src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/orders/load-review-orders.ts";
const SCHEMA = "supabase/migrations/20261110120000_schema_v0.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

describe("the queue's read and the schema's columns", () => {
  const loader = read(LOADER);
  const schema = read(SCHEMA);

  it("payment_proofs' clock is uploaded_at in the schema, and the embed reads exactly that", () => {
    expect(schema).toContain("uploaded_at timestamptz not null default now()");
    const embed = loader.match(/payment_proofs \( ([^)]+) \)/)?.[1];
    expect(embed).toBeDefined();
    expect(embed).toContain("uploaded_at");
    expect(embed).not.toContain("created_at");
  });

  it("the orders' own read keeps created_at, the column the orders table has", () => {
    expect(schema).toMatch(/create table public\.orders[\s\S]*?created_at timestamptz/);
    expect(loader).toContain("created_at, expires_at");
  });
});
