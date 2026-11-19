import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  attributeOrderError,
  buyerIpFromForwardedFor,
  BUYER_EMAIL_MAX,
  BUYER_EMAIL_MIN,
  BUYER_ID_NUMBER_MAX,
  BUYER_NAME_MAX,
  BUYER_PHONE_DIGITS_MAX,
  BUYER_PHONE_DIGITS_MIN,
  BUYER_PHONE_MAX,
  checkoutErrorField,
  cleanBuyerForm,
  mapOrderError,
  orderItemsParam,
  preCheckLines,
  readBankRow,
  readCheckoutBankDetails,
  readCheckoutLines,
  readOrderResult,
  type CheckoutLine,
  type OrderError,
} from "./checkout";
import type { LineStructureInput } from "./ticket-structure";
import type { PublicTicketTypeView } from "./public-event";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A type the pre-checks can read, in the shape PublicTicketTypeView gives the page. */
function makeType(overrides: Partial<PublicTicketTypeView> & { id: string }): PublicTicketTypeView {
  return {
    name: "General",
    description: null,
    priceMinor: 50_000,
    quantity: 10,
    committed: 0,
    remaining: 10,
    saleStartsAt: null,
    saleEndsAt: null,
    minPerOrder: 1,
    maxPerOrder: 6,
    perkLabel: null,
    maxSelectable: 6,
    state: "on_sale",
    soldOut: false,
    ...overrides,
  };
}

const NOW = new Date("2026-11-17T20:00:00.000Z");

// Two type ids in ascending order, so the "which line is reported first" tests mean something.
const TYPE_A = "0a000000-0000-4000-8000-00000000000a";
const TYPE_B = "0b000000-0000-4000-8000-00000000000b";

const BUYER = { name: "Ana Ríos", email: "ana@example.com", phone: "+595 981 123 456", idNumber: "4213456" };

// ---------------------------------------------------------------------------
// The buyer rules mirror the migration
// ---------------------------------------------------------------------------

describe("buyer limits", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../../supabase/migrations/20261117130000_create_order.sql", import.meta.url)),
    "utf8",
  );

  it("match the checks create_order makes on the name, email, phone and id number", () => {
    expect(sql).toContain(`length(v_name) > ${BUYER_NAME_MAX}`);
    expect(sql).toContain(`length(v_email) not between ${BUYER_EMAIL_MIN} and ${BUYER_EMAIL_MAX}`);
    expect(sql).toContain(`length(v_phone) not between 5 and ${BUYER_PHONE_MAX}`);
    expect(sql).toContain(`^[0-9]{${BUYER_PHONE_DIGITS_MIN},${BUYER_PHONE_DIGITS_MAX}}$`);
    expect(sql).toContain(`length(v_id_number) > ${BUYER_ID_NUMBER_MAX}`);
  });
});

