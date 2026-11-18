// Keeps the ticket page's reads and the database from drifting apart (step 2.7).
//
// The page at src/app/[locale]/ticket/[token]/page.tsx reads its row through PostgREST with the
// event, the type and the order embedded, and PostgREST resolves every embed through a foreign
// key between the two tables. Schema v0 gave tickets its three composite keys (order, order_item,
// ticket_type — each (id, event_id)) and forgot the direct one to events, and the page answered
// its read-error sentence for a ticket that existed until the hand test caught it. This pins the
// four keys the page's selects resolve through, as plain text, the way email-log-sql.test.ts pins
// log_email. It runs no SQL: what the keys do is the database's own business (npm run db:test).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SCHEMA_V0 = "supabase/migrations/20261110120000_schema_v0.sql";
const TICKET_EVENT_FKEY = "supabase/migrations/20261124120000_ticket_event_fkey.sql";

const read = (file: string): string =>
  readFileSync(resolve(process.cwd(), file), "utf8").replace(/\s+/g, " ");

describe("the foreign keys the ticket page's embeds resolve through", () => {
  it("tickets point at their event (the key schema v0 forgot)", () => {
    expect(read(TICKET_EVENT_FKEY)).toContain(
      "foreign key (event_id) references public.events (id) on delete restrict",
    );
  });

  it("the page's own select names the event, the type and the order — the three embeds", () => {
    const page = read("src/app/[locale]/ticket/[token]/page.tsx");
    expect(page).toContain("events ( id, title, starts_at, ends_at, timezone, venue_name, address )");
    expect(page).toContain("ticket_types ( name, perk_label )");
    expect(page).toContain("orders ( reference )");
  });

  it("schema v0 keeps the three composite keys those embeds (and the e-mail's) resolve through", () => {
    const schema = read(SCHEMA_V0);
    expect(schema).toContain(
      "foreign key (order_id, event_id) references public.orders (id, event_id) on delete restrict",
    );
    expect(schema).toContain(
      "foreign key (order_item_id, event_id) references public.order_items (id, event_id) on delete restrict",
    );
    expect(schema).toContain(
      "foreign key (ticket_type_id, event_id) references public.ticket_types (id, event_id) on delete restrict",
    );
  });
});
