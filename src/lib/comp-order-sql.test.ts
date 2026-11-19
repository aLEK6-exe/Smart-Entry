// Keeps the comp/cash door's app side and the database from drifting apart (step 2.9, Part 4).
//
// comp-order.ts repeats four things the database decides: what create_comp_cash_order raises
// (mapCompError), the two words the source select may send (readCompSource), the shape of what
// it returns (readCompOrderResult), and who may call it (the grants). This reads the Part 1
// migration as plain text and checks them against the helpers, the way hold-doors-sql.test.ts
// pins the hold doors. The create_order words the door inherits are checkout's own map's
// business (comp-order.test.ts pins the delegation word for word); the core call the door makes
// is Part 3's pinner's (open-order-limits-sql.test.ts pins the (null, false) — no limits). It
// runs no SQL: what the door actually does is covered by supabase/tests/database
// (npm run db:test, comp_cash.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { mapCompError, readCompOrderResult, readCompSource } from "./comp-order";

const MIGRATION = "supabase/migrations/20261127120000_comp_cash_orders.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

describe("create_comp_cash_order and comp-order.ts", () => {
  const sql = read(MIGRATION);
  // The file also re-creates approve_order (the extraction's twin), so the door's own body is
  // what the message census counts — approve_order's words are the reviews' pinner's.
  const doorBody = sql.slice(sql.indexOf("create function public.create_comp_cash_order"));

  it("the door's own words, with the SQLSTATEs the header names", () => {
    expect(doorBody).toContain("raise exception 'not authenticated' using errcode = '28000'");
    expect(doorBody).toContain("raise exception 'not allowed' using errcode = '42501'");
    expect(doorBody).toContain("raise exception 'source_invalid' using errcode = '22023'");
    expect(doorBody).toContain("raise exception 'kid_invalid' using errcode = '22023'");
  });

  it("raises no message of its own this list does not know", () => {
    const found = new Set([...doorBody.matchAll(/raise exception '([^']+)'/g)].map((match) => match[1] ?? ""));
    expect([...found]).toEqual(
      expect.arrayContaining(["not authenticated", "not allowed", "source_invalid", "kid_invalid"]),
    );
    expect(found.size).toBe(4);
  });

  it("source is exactly the enum's two organizer words, and the select's reader agrees", () => {
    expect(doorBody).toContain("if p_source is distinct from 'comp' and p_source is distinct from 'cash' then");
    expect(readCompSource("comp")).toBe("comp");
    expect(readCompSource("cash")).toBe("cash");
    expect(readCompSource("buyer")).toBeNull();
    expect(readCompSource(null)).toBeNull();
  });

  it("the kid rule is approve_order's own (1..255), before the first write", () => {
    expect(doorBody).toContain("if p_kid is null or p_kid not between 1 and 255 then");
    // The comment that pins the order of the rules: the create_order call is the first write.
    expect(doorBody).toContain("a refused source or kid leaves nothing behind");
  });

  it("mapCompError turns the door's own words into the organizer's messages", () => {
    expect(mapCompError({ message: "source_invalid" })).toBe("source_invalid");
    expect(mapCompError({ message: "kid_invalid" })).toBe("generic");
    expect(mapCompError({ code: "42501", message: "permission denied for function create_comp_cash_order" })).toBe(
      "comp_not_allowed",
    );
    expect(mapCompError({ code: "28000", message: null })).toBe("comp_not_allowed");
  });

  it("returns the seven members the confirmation and the copy read, and nothing else", () => {
    expect(doorBody).toContain("'id', v_id,");
    expect(doorBody).toContain("'event_id', p_event,");
    expect(doorBody).toContain("'reference', v_result ->> 'reference',");
    expect(doorBody).toContain("'status', 'approved',");
    expect(doorBody).toContain("'total_minor', (v_result ->> 'total_minor')::bigint,");
    expect(doorBody).toContain("'currency', v_result ->> 'currency',");
    expect(doorBody).toContain("'tickets_issued', v_tickets");
    expect(readCompOrderResult(null)).toBeNull();
  });

  it("comp does not zero the total, and the audit row says 'approved' with the source", () => {
    expect(doorBody).toContain("|| jsonb_build_object('source', p_source)");
    expect(doorBody).toContain("'order.approved', 'order', v_id");
    // The header's rule in the body's own words: the prices are never rewritten by this door.
    expect(doorBody).not.toContain("total_minor =");
  });

  it("the door writes no e-mail rows of its own — Part 4's action sends and logs", () => {
    // The header explains the rule in prose (and names log_email's writer); the body is pinned:
    // no insert into the e-mail log, no call to its writer.
    expect(doorBody).not.toContain("insert into public.email_log");
    expect(doorBody).not.toContain("log_email");
    expect(doorBody).not.toContain("sendmail");
  });

  it("grants the door to the signed-in organizer and nobody else", () => {
    const grants =
      "revoke execute on function public.create_comp_cash_order(uuid, public.order_source, text, text, text, text, jsonb, smallint) from public, anon;\ngrant execute on function public.create_comp_cash_order(uuid, public.order_source, text, text, text, text, jsonb, smallint) to authenticated;";
    expect(sql).toContain(grants);
    expect(sql).not.toContain(
      "grant execute on function public.create_comp_cash_order(uuid, public.order_source, text, text, text, text, jsonb, smallint) to service_role",
    );
  });

  it("readCompOrderResult reads the door's answer with the buyer form's scepticism", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const event = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    expect(
      readCompOrderResult({
        id,
        event_id: event,
        reference: "JNXJHV6M",
        status: "approved",
        total_minor: 150000,
        currency: "PYG",
        tickets_issued: 3,
      }),
    ).toEqual({
      id,
      eventId: event,
      reference: "JNXJHV6M",
      status: "approved",
      totalMinor: 150000,
      currency: "PYG",
      ticketsIssued: 3,
    });
    // The door only ever writes 'approved': any other word is a drifted shape, refused whole.
    expect(
      readCompOrderResult({
        id,
        event_id: event,
        reference: "JNXJHV6M",
        status: "pending_payment",
        total_minor: 150000,
        currency: "PYG",
        tickets_issued: 3,
      }),
    ).toBeNull();
  });
});