describe("cleanBuyerForm", () => {
  it("keeps a normal buyer exactly as typed, accents included", () => {
    expect(cleanBuyerForm(BUYER)).toEqual({ ok: true, values: BUYER });
  });

  it("trims the four btrim characters from both ends, and nothing else", () => {
    const values = cleanBuyerForm({ ...BUYER, name: " \t\r\nAna Ríos \t\r\n", idNumber: " 4213456 " });
    expect(values).toEqual({ ok: true, values: { ...BUYER, idNumber: "4213456" } });
  });

  it("lower-cases the email the way create_order does, and accepts it either way", () => {
    // Accented letters are not in the shape (the database's [a-z] is ASCII), so the test uses the
    // plain form with mixed case.
    const values = cleanBuyerForm({ ...BUYER, email: "  Ana.Rios@EXAMPLE.com.py " });
    expect(values).toEqual({ ok: true, values: { ...BUYER, email: "ana.rios@example.com.py" } });
  });

  it("refuses an empty, missing or non-string field with its own error and field", () => {
    expect(cleanBuyerForm({ ...BUYER, name: "   " })).toEqual({
      ok: false,
      error: "buyer_name_invalid",
      field: "name",
    });
    expect(cleanBuyerForm({ ...BUYER, name: undefined })).toEqual({
      ok: false,
      error: "buyer_name_invalid",
      field: "name",
    });
    expect(cleanBuyerForm({ ...BUYER, email: null })).toEqual({
      ok: false,
      error: "buyer_email_invalid",
      field: "email",
    });
  });

  it("reports the FIRST problem, in create_order's order: name, email, phone, id number", () => {
    const result = cleanBuyerForm({ ...BUYER, name: "", email: "nope", phone: "1", idNumber: "" });
    expect(result).toEqual({ ok: false, error: "buyer_name_invalid", field: "name" });
    const second = cleanBuyerForm({ ...BUYER, email: "nope", phone: "1" });
    expect(second).toEqual({ ok: false, error: "buyer_email_invalid", field: "email" });
  });

  it("accepts exactly the name bounds and refuses one outside", () => {
    expect(cleanBuyerForm({ ...BUYER, name: "a" })).toEqual({ ok: true, values: { ...BUYER, name: "a" } });
    const atMax = cleanBuyerForm({ ...BUYER, name: "ñ".repeat(BUYER_NAME_MAX) });
    expect(atMax.ok).toBe(true);
    const pastMax = cleanBuyerForm({ ...BUYER, name: "ñ".repeat(BUYER_NAME_MAX + 1) });
    expect(pastMax).toEqual({ ok: false, error: "buyer_name_invalid", field: "name" });
  });

  it("counts characters the way Postgres counts them, not UTF-16 units", () => {
    // 200 emojis are 400 UTF-16 units but 200 Postgres characters: accepted.
    const atMax = cleanBuyerForm({ ...BUYER, name: "🎉".repeat(BUYER_NAME_MAX) });
    expect(atMax.ok).toBe(true);
  });

  it("refuses a line break inside any field: one-line-ness is the form's job", () => {
    expect(cleanBuyerForm({ ...BUYER, name: "Ana\nRíos" })).toEqual({
      ok: false,
      error: "buyer_name_invalid",
      field: "name",
    });
    expect(cleanBuyerForm({ ...BUYER, email: "ana\n@example.com" })).toEqual({
      ok: false,
      error: "buyer_email_invalid",
      field: "email",
    });
    expect(cleanBuyerForm({ ...BUYER, phone: "981 123\r456" })).toEqual({
      ok: false,
      error: "buyer_phone_invalid",
      field: "phone",
    });
    expect(cleanBuyerForm({ ...BUYER, idNumber: "4213\n456" })).toEqual({
      ok: false,
      error: "buyer_id_number_invalid",
      field: "idNumber",
    });
  });

  it("judges the email by its shape, with the database's own rules", () => {
    for (const email of ["a@b.py", "a.b+c@host.tld", `a@${"x".repeat(50)}.com`]) {
      expect(cleanBuyerForm({ ...BUYER, email }).ok).toBe(true);
    }
    for (const email of ["a@b", "a b@example.com", "@example.com", "a@@example.com", "a@example.c", "a.example.com"]) {
      expect(cleanBuyerForm({ ...BUYER, email })).toEqual({
        ok: false,
        error: "buyer_email_invalid",
        field: "email",
      });
    }
  });

  it("accepts exactly the email length bounds", () => {
    expect(cleanBuyerForm({ ...BUYER, email: "a@b.xy" }).ok).toBe(true); // the shape's shortest form
    const atMax = `a@${"b".repeat(BUYER_EMAIL_MAX - 9)}.com.py`; // exactly the maximum
    expect(atMax.length).toBe(BUYER_EMAIL_MAX);
    expect(cleanBuyerForm({ ...BUYER, email: atMax }).ok).toBe(true);
    expect(cleanBuyerForm({ ...BUYER, email: `${atMax}x` })).toEqual({
      ok: false,
      error: "buyer_email_invalid",
      field: "email",
    });
  });

  it("judges the phone on its digits, decoration and one leading + allowed, stored as typed", () => {
    for (const phone of ["0981 123 456", "+595 981 123-456", "(0981) 123456", "0981123456"]) {
      expect(cleanBuyerForm({ ...BUYER, phone })).toEqual({ ok: true, values: { ...BUYER, phone } });
    }
    // A + that is not leading is not decoration the database allows.
    expect(cleanBuyerForm({ ...BUYER, phone: "0981+123456" })).toEqual({
      ok: false,
      error: "buyer_phone_invalid",
      field: "phone",
    });
  });

  it("refuses phones with too few or too many digits, and letters", () => {
    for (const phone of ["1234", "1234567890123456", "0981 123 45a", "zero 981 123"]) {
      expect(cleanBuyerForm({ ...BUYER, phone })).toEqual({
        ok: false,
        error: "buyer_phone_invalid",
        field: "phone",
      });
    }
    // Exactly the digit bounds are accepted.
    expect(cleanBuyerForm({ ...BUYER, phone: "12345" }).ok).toBe(true);
    expect(
      cleanBuyerForm({ ...BUYER, phone: "1".repeat(BUYER_PHONE_DIGITS_MAX) }).ok,
    ).toBe(true);
  });

  it("treats the id number as optional: blank and missing mean null, never an error", () => {
    expect(cleanBuyerForm({ ...BUYER, idNumber: "" })).toEqual({
      ok: true,
      values: { ...BUYER, idNumber: null },
    });
    expect(cleanBuyerForm({ ...BUYER, idNumber: "   " })).toEqual({
      ok: true,
      values: { ...BUYER, idNumber: null },
    });
    expect(cleanBuyerForm({ ...BUYER, idNumber: null })).toEqual({
      ok: true,
      values: { ...BUYER, idNumber: null },
    });
  });

  it("accepts exactly the id number bound and refuses one outside", () => {
    expect(cleanBuyerForm({ ...BUYER, idNumber: "x".repeat(BUYER_ID_NUMBER_MAX) }).ok).toBe(true);
    expect(cleanBuyerForm({ ...BUYER, idNumber: "x".repeat(BUYER_ID_NUMBER_MAX + 1) })).toEqual({
      ok: false,
      error: "buyer_id_number_invalid",
      field: "idNumber",
    });
  });
});

