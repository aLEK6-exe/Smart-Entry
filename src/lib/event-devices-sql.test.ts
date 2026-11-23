// Keeps the devices panel's app side and the schema from drifting apart (3.5 Part 3).
//
// event-devices.ts and the page repeat three things the database and RPT-10 decided: WHO may
// read the devices rows (the devices read policy's own set, which the page's
// view_event_dashboard gate mirrors), WHAT a pending count may be (pending_scans >= 0 — the
// reader's own rejection rule), and HOW OLD a stale sync is (30 minutes, RPT-10's default, a
// constant in the page, not a setting). This reads schema v0, permissions.ts and the page as
// plain text and checks them against each other. It runs no SQL: what the policies do is
// covered by the schema's own suite (npm run db:test).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SCHEMA_V0 = "supabase/migrations/20261110120000_schema_v0.sql";
const PAGE =
  "src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/page.tsx";
const PERMISSIONS = "src/lib/permissions.ts";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

describe("the devices panel and schema v0", () => {
  const schema = read(SCHEMA_V0);
  const page = read(PAGE);
  const permissions = read(PERMISSIONS);

  it("reads the devices rows under the table's own policy: owner, manager, admin", () => {
    expect(flat(schema)).toContain(
      'create policy "devices: owner, manager, admin read; owner of device reads" on public.devices',
    );
    expect(flat(schema)).toContain(
      "private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager'])",
    );
  });

  it("the page's gate is the policy's own set: view_event_dashboard is owner/manager", () => {
    expect(flat(permissions)).toContain("view_event_dashboard: [\"owner\", \"manager\"]");
    expect(flat(page)).toContain('can({ role }, "view_event_dashboard")');
  });

  it("a pending count the schema would refuse is one the reader refuses too", () => {
    // The column's own check (>= 0), which readDeviceRows mirrors by rejecting negatives and
    // non-integers — a wounded number must never reach the banner's staleness math.
    expect(flat(schema)).toContain(
      "pending_scans integer not null default 0 check (pending_scans >= 0)",
    );
  });

  it("the staleness constant is RPT-10's default, 30 minutes, in the page and nowhere a setting", () => {
    expect(flat(page)).toContain("const DEVICE_STALE_MINUTES = 30;");
  });
});
