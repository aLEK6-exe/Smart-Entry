import { describe, expect, it } from "vitest";
import {
  mapCompError,
  readCompOrderResult,
  readCompSource,
  type CompError,
} from "./comp-order";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const EVENT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("readCompSource", () => {
  it("reads the two words of the select, and refuses everything else", () => {
    expect(readCompSource("comp")).toBe("comp");
    expect(readCompSource("cash")).toBe("cash");
    // The door's enum has a third word ('buyer') that no select ever sends: the form's reader
    // refuses it here, with the word the door itself would raise.
    expect(readCompSource("buyer")).toBeNull();
    expect(readCompSource("COMP")).toBeNull();
    expect(readCompSource("")).toBeNull();
    expect(readCompSource(null)).toBeNull();
    expect(readCompSource(undefined)).toBeNull();
    expect(readCompSource(3)).toBeNull();
    expect(readCompSource({ source: "comp" })).toBeNull();
  });
});

describe("mapCompError", () => {
  it("reports a promoter who became unavailable before cash approval", () => {
    expect(mapCompError({ message: "rrpp_not_available", code: "22023" })).toBe("rrpp_not_available");
  });

  it("maps the door's own words", () => {
    expect(mapCompError({ message: "source_invalid" })).toBe("source_invalid");
    // kid_invalid is a server misconfiguration, never the organizer's mistake: the reviews'
    // rule for the same word, reached without a 22023 catch-all.
    expect(mapCompError({ message: "kid_invalid", code: "22023" })).toBe("generic");
    expect(mapCompError({ code: "42501", message: "permission denied for function create_comp_cash_order" })).toBe(
      "comp_not_allowed",
    );
    expect(mapCompError({ code: "28000", message: null })).toBe("comp_not_allowed");
    expect(mapCompError({ message: "not allowed" })).toBe("comp_not_allowed");
    expect(mapCompError({ message: "not authenticated" })).toBe("comp_not_allowed");
  });

  it("maps create_order's words through checkout's own map, one voice for the same rules", () => {
    const words: [string, CompError][] = [
      ["buyer_name_invalid", "buyer_name_invalid"],
      ["buyer_email_invalid", "buyer_email_invalid"],
      ["buyer_phone_invalid", "buyer_phone_invalid"],
      ["buyer_id_number_invalid", "buyer_id_number_invalid"],
      ["items_invalid", "items_invalid"],
      ["duplicate_ticket_type", "duplicate_ticket_type"],
      ["too_many_entries", "too_many_entries"],
      ["event_not_on_sale", "event_not_on_sale"],
      ["ticket_type_not_available", "ticket_type_not_available"],
      ["window_not_open", "window_not_open"],
      ["sold_out", "sold_out"],
      ["names_invalid", "names_invalid"],
      ["names_required", "names_required"],
      ["delivery_mode_not_allowed", "delivery_mode_not_allowed"],
    ];
    for (const [word, key] of words) {
      expect(mapCompError({ message: word })).toBe(key);
    }
    expect(mapCompError({ code: "23505", message: "duplicate key" })).toBe("reference_collision");
  });

  it("says generic for anything it does not know", () => {
    expect(mapCompError({ message: null })).toBe("generic");
    expect(mapCompError({ code: "22P02", message: "invalid input value for enum order_source: tips" })).toBe("generic");
    expect(mapCompError({ message: "something else entirely" })).toBe("generic");
  });
});

describe("readCompOrderResult", () => {
  const answer = {
    id: ID,
    event_id: EVENT,
    reference: "JNXJHV6M",
    status: "approved",
    total_minor: 150000,
    currency: "PYG",
    tickets_issued: 3,
  };

  it("reads the door's whole answer", () => {
    expect(readCompOrderResult(answer)).toEqual({
      id: ID,
      eventId: EVENT,
      reference: "JNXJHV6M",
      status: "approved",
      totalMinor: 150000,
      currency: "PYG",
      ticketsIssued: 3,
    });
  });

  it("refuses a wrong uuid on either id", () => {
    expect(readCompOrderResult({ ...answer, id: "not-a-uuid" })).toBeNull();
    expect(readCompOrderResult({ ...answer, event_id: "also-not-a-uuid" })).toBeNull();
    expect(readCompOrderResult({ ...answer, id: ID.toUpperCase() })).not.toBeNull();
  });

  it("refuses a status this door never writes and shapes that are not rows", () => {
    expect(readCompOrderResult({ ...answer, status: "pending_payment" })).toBeNull();
    expect(readCompOrderResult({ ...answer, status: "voided" })).toBeNull();
    expect(readCompOrderResult(null)).toBeNull();
    expect(readCompOrderResult("approved")).toBeNull();
    expect(readCompOrderResult({})).toBeNull();
  });

  it("refuses amounts, currencies, references and counts it cannot vouch for", () => {
    expect(readCompOrderResult({ ...answer, total_minor: -1 })).toBeNull();
    expect(readCompOrderResult({ ...answer, total_minor: 1.5 })).toBeNull();
    expect(readCompOrderResult({ ...answer, total_minor: "150000" })).toBeNull();
    expect(readCompOrderResult({ ...answer, currency: "pyg" })).toBeNull();
    expect(readCompOrderResult({ ...answer, currency: "GUARANI" })).toBeNull();
    expect(readCompOrderResult({ ...answer, reference: "" })).toBeNull();
    expect(readCompOrderResult({ ...answer, reference: "two\nlines" })).toBeNull();
    expect(readCompOrderResult({ ...answer, tickets_issued: 0 })).not.toBeNull();
    expect(readCompOrderResult({ ...answer, tickets_issued: -1 })).toBeNull();
    expect(readCompOrderResult({ ...answer, tickets_issued: "3" })).toBeNull();
    expect(readCompOrderResult({ ...answer, tickets_issued: null })).toBeNull();
  });
});