// ---------------------------------------------------------------------------
// The error map
// ---------------------------------------------------------------------------

describe("mapOrderError", () => {
  it("recognizes every message create_order raises, by its exact words", () => {
    const messages: [string, OrderError][] = [
      ["buyer_name_invalid", "buyer_name_invalid"],
      ["buyer_email_invalid", "buyer_email_invalid"],
      ["buyer_phone_invalid", "buyer_phone_invalid"],
      ["buyer_id_number_invalid", "buyer_id_number_invalid"],
      // 2.9 Part 3's open-order limits: each count its own word, so the page says WHICH wait.
      ["open_orders_email_limit", "open_orders_email_limit"],
      ["open_orders_phone_limit", "open_orders_phone_limit"],
      ["open_orders_ip_limit", "open_orders_ip_limit"],
      ["items_invalid", "items_invalid"],
      ["duplicate_ticket_type", "duplicate_ticket_type"],
      ["too_many_entries", "too_many_entries"],
      ["quantity_below_min", "quantity_below_min"],
      ["quantity_above_max", "quantity_above_max"],
      ["event_not_on_sale", "event_not_on_sale"],
      ["ticket_type_not_available", "ticket_type_not_available"],
      ["window_not_open", "window_not_open"],
      ["sold_out", "sold_out"],
      ["reference_collision", "reference_collision"],
    ];
    for (const [message, expected] of messages) {
      expect(mapOrderError({ message, code: "22023" })).toBe(expected);
    }
  });

  it("does not know captcha_failed: that word is the action's own, never a database answer", () => {
    // Turnstile's refusal (2.9 Part 5) is raised by placeOrder itself; if the database ever
    // answered with these words by accident, the map must not dress it as a rule the buyer
    // could act on — generic is the honest answer to a word no door owns.
    expect(mapOrderError({ message: "captcha_failed", code: null })).toBe("generic");
  });

  it("reads a unique violation as reference_collision, the only unique index it can come from", () => {
    expect(mapOrderError({ message: 'duplicate key value violates unique constraint "orders_event_reference_key"', code: "23505" })).toBe(
      "reference_collision",
    );
  });

  it("answers generic for anything it does not know, and for no message at all", () => {
    expect(mapOrderError({ message: "something else entirely", code: "PGRST123" })).toBe("generic");
    expect(mapOrderError({ message: null, code: null })).toBe("generic");
    expect(mapOrderError({})).toBe("generic");
  });
});

describe("checkoutErrorField", () => {
  it("sends each buyer error under its own field and everything else to the form", () => {
    expect(checkoutErrorField("buyer_name_invalid")).toBe("name");
    expect(checkoutErrorField("buyer_email_invalid")).toBe("email");
    expect(checkoutErrorField("buyer_phone_invalid")).toBe("phone");
    expect(checkoutErrorField("buyer_id_number_invalid")).toBe("idNumber");
    for (const error of [
      "items_invalid",
      "sold_out",
      "no_lines",
      "generic",
      // The limits and the captcha belong to the whole form: no single field explains them.
      "open_orders_email_limit",
      "open_orders_phone_limit",
      "open_orders_ip_limit",
      "captcha_failed",
    ] as const) {
      expect(checkoutErrorField(error)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// The buyer's address (2.9 Part 5, ORD-13)
// ---------------------------------------------------------------------------

describe("buyerIpFromForwardedFor", () => {
  it("takes the LEFTMOST entry of the proxy chain, trimmed", () => {
    // The chain appends: the client the first proxy saw comes first, everything after it is a
    // proxy's own addition — kept, but never counted as this buyer's address.
    expect(buyerIpFromForwardedFor("203.0.113.7")).toBe("203.0.113.7");
    expect(buyerIpFromForwardedFor(" 203.0.113.7 , 10.0.0.1, 10.0.0.2")).toBe("203.0.113.7");
  });

  it("answers null — never an empty string — when the header is absent, empty or blank", () => {
    // null is the door's "not given": create_order counts no IP, which is how the local stack
    // (no proxy, no header) keeps working.
    expect(buyerIpFromForwardedFor(null)).toBeNull();
    expect(buyerIpFromForwardedFor(undefined)).toBeNull();
    expect(buyerIpFromForwardedFor("")).toBeNull();
    expect(buyerIpFromForwardedFor("   ")).toBeNull();
    // A leftmost entry that is only whitespace means the header carries no client address.
    expect(buyerIpFromForwardedFor(" , 10.0.0.1")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The lines
// ---------------------------------------------------------------------------

describe("readCheckoutLines", () => {
  it("reads the form's quantities, dropping the zeros", () => {
    const entries: [string, FormDataEntryValue][] = [
      [`qty-${TYPE_A}`, "2"],
      [`qty-${TYPE_B}`, "0"],
      ["buyerName", "Ana"],
    ];
    expect(readCheckoutLines(entries)).toEqual({ ok: true, lines: [{ ticketTypeId: TYPE_A, quantity: 2 }] });
  });

  it("sums two lines for the same type instead of sending a duplicate the database would refuse", () => {
    const entries: [string, FormDataEntryValue][] = [
      [`qty-${TYPE_A}`, "1"],
      [`qty-${TYPE_A.toUpperCase()}`, "2"],
    ];
    expect(readCheckoutLines(entries)).toEqual({ ok: true, lines: [{ ticketTypeId: TYPE_A, quantity: 3 }] });
  });

  it("answers items_invalid for anything the form cannot produce", () => {
    for (const value of ["abc", "-1", "1.5", "1e3", "", "9999999+1", "٣"]) {
      expect(readCheckoutLines([[`qty-${TYPE_A}`, value]])).toEqual({ ok: false, error: "items_invalid" });
    }
    expect(readCheckoutLines([[`qty-${TYPE_A}`, 3 as unknown as FormDataEntryValue]])).toEqual({
      ok: false,
      error: "items_invalid",
    });
    // A key that is not a type id.
    expect(readCheckoutLines([["qty-not-a-uuid", "1"]])).toEqual({ ok: false, error: "items_invalid" });
    expect(readCheckoutLines([["qty-", "1"]])).toEqual({ ok: false, error: "items_invalid" });
  });

  it("refuses a single quantity or a merged one above the 7 digits the database accepts", () => {
    expect(readCheckoutLines([[`qty-${TYPE_A}`, "10000000"]])).toEqual({ ok: false, error: "items_invalid" });
    // Six 9s merged with themselves stay inside the bound.
    expect(
      readCheckoutLines([
        [`qty-${TYPE_A}`, "999999"],
        [`qty-${TYPE_A}`, "999999"],
      ]),
    ).toEqual({ ok: true, lines: [{ ticketTypeId: TYPE_A, quantity: 1999998 }] });
  });

  it("answers an empty list when nobody chose anything", () => {
    expect(readCheckoutLines([["buyerName", "Ana"]])).toEqual({ ok: true, lines: [] });
    expect(readCheckoutLines([])).toEqual({ ok: true, lines: [] });
  });
});

describe("orderItemsParam", () => {
  it("sends exactly the two keys create_order accepts, one object per line", () => {
    const lines: CheckoutLine[] = [
      { ticketTypeId: TYPE_B, quantity: 4 },
      { ticketTypeId: TYPE_A, quantity: 1 },
    ];
    expect(orderItemsParam(lines)).toEqual([
      { ticket_type_id: TYPE_B, quantity: 4 },
      { ticket_type_id: TYPE_A, quantity: 1 },
    ]);
  });

  it("carries the two structure members on the lines the caller cleaned (2.6)", () => {
    const structures = new Map<string, LineStructureInput>([
      [TYPE_A, { deliveryMode: "group", holderNames: ["Familia Paz"] }],
      [TYPE_B, { deliveryMode: "separate", holderNames: [] }],
    ]);
    const lines: CheckoutLine[] = [
      { ticketTypeId: TYPE_B, quantity: 2 },
      { ticketTypeId: TYPE_A, quantity: 4 },
    ];
    expect(orderItemsParam(lines, structures)).toEqual([
      { ticket_type_id: TYPE_B, quantity: 2, delivery_mode: "separate", holder_names: [] },
      { ticket_type_id: TYPE_A, quantity: 4, delivery_mode: "group", holder_names: ["Familia Paz"] },
    ]);
  });

  it("leaves a line without a structure on the two-key shape, which means the same thing", () => {
    const structures = new Map<string, LineStructureInput>([
      [TYPE_A, { deliveryMode: "separate", holderNames: ["Bo"] }],
    ]);
    const lines: CheckoutLine[] = [
      { ticketTypeId: TYPE_B, quantity: 2 },
      { ticketTypeId: TYPE_A, quantity: 1 },
    ];
    expect(orderItemsParam(lines, structures)).toEqual([
      { ticket_type_id: TYPE_B, quantity: 2 },
      { ticket_type_id: TYPE_A, quantity: 1, delivery_mode: "separate", holder_names: ["Bo"] },
    ]);
  });
});

// ---------------------------------------------------------------------------
// The pre-checks and the attribution
// ---------------------------------------------------------------------------

describe("preCheckLines", () => {
  const types = [
    makeType({ id: TYPE_A, name: "General", remaining: 10, minPerOrder: 1, maxPerOrder: 6 }),
    makeType({ id: TYPE_B, name: "VIP", remaining: 3, minPerOrder: 2, maxPerOrder: null }),
  ];

  it("accepts an order every rule allows", () => {
    expect(
      preCheckLines(
        [
          { ticketTypeId: TYPE_A, quantity: 6 },
          { ticketTypeId: TYPE_B, quantity: 3 },
        ],
        { types, now: NOW, maxEntriesPerOrder: 10 },
      ),
    ).toEqual({ ok: true });
  });

  it("answers no_lines when nobody chose anything, before anything else", () => {
    expect(preCheckLines([], { types, now: NOW, maxEntriesPerOrder: 10 })).toEqual({
      ok: false,
      error: "no_lines",
      lineTypeId: null,
    });
  });

  it("answers too_many_entries when the lines carry more people than the event allows", () => {
    expect(
      preCheckLines([{ ticketTypeId: TYPE_A, quantity: 6 }, { ticketTypeId: TYPE_B, quantity: 5 }], {
        types,
        now: NOW,
        maxEntriesPerOrder: 10,
      }),
    ).toEqual({ ok: false, error: "too_many_entries", lineTypeId: null });
  });

  it("answers items_invalid above the 30 lines the database accepts", () => {
    const many: CheckoutLine[] = Array.from({ length: 31 }, (_, i) => ({
      ticketTypeId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      quantity: 1,
    }));
    expect(preCheckLines(many, { types: [], now: NOW, maxEntriesPerOrder: 100 })).toEqual({
      ok: false,
      error: "items_invalid",
      lineTypeId: null,
    });
  });

  it("answers ticket_type_not_available for a line the fresh list does not carry", () => {
    const gone = "0c000000-0000-4000-8000-00000000000c";
    expect(
      preCheckLines([{ ticketTypeId: gone, quantity: 1 }], { types, now: NOW, maxEntriesPerOrder: 10 }),
    ).toEqual({ ok: false, error: "ticket_type_not_available", lineTypeId: gone });
  });

  it("answers window_not_open before the stock, exactly like create_order", () => {
    const windowed = [
      makeType({ id: TYPE_A, saleStartsAt: "2026-11-20T00:00:00Z", remaining: 0 }),
    ];
    expect(
      preCheckLines([{ ticketTypeId: TYPE_A, quantity: 1 }], { types: windowed, now: NOW, maxEntriesPerOrder: 10 }),
    ).toEqual({ ok: false, error: "window_not_open", lineTypeId: TYPE_A });
    const ended = [makeType({ id: TYPE_A, saleEndsAt: "2026-11-17T00:00:00Z" })];
    expect(
      preCheckLines([{ ticketTypeId: TYPE_A, quantity: 1 }], { types: ended, now: NOW, maxEntriesPerOrder: 10 }),
    ).toEqual({ ok: false, error: "window_not_open", lineTypeId: TYPE_A });
  });

  it("answers quantity_below_min and quantity_above_max by the type's own bounds", () => {
    expect(
      preCheckLines([{ ticketTypeId: TYPE_B, quantity: 1 }], { types, now: NOW, maxEntriesPerOrder: 10 }),
    ).toEqual({ ok: false, error: "quantity_below_min", lineTypeId: TYPE_B });
    expect(
      preCheckLines([{ ticketTypeId: TYPE_A, quantity: 7 }], { types, now: NOW, maxEntriesPerOrder: 10 }),
    ).toEqual({ ok: false, error: "quantity_above_max", lineTypeId: TYPE_A });
  });

  it("answers sold_out when the stock cannot cover the line", () => {
    expect(
      preCheckLines([{ ticketTypeId: TYPE_B, quantity: 4 }], { types, now: NOW, maxEntriesPerOrder: 10 }),
    ).toEqual({ ok: false, error: "sold_out", lineTypeId: TYPE_B });
  });

  it("reports the FIRST line in ascending type id order, like create_order does", () => {
    // Both lines have a problem; TYPE_B sorts before TYPE_C, so B's problem is the answer.
    const TYPE_C = "0c000000-0000-4000-8000-00000000000c";
    const listed = [
      makeType({ id: TYPE_C, remaining: 1 }),
      makeType({ id: TYPE_B, minPerOrder: 2 }),
    ];
    expect(
      preCheckLines([{ ticketTypeId: TYPE_C, quantity: 5 }, { ticketTypeId: TYPE_B, quantity: 1 }], {
        types: listed,
        now: NOW,
        maxEntriesPerOrder: 10,
      }),
    ).toEqual({ ok: false, error: "quantity_below_min", lineTypeId: TYPE_B });
  });
});

describe("attributeOrderError", () => {
  const types = [
    makeType({ id: TYPE_A, remaining: 10, minPerOrder: 1, maxPerOrder: 6 }),
    makeType({ id: TYPE_B, remaining: 3, minPerOrder: 2, maxPerOrder: null }),
  ];
  const lines: CheckoutLine[] = [
    { ticketTypeId: TYPE_A, quantity: 2 },
    { ticketTypeId: TYPE_B, quantity: 4 }, // sold out: 4 > 3 remaining
  ];

  it("points at the line whose first problem is the reported error", () => {
    expect(attributeOrderError("sold_out", lines, { types, now: NOW })).toBe(TYPE_B);
    expect(attributeOrderError("quantity_above_max", [{ ticketTypeId: TYPE_A, quantity: 7 }], { types, now: NOW })).toBe(
      TYPE_A,
    );
  });

  it("answers null when no line explains the error any more (the state changed again)", () => {
    expect(attributeOrderError("sold_out", [{ ticketTypeId: TYPE_A, quantity: 1 }], { types, now: NOW })).toBeNull();
  });

  it("answers null for every error that is not about one line", () => {
    for (const error of [
      "too_many_entries",
      "event_not_on_sale",
      "generic",
      "no_lines",
      // The limits and the captcha are about the buyer as a whole, never one line.
      "open_orders_email_limit",
      "open_orders_ip_limit",
      "captcha_failed",
    ] as const) {
      expect(attributeOrderError(error, lines, { types, now: NOW })).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// What create_order returns, and the bank details
// ---------------------------------------------------------------------------

describe("readOrderResult", () => {
  const placed = {
    id: TYPE_A,
    event_id: TYPE_B,
    reference: "7Y4MNC2K",
    status: "pending_payment",
    expires_at: "2026-11-17T21:00:00Z",
    total_minor: 150_000,
    currency: "PYG",
  };

  it("reads the six fields the confirmation and the proof upload need", () => {
    expect(readOrderResult(placed)).toEqual({
      id: TYPE_A,
      eventId: TYPE_B,
      reference: "7Y4MNC2K",
      totalMinor: 150_000,
      currency: "PYG",
      expiresAt: "2026-11-17T21:00:00Z",
    });
  });

  it("answers null for anything it cannot trust, field by field", () => {
    expect(readOrderResult(null)).toBeNull();
    expect(readOrderResult("ok")).toBeNull();
    expect(readOrderResult({ ...placed, reference: "" })).toBeNull();
    expect(readOrderResult({ ...placed, reference: "7Y4\nNC2K" })).toBeNull();
    expect(readOrderResult({ ...placed, id: "not-a-uuid" })).toBeNull();
    expect(readOrderResult({ ...placed, event_id: "" })).toBeNull();
    expect(readOrderResult({ ...placed, total_minor: "150000" })).toBeNull();
    expect(readOrderResult({ ...placed, total_minor: -1 })).toBeNull();
    expect(readOrderResult({ ...placed, currency: "pyg" })).toBeNull();
    expect(readOrderResult({ ...placed, expires_at: "not a date" })).toBeNull();
    expect(readOrderResult({ ...placed, expires_at: 1731870000 })).toBeNull();
  });
});

describe("readBankRow", () => {
  it("reads the embed whether PostgREST sent an object or an array", () => {
    const override = { bank: "Banco Itaú", account: "123" };
    const orgBank = { bank: "Banco Continental", account: "456" };
    expect(readBankRow({ bank_details_override: override, organizations: { bank_details: orgBank } })).toEqual({
      override,
      orgBank,
    });
    expect(readBankRow({ bank_details_override: null, organizations: [{ bank_details: orgBank }] })).toEqual({
      override: null,
      orgBank,
    });
  });

  it("answers unreadable rows as no bank details at all, never as a crash", () => {
    expect(readBankRow(null)).toEqual({ override: undefined, orgBank: undefined });
    expect(readBankRow({})).toEqual({ override: undefined, orgBank: undefined });
    expect(readBankRow({ organizations: "not an object" })).toEqual({
      override: undefined,
      orgBank: undefined,
    });
    expect(readBankRow({ organizations: [] })).toEqual({ override: undefined, orgBank: undefined });
  });
});

describe("readCheckoutBankDetails", () => {
  const org = { bank: "Banco Itaú", holder: "Fiestas Ñandú S.A.", account: "1234567" };

  it("prefers the event's override when it is set", () => {
    const override = { bank: "Banco Continental", account: "alias@pagos" };
    expect(readCheckoutBankDetails(override, org)).toEqual({
      bank: "Banco Continental",
      holder: "",
      account: "alias@pagos",
      notes: "",
    });
  });

  it("falls back to the organization's when the override is empty, exactly as 1.10 pinned", () => {
    expect(readCheckoutBankDetails({}, org)).toEqual({
      bank: "Banco Itaú",
      holder: "Fiestas Ñandú S.A.",
      account: "1234567",
      notes: "",
    });
    expect(readCheckoutBankDetails(null, org)).toEqual({
      bank: "Banco Itaú",
      holder: "Fiestas Ñandú S.A.",
      account: "1234567",
      notes: "",
    });
  });

  it("answers null when neither is set: the order stands, the instructions come later", () => {
    expect(readCheckoutBankDetails({}, {})).toBeNull();
    expect(readCheckoutBankDetails(null, null)).toBeNull();
    expect(readCheckoutBankDetails(undefined, undefined)).toBeNull();
    expect(readCheckoutBankDetails("not an object", 42)).toBeNull();
  });
});
