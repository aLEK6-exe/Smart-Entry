import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EDITABLE_EVENT_STATUSES, isEventEditable } from "./event-edit";
import {
  PRICE_MINOR_MAX,
  TICKET_DESCRIPTION_MAX,
  TICKET_NAME_MAX,
  TICKET_NAME_MIN,
  TICKET_QUANTITY_MAX,
  TICKET_QUANTITY_MIN,
  TICKET_TYPES_MAX_PER_EVENT,
  canAddTicketType,
  canChangeTicketTypes,
  cleanTicketQuantity,
  cleanTicketTypeDescription,
  cleanTicketTypeForm,
  cleanTicketTypeName,
  currencyExponent,
  emptyTicketTypeFormValues,
  formatPriceMinor,
  isFreePrice,
  lineTotalMinor,
  mapTicketTypeError,
  parsePriceMinor,
  priceInputText,
  quantityCoversCommitted,
  ticketTypeErrorField,
  ticketTypeFormValues,
  ticketTypeFromRow,
  toCreateTicketTypeCall,
  toDeleteTicketTypeCall,
  toUpdateTicketTypeCall,
  type TicketTypeError,
  type TicketTypeFormError,
  type TicketTypeValues,
  type TicketTypeView,
} from "./ticket-types";

const rep = (text: string, times: number) => text.repeat(times);

// Things that are not text, for every "garbage in" check.
const NOT_TEXT: unknown[] = [null, undefined, true, false, {}, [], ["5"], () => "5"];

describe("limits", () => {
  it("are the ones the header promises", () => {
    expect(TICKET_NAME_MIN).toBe(1);
    expect(TICKET_NAME_MAX).toBe(80);
    expect(TICKET_DESCRIPTION_MAX).toBe(300);
    expect(TICKET_QUANTITY_MIN).toBe(0);
    expect(TICKET_QUANTITY_MAX).toBe(100000);
    expect(PRICE_MINOR_MAX).toBe(10000000000);
    expect(TICKET_TYPES_MAX_PER_EVENT).toBe(30);
  });

  it("keep price x quantity inside a safe JavaScript integer", () => {
    expect(Number.isSafeInteger(PRICE_MINOR_MAX * TICKET_QUANTITY_MAX)).toBe(true);
  });

  it("name limits match the table's own check in schema_v0.sql", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../supabase/migrations/20261110120000_schema_v0.sql", import.meta.url)),
      "utf8",
    );
    const start = sql.indexOf("create table public.ticket_types");
    const end = sql.indexOf(");", start);
    const table = sql.slice(start, end);
    expect(table).toContain(`check (length(name) between ${TICKET_NAME_MIN} and ${TICKET_NAME_MAX})`);
    expect(table).toContain("price_minor bigint not null check (price_minor >= 0)");
    expect(table).toContain(`quantity integer not null check (quantity >= ${TICKET_QUANTITY_MIN})`);
  });
});

describe("canChangeTicketTypes", () => {
  it("is exactly isEventEditable for every known status", () => {
    for (const status of ["draft", "published", "sales_closed", "ended", "cancelled"]) {
      expect(canChangeTicketTypes(status)).toBe(isEventEditable(status));
    }
  });

  it("allows draft, published and sales_closed only", () => {
    for (const status of EDITABLE_EVENT_STATUSES) expect(canChangeTicketTypes(status)).toBe(true);
    expect(canChangeTicketTypes("ended")).toBe(false);
    expect(canChangeTicketTypes("cancelled")).toBe(false);
  });

  it("fails closed for anything else", () => {
    for (const status of [...NOT_TEXT, "", "Draft", "DRAFT", " draft", "archived", 0, 1, NaN]) {
      expect(canChangeTicketTypes(status)).toBe(false);
    }
  });
});

describe("canAddTicketType", () => {
  it("allows a count below the limit", () => {
    expect(canAddTicketType(0)).toBe(true);
    expect(canAddTicketType(1)).toBe(true);
    expect(canAddTicketType(TICKET_TYPES_MAX_PER_EVENT - 1)).toBe(true);
  });

  it("refuses the limit and above", () => {
    expect(canAddTicketType(TICKET_TYPES_MAX_PER_EVENT)).toBe(false);
    expect(canAddTicketType(TICKET_TYPES_MAX_PER_EVENT + 1)).toBe(false);
  });

  it("fails closed for anything that is not a whole number >= 0", () => {
    for (const count of [...NOT_TEXT, -1, 1.5, NaN, Infinity, "3", ""]) {
      expect(canAddTicketType(count)).toBe(false);
    }
  });
});

describe("currencyExponent", () => {
  it("knows zero-decimal, two-decimal and three-decimal currencies", () => {
    expect(currencyExponent("PYG")).toBe(0);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("USD")).toBe(2);
    expect(currencyExponent("EUR")).toBe(2);
    expect(currencyExponent("BRL")).toBe(2);
    expect(currencyExponent("ARS")).toBe(2);
    expect(currencyExponent("KWD")).toBe(3);
  });

  it("answers the same the second time (cache)", () => {
    expect(currencyExponent("PYG")).toBe(0);
    expect(currencyExponent("PYG")).toBe(0);
    expect(currencyExponent("USD")).toBe(2);
    expect(currencyExponent("USD")).toBe(2);
  });

  it("is null unless the code is exactly three capital letters", () => {
    for (const code of [...NOT_TEXT, "", "pyg", "Pyg", "PY", "PYGG", " USD", "USD ", "US1", "U$D", 123]) {
      expect(currencyExponent(code)).toBeNull();
    }
  });
});

describe("parsePriceMinor, a currency with no decimals (PYG)", () => {
  const ok: [unknown, number][] = [
    ["50000", 50000],
    ["  50000  ", 50000],
    ["0", 0],
    ["007", 7],
    ["50.000", 50000],
    ["50,000", 50000],
    ["1.000", 1000],
    ["1.000.000", 1000000],
    ["1,000,000", 1000000],
    ["10.000.000.000", PRICE_MINOR_MAX],
    ["10000000000", PRICE_MINOR_MAX],
    ["0000000000000000000050000", 50000], // leading zeros are not digits
    [50000, 50000],
    [0, 0],
  ];
  for (const [raw, expected] of ok) {
    it(`reads ${JSON.stringify(raw)} as ${expected}`, () => {
      expect(parsePriceMinor(raw, "PYG")).toBe(expected);
    });
  }

  const refused: unknown[] = [
    "",
    "   ",
    "50.5", // decimals do not exist in this currency
    "50,5",
    "50.50",
    "1.00",
    "1.0000", // not a group of three
    "1.00.000", // a group of two
    "1,000.000", // two kinds of separator
    "1.000,000",
    "12 000", // a space is not a separator
    "-5",
    "+5",
    ".5",
    "5.",
    ",000",
    "1e3",
    "0x10",
    "NaN",
    "Infinity",
    "abc",
    "50000 Gs",
    "₲50000",
    "10000000001", // above the limit
    "10.000.000.001",
    "99999999999999999999",
    25.5,
    -1,
    NaN,
    Infinity,
    1e21,
    10000000001,
    ...NOT_TEXT,
  ];
  for (const raw of refused) {
    it(`refuses ${typeof raw === "function" ? "a function" : JSON.stringify(raw) ?? String(raw)}`, () => {
      expect(parsePriceMinor(raw, "PYG")).toBeNull();
    });
  }
});

describe("parsePriceMinor, a currency with two decimals (USD)", () => {
  const ok: [unknown, number][] = [
    ["25", 2500],
    ["25.5", 2550],
    ["25,5", 2550],
    ["25.50", 2550],
    ["25,50", 2550],
    ["25.05", 2505],
    ["0.5", 50],
    ["0.05", 5],
    ["0", 0],
    ["0.00", 0],
    ["  12.34  ", 1234],
    ["100000000", PRICE_MINOR_MAX],
    ["100000000.00", PRICE_MINOR_MAX],
    [25, 2500],
    [25.5, 2550],
  ];
  for (const [raw, expected] of ok) {
    it(`reads ${JSON.stringify(raw)} as ${expected}`, () => {
      expect(parsePriceMinor(raw, "USD")).toBe(expected);
    });
  }

  const refused: unknown[] = [
    "",
    "25.555", // too many decimals: nothing is rounded
    "25.001",
    "1.500", // could be 1.50 or 1500: never guessed
    "1,500",
    "1,500.00",
    "1.500,00",
    "1 500",
    ".5",
    "5.",
    "25.",
    "-1",
    "+1",
    "1e3",
    "0x10",
    "NaN",
    "$25",
    "25 USD",
    "100000000.01", // above the limit
    "100000001",
    0.1 + 0.2, // 0.30000000000000004: a float is never guessed
    -0.5,
    NaN,
    ...NOT_TEXT,
  ];
  for (const raw of refused) {
    it(`refuses ${typeof raw === "function" ? "a function" : JSON.stringify(raw) ?? String(raw)}`, () => {
      expect(parsePriceMinor(raw, "USD")).toBeNull();
    });
  }
});

describe("parsePriceMinor, a currency with three decimals (KWD)", () => {
  it("reads up to three decimals", () => {
    expect(parsePriceMinor("1.234", "KWD")).toBe(1234);
    expect(parsePriceMinor("1,5", "KWD")).toBe(1500);
    expect(parsePriceMinor("2", "KWD")).toBe(2000);
    expect(parsePriceMinor("0.001", "KWD")).toBe(1);
  });

  it("refuses a fourth decimal", () => {
    expect(parsePriceMinor("1.2345", "KWD")).toBeNull();
  });
});

describe("parsePriceMinor, the currency", () => {
  it("is null when the currency cannot be read", () => {
    for (const currency of [...NOT_TEXT, "", "pyg", "PY", "PYGG"]) {
      expect(parsePriceMinor("100", currency)).toBeNull();
    }
  });
});

describe("priceInputText", () => {
  it("shows a whole amount without decimals and a part amount with all of them", () => {
    expect(priceInputText(50000, "PYG")).toBe("50000");
    expect(priceInputText(0, "PYG")).toBe("0");
    expect(priceInputText(2550, "USD")).toBe("25.50");
    expect(priceInputText(2500, "USD")).toBe("25");
    expect(priceInputText(5, "USD")).toBe("0.05");
    expect(priceInputText(50, "USD")).toBe("0.50");
    expect(priceInputText(0, "USD")).toBe("0");
    expect(priceInputText(1234, "KWD")).toBe("1.234");
    expect(priceInputText(1000, "KWD")).toBe("1");
    expect(priceInputText(1, "KWD")).toBe("0.001");
    expect(priceInputText(PRICE_MINOR_MAX, "USD")).toBe("100000000");
  });

  it("is read back by parsePriceMinor to exactly the same number", () => {
    const amounts = [0, 1, 5, 9, 10, 49, 50, 99, 100, 101, 999, 1000, 1234, 2500, 2550, 99999, 50000, 123456789, PRICE_MINOR_MAX];
    for (const currency of ["PYG", "JPY", "USD", "EUR", "KWD"]) {
      for (const amount of amounts) {
        expect(parsePriceMinor(priceInputText(amount, currency), currency)).toBe(amount);
      }
    }
  });

  it("is empty when the price or the currency cannot be read", () => {
    for (const price of [...NOT_TEXT, -1, 1.5, NaN, Infinity, "50000", 2 ** 60]) {
      expect(priceInputText(price, "PYG")).toBe("");
    }
    for (const currency of [...NOT_TEXT, "usd", "US"]) {
      expect(priceInputText(2500, currency)).toBe("");
    }
  });
});

describe("formatPriceMinor", () => {
  it("shows the amount with the currency's own decimals", () => {
    expect(formatPriceMinor(2550, "USD", "en")).toBe("$25.50");
    expect(formatPriceMinor(2500, "USD", "en")).toBe("$25.00");
    expect(formatPriceMinor(0, "USD", "en")).toBe("$0.00");
    expect(formatPriceMinor(50000, "PYG", "en")?.includes("50,000")).toBe(true);
    expect(formatPriceMinor(50000, "PYG", "en")?.includes(".")).toBe(false); // no decimals
  });

  it("uses the page's language", () => {
    expect(formatPriceMinor(50000, "PYG", "es-PY")?.includes("50.000")).toBe(true);
    expect(formatPriceMinor(50000, "PYG")?.includes("50.000")).toBe(true); // the default is es-PY
  });

  it("is null when the price, the currency or the language cannot be read", () => {
    for (const price of [...NOT_TEXT, -1, 1.5, NaN, "100"]) {
      expect(formatPriceMinor(price, "USD", "en")).toBeNull();
    }
    for (const currency of [...NOT_TEXT, "usd", "US"]) {
      expect(formatPriceMinor(100, currency, "en")).toBeNull();
    }
    expect(formatPriceMinor(100, "USD", "not a language tag!!")).toBeNull();
  });
});

describe("isFreePrice", () => {
  it("is true only for a real 0", () => {
    expect(isFreePrice(0)).toBe(true);
    for (const price of [...NOT_TEXT, 1, 50000, -1, NaN, "0", ""]) expect(isFreePrice(price)).toBe(false);
  });
});

describe("lineTotalMinor", () => {
  it("is the price times the entries", () => {
    expect(lineTotalMinor(2500, 4)).toBe(10000);
    expect(lineTotalMinor(50000, 1)).toBe(50000);
    expect(lineTotalMinor(0, 5)).toBe(0);
  });

  it("never loses digits at the limits", () => {
    const total = lineTotalMinor(PRICE_MINOR_MAX, TICKET_QUANTITY_MAX);
    expect(total).toBe(1e15);
    expect(Number.isSafeInteger(total)).toBe(true);
  });

  it("is null for a price or entries it cannot trust", () => {
    expect(lineTotalMinor(-1, 1)).toBeNull();
    expect(lineTotalMinor(1.5, 1)).toBeNull();
    expect(lineTotalMinor(PRICE_MINOR_MAX + 1, 1)).toBeNull();
    expect(lineTotalMinor(100, 0)).toBeNull();
    expect(lineTotalMinor(100, -1)).toBeNull();
    expect(lineTotalMinor(100, 1.5)).toBeNull();
    expect(lineTotalMinor(100, TICKET_QUANTITY_MAX + 1)).toBeNull();
    expect(lineTotalMinor("100", 2)).toBeNull();
    expect(lineTotalMinor(100, "2")).toBeNull();
    expect(lineTotalMinor(null, 2)).toBeNull();
    expect(lineTotalMinor(100, undefined)).toBeNull();
    expect(lineTotalMinor(NaN, 2)).toBeNull();
  });
});

describe("quantityCoversCommitted", () => {
  it("allows a quantity at or above what is sold and reserved", () => {
    expect(quantityCoversCommitted(10, 0)).toBe(true);
    expect(quantityCoversCommitted(10, 9)).toBe(true);
    expect(quantityCoversCommitted(10, 10)).toBe(true); // equal: how a type with orders is stopped
    expect(quantityCoversCommitted(0, 0)).toBe(true);
  });

  it("refuses a quantity below it", () => {
    expect(quantityCoversCommitted(9, 10)).toBe(false);
    expect(quantityCoversCommitted(0, 1)).toBe(false);
  });

  it("fails closed for anything that is not a whole number >= 0", () => {
    for (const bad of [...NOT_TEXT, -1, 1.5, NaN, Infinity, "10", ""]) {
      expect(quantityCoversCommitted(bad, 0)).toBe(false);
      expect(quantityCoversCommitted(10, bad)).toBe(false);
    }
  });
});

describe("cleanTicketTypeName", () => {
  it("accepts a name and cleans the white space", () => {
    expect(cleanTicketTypeName("General")).toBe("General");
    expect(cleanTicketTypeName("  VIP \n  Early   bird ")).toBe("VIP Early bird");
    expect(cleanTicketTypeName("a\u0000b")).toBe("a b");
    expect(cleanTicketTypeName("Entrada\tGeneral")).toBe("Entrada General");
  });

  it("refuses an empty name or one that is not text", () => {
    for (const raw of ["", "   ", "\n\t", ...NOT_TEXT, 5]) expect(cleanTicketTypeName(raw)).toBeNull();
  });

  it("counts characters the way Postgres does, and never cuts a long name short", () => {
    expect(cleanTicketTypeName(rep("a", TICKET_NAME_MAX))).toBe(rep("a", TICKET_NAME_MAX));
    expect(cleanTicketTypeName(rep("a", TICKET_NAME_MAX + 1))).toBeNull();
    expect(cleanTicketTypeName(rep("😀", TICKET_NAME_MAX))).toBe(rep("😀", TICKET_NAME_MAX)); // 160 UTF-16 units, 80 characters
    expect(cleanTicketTypeName(rep("😀", TICKET_NAME_MAX + 1))).toBeNull();
    expect(cleanTicketTypeName(rep("ñ", TICKET_NAME_MAX))).toBe(rep("ñ", TICKET_NAME_MAX));
  });

  it("counts the length after cleaning, not before", () => {
    expect(cleanTicketTypeName(`  ${rep("a", TICKET_NAME_MAX)}  `)).toBe(rep("a", TICKET_NAME_MAX));
    expect(cleanTicketTypeName(`${rep("a", 40)}      ${rep("b", 39)}`)).toBe(`${rep("a", 40)} ${rep("b", 39)}`);
  });
});

describe("cleanTicketTypeDescription", () => {
  it("means null when empty or missing", () => {
    for (const raw of ["", "   ", "\n", undefined, null, 5, {}]) {
      expect(cleanTicketTypeDescription(raw)).toEqual({ ok: true, value: null });
    }
  });

  it("is one line, trimmed", () => {
    expect(cleanTicketTypeDescription("  Includes one drink  ")).toEqual({ ok: true, value: "Includes one drink" });
    expect(cleanTicketTypeDescription("Doors 22:00\nOpen bar")).toEqual({ ok: true, value: "Doors 22:00 Open bar" });
  });

  it("refuses a long one and never cuts it short", () => {
    expect(cleanTicketTypeDescription(rep("a", TICKET_DESCRIPTION_MAX))).toEqual({
      ok: true,
      value: rep("a", TICKET_DESCRIPTION_MAX),
    });
    expect(cleanTicketTypeDescription(rep("a", TICKET_DESCRIPTION_MAX + 1))).toEqual({
      ok: false,
      reason: "too_long",
    });
    expect(cleanTicketTypeDescription(rep("😀", TICKET_DESCRIPTION_MAX)).ok).toBe(true);
    expect(cleanTicketTypeDescription(rep("😀", TICKET_DESCRIPTION_MAX + 1)).ok).toBe(false);
  });
});

describe("cleanTicketQuantity", () => {
  it("accepts a whole number 0 to 100,000 as text or number", () => {
    expect(cleanTicketQuantity("0")).toBe(0);
    expect(cleanTicketQuantity("100")).toBe(100);
    expect(cleanTicketQuantity(" 100 ")).toBe(100);
    expect(cleanTicketQuantity("007")).toBe(7);
    expect(cleanTicketQuantity("100000")).toBe(100000);
    expect(cleanTicketQuantity(12)).toBe(12);
    expect(cleanTicketQuantity(0)).toBe(0);
  });

  it("refuses everything else and never rounds", () => {
    for (const raw of [
      "",
      " ",
      "100001",
      "-1",
      "+5",
      "1.000", // a thousand with a dot is NOT read as 1000 or as 1
      "1,5",
      "12.5",
      "1e3",
      "0x10",
      "abc",
      1.5,
      -1,
      100001,
      NaN,
      Infinity,
      ...NOT_TEXT,
    ]) {
      expect(cleanTicketQuantity(raw)).toBeNull();
    }
  });
});

describe("cleanTicketTypeForm", () => {
  it("cleans a normal form (PYG)", () => {
    expect(
      cleanTicketTypeForm(
        { name: "  General ", description: "", price: "50.000", quantity: "200" },
        { currency: "PYG" },
      ),
    ).toEqual({ ok: true, ticketType: { name: "General", description: null, priceMinor: 50000, quantity: 200 } });
  });

  it("cleans a form with decimals (USD) and a description", () => {
    expect(
      cleanTicketTypeForm(
        { name: "VIP", description: " Open bar ", price: "25,50", quantity: "10" },
        { currency: "USD" },
      ),
    ).toEqual({ ok: true, ticketType: { name: "VIP", description: "Open bar", priceMinor: 2550, quantity: 10 } });
  });

  it("allows a free ticket and a quantity of 0", () => {
    expect(
      cleanTicketTypeForm({ name: "Guest list", price: "0", quantity: "0" }, { currency: "PYG" }),
    ).toEqual({ ok: true, ticketType: { name: "Guest list", description: null, priceMinor: 0, quantity: 0 } });
  });

  it("does not change the input", () => {
    const input = { name: "  General ", description: " x ", price: " 1.000 ", quantity: " 5 " };
    const copy = { ...input };
    cleanTicketTypeForm(input, { currency: "PYG" });
    expect(input).toEqual(copy);
  });

  const good = { name: "General", description: "", price: "1000", quantity: "10" };
  const cases: [string, Partial<Record<keyof typeof good, unknown>>, TicketTypeFormError][] = [
    ["an empty name", { name: "  " }, "name_invalid"],
    ["a missing name", { name: undefined }, "name_invalid"],
    ["a name that is too long (and is not cut short)", { name: rep("a", TICKET_NAME_MAX + 1) }, "name_invalid"],
    ["a description that is too long", { description: rep("a", TICKET_DESCRIPTION_MAX + 1) }, "description_invalid"],
    ["a price that is empty (never a free ticket)", { price: "" }, "price_invalid"],
    ["a price that is missing (never a free ticket)", { price: undefined }, "price_invalid"],
    ["a price with decimals in PYG", { price: "10.5" }, "price_invalid"],
    ["a negative price", { price: "-1" }, "price_invalid"],
    ["a price above the limit", { price: "10000000001" }, "price_invalid"],
    ["a quantity that is empty", { quantity: "" }, "quantity_invalid"],
    ["a quantity that is missing", { quantity: undefined }, "quantity_invalid"],
    ["a quantity that is not whole", { quantity: "1.5" }, "quantity_invalid"],
    ["a quantity above the limit", { quantity: "100001" }, "quantity_invalid"],
  ];
  for (const [label, change, error] of cases) {
    it(`reports ${error} for ${label}`, () => {
      expect(cleanTicketTypeForm({ ...good, ...change }, { currency: "PYG" })).toEqual({ ok: false, error });
    });
  }

  it("reports the first problem in form order: name, description, price, quantity", () => {
    const allBad = { name: "", description: rep("a", 301), price: "x", quantity: "x" };
    expect(cleanTicketTypeForm(allBad, { currency: "PYG" })).toEqual({ ok: false, error: "name_invalid" });
    expect(cleanTicketTypeForm({ ...allBad, name: "ok" }, { currency: "PYG" })).toEqual({
      ok: false,
      error: "description_invalid",
    });
    expect(cleanTicketTypeForm({ ...allBad, name: "ok", description: "" }, { currency: "PYG" })).toEqual({
      ok: false,
      error: "price_invalid",
    });
    expect(
      cleanTicketTypeForm({ ...allBad, name: "ok", description: "", price: "5" }, { currency: "PYG" }),
    ).toEqual({ ok: false, error: "quantity_invalid" });
  });

  it("reports an unreadable currency when it gets to the price, after the name and the description", () => {
    for (const currency of ["", "pyg", "PY", "PYGG"]) {
      expect(cleanTicketTypeForm(good, { currency })).toEqual({ ok: false, error: "currency_invalid" });
      expect(cleanTicketTypeForm({ ...good, name: "" }, { currency })).toEqual({ ok: false, error: "name_invalid" });
      expect(cleanTicketTypeForm({ ...good, quantity: "x" }, { currency })).toEqual({
        ok: false,
        error: "currency_invalid",
      });
    }
  });

  it("reads the same price differently in a currency with decimals", () => {
    expect(cleanTicketTypeForm({ ...good, price: "10.5" }, { currency: "USD" })).toEqual({
      ok: true,
      ticketType: { name: "General", description: null, priceMinor: 1050, quantity: 10 },
    });
  });
});

describe("ticketTypeFromRow", () => {
  const row = { id: "t-1", name: "General", description: "Standing", price_minor: 50000, quantity: 200 };

  it("reads a row", () => {
    expect(ticketTypeFromRow(row)).toEqual({
      id: "t-1",
      name: "General",
      description: "Standing",
      priceMinor: 50000,
      quantity: 200,
    });
  });

  it("reads a price or quantity sent as text, and an empty or missing description as null", () => {
    expect(ticketTypeFromRow({ ...row, price_minor: "50000", quantity: "200" })).toEqual({
      id: "t-1",
      name: "General",
      description: "Standing",
      priceMinor: 50000,
      quantity: 200,
    });
    expect(ticketTypeFromRow({ ...row, description: "" })?.description).toBeNull();
    expect(ticketTypeFromRow({ ...row, description: null })?.description).toBeNull();
    expect(ticketTypeFromRow({ ...row, description: undefined })?.description).toBeNull();
    expect(ticketTypeFromRow({ ...row, price_minor: 0, quantity: 0 })).toEqual({
      id: "t-1",
      name: "General",
      description: "Standing",
      priceMinor: 0,
      quantity: 0,
    });
  });

  it("is null for a row it cannot read, instead of showing a wrong price", () => {
    const broken: Record<string, unknown>[] = [
      { ...row, id: undefined },
      { ...row, id: "" },
      { ...row, id: 5 },
      { ...row, name: "" },
      { ...row, name: null },
      { ...row, price_minor: -1 },
      { ...row, price_minor: 1.5 },
      { ...row, price_minor: "12.5" },
      { ...row, price_minor: "" },
      { ...row, price_minor: null },
      { ...row, price_minor: undefined },
      { ...row, price_minor: "1234567890123456" }, // 16 digits: more than a safe integer holds
      { ...row, price_minor: 2 ** 60 },
      { ...row, quantity: -1 },
      { ...row, quantity: "abc" },
      { ...row, quantity: null },
      {},
    ];
    for (const bad of broken) expect(ticketTypeFromRow(bad)).toBeNull();
  });
});

describe("the form's values", () => {
  it("starts empty, so the price and the quantity are typed on purpose", () => {
    expect(emptyTicketTypeFormValues()).toEqual({ name: "", description: "", price: "", quantity: "" });
    expect(emptyTicketTypeFormValues()).not.toBe(emptyTicketTypeFormValues()); // a fresh object each time
    const result = cleanTicketTypeForm(emptyTicketTypeFormValues(), { currency: "PYG" });
    expect(result.ok).toBe(false);
  });

  it("prefills an existing ticket type", () => {
    const view: TicketTypeView = { id: "t-1", name: "VIP", description: "Open bar", priceMinor: 2550, quantity: 10 };
    expect(ticketTypeFormValues(view, "USD")).toEqual({
      name: "VIP",
      description: "Open bar",
      price: "25.50",
      quantity: "10",
    });
    expect(ticketTypeFormValues({ ...view, description: null, priceMinor: 50000, quantity: 0 }, "PYG")).toEqual({
      name: "VIP",
      description: "",
      price: "50000",
      quantity: "0",
    });
  });

  it("cleans back to exactly what was stored (nothing drifts when a form is saved unchanged)", () => {
    const views: TicketTypeView[] = [
      { id: "a", name: "General", description: null, priceMinor: 50000, quantity: 200 },
      { id: "b", name: "VIP", description: "Open bar", priceMinor: 0, quantity: 0 },
      { id: "c", name: rep("ñ", TICKET_NAME_MAX), description: rep("é", TICKET_DESCRIPTION_MAX), priceMinor: PRICE_MINOR_MAX, quantity: TICKET_QUANTITY_MAX },
    ];
    for (const currency of ["PYG", "USD", "KWD"]) {
      for (const view of views) {
        const result = cleanTicketTypeForm(ticketTypeFormValues(view, currency), { currency });
        expect(result).toEqual({
          ok: true,
          ticketType: {
            name: view.name,
            description: view.description,
            priceMinor: view.priceMinor,
            quantity: view.quantity,
          },
        });
      }
    }
  });
});

describe("the database function arguments", () => {
  const values: TicketTypeValues = { name: "General", description: null, priceMinor: 50000, quantity: 200 };

  it("builds create_ticket_type's arguments", () => {
    expect(toCreateTicketTypeCall("event-1", values)).toEqual({
      p_event: "event-1",
      p_name: "General",
      p_description: null,
      p_price_minor: 50000,
      p_quantity: 200,
    });
  });

  it("builds update_ticket_type's arguments", () => {
    expect(toUpdateTicketTypeCall("type-1", { ...values, description: "Standing" })).toEqual({
      p_ticket_type: "type-1",
      p_name: "General",
      p_description: "Standing",
      p_price_minor: 50000,
      p_quantity: 200,
    });
  });

  it("builds delete_ticket_type's arguments", () => {
    expect(toDeleteTicketTypeCall("type-1")).toEqual({ p_ticket_type: "type-1" });
  });

  it("always sends all four values and never anything else", () => {
    expect(Object.keys(toCreateTicketTypeCall("e", values)).sort()).toEqual(
      ["p_description", "p_event", "p_name", "p_price_minor", "p_quantity"],
    );
    expect(Object.keys(toUpdateTicketTypeCall("t", values)).sort()).toEqual(
      ["p_description", "p_name", "p_price_minor", "p_quantity", "p_ticket_type"],
    );
    expect(Object.keys(toDeleteTicketTypeCall("t"))).toEqual(["p_ticket_type"]);
  });
});

describe("mapTicketTypeError", () => {
  // Every message the header says the three functions raise, with its SQLSTATE.
  const raised: [string, string, TicketTypeError][] = [
    ["not authenticated", "28000", "not_allowed"],
    ["not allowed", "42501", "not_allowed"],
    ["event_locked", "55000", "event_locked"],
    ["name_invalid", "22023", "name_invalid"],
    ["description_invalid", "22023", "description_invalid"],
    ["price_invalid", "22023", "price_invalid"],
    ["quantity_invalid", "22023", "quantity_invalid"],
    ["too_many_ticket_types", "54000", "too_many_ticket_types"],
    ["name_taken", "23505", "name_taken"],
    ["quantity_below_sold", "55000", "quantity_below_sold"],
    ["ticket_type_in_use", "23503", "ticket_type_in_use"],
    ["event_not_found", "P0002", "not_found"],
    ["ticket_type_not_found", "P0002", "not_found"],
  ];
  for (const [message, code, expected] of raised) {
    it(`maps ${message} [${code}] to ${expected}`, () => {
      expect(mapTicketTypeError({ message, code })).toBe(expected);
    });
    it(`maps the message ${message} alone to ${expected}`, () => {
      expect(mapTicketTypeError({ message })).toBe(expected);
    });
  }

  it("finds a message inside the longer text a client may send", () => {
    expect(mapTicketTypeError({ message: "ERROR: quantity_below_sold" })).toBe("quantity_below_sold");
    expect(mapTicketTypeError({ message: "ERROR:  ticket_type_in_use (SQLSTATE 23503)" })).toBe("ticket_type_in_use");
  });

  it("maps by code alone", () => {
    expect(mapTicketTypeError({ code: "42501" })).toBe("not_allowed");
    expect(mapTicketTypeError({ code: "28000" })).toBe("not_allowed");
    expect(mapTicketTypeError({ code: "P0002" })).toBe("not_found");
    expect(mapTicketTypeError({ code: "23505" })).toBe("name_taken");
  });

  it("reads an expired session (anon) and a missing grant as not_allowed", () => {
    expect(mapTicketTypeError({ message: "permission denied for table ticket_types", code: "42501" })).toBe("not_allowed");
    expect(mapTicketTypeError({ message: 'new row violates row-level security policy for table "ticket_types"', code: "42501" })).toBe("not_allowed");
    expect(mapTicketTypeError({ message: "permission denied for function create_ticket_type", code: "42501" })).toBe("not_allowed");
  });

  it("maps what the table raises on its own, in case a function is bypassed", () => {
    expect(mapTicketTypeError({ message: 'new row for relation "ticket_types" violates check constraint "ticket_types_name_check"', code: "23514" })).toBe("name_invalid");
    expect(mapTicketTypeError({ message: 'new row for relation "ticket_types" violates check constraint "ticket_types_price_minor_check"', code: "23514" })).toBe("price_invalid");
    expect(mapTicketTypeError({ message: 'new row for relation "ticket_types" violates check constraint "ticket_types_quantity_check"', code: "23514" })).toBe("quantity_invalid");
    expect(mapTicketTypeError({ message: 'duplicate key value violates unique constraint "ticket_types_event_name_key"', code: "23505" })).toBe("name_taken");
    expect(mapTicketTypeError({ message: 'update or delete on table "ticket_types" violates foreign key constraint "order_items_ticket_type_id_event_id_fkey" on table "order_items"', code: "23503" })).toBe("ticket_type_in_use");
    expect(mapTicketTypeError({ message: 'update or delete on table "ticket_types" violates foreign key constraint "tickets_ticket_type_id_event_id_fkey" on table "tickets"', code: "23503" })).toBe("ticket_type_in_use");
  });

  it("does not take another table's problem for a ticket type's", () => {
    expect(mapTicketTypeError({ message: 'violates check constraint "events_check"', code: "23514" })).toBe("generic");
    expect(mapTicketTypeError({ message: 'violates foreign key constraint "events_org_id_fkey"', code: "23503" })).toBe("generic");
    expect(mapTicketTypeError({ message: "ticket_types_check", code: "23514" })).toBe("generic"); // the sale window check is step 1.12
  });

  it("keeps the order of the header: a locked event outranks everything else", () => {
    expect(mapTicketTypeError({ message: "event_locked name_invalid", code: "55000" })).toBe("event_locked");
  });

  it("does not mix quantity_below_sold up with quantity_invalid or name_taken with name_invalid", () => {
    expect(mapTicketTypeError({ message: "quantity_below_sold" })).not.toBe("quantity_invalid");
    expect(mapTicketTypeError({ message: "quantity_invalid" })).not.toBe("quantity_below_sold");
    expect(mapTicketTypeError({ message: "name_taken" })).not.toBe("name_invalid");
    expect(mapTicketTypeError({ message: "name_invalid", code: "23505" })).toBe("name_invalid");
  });

  it("falls back to generic", () => {
    expect(mapTicketTypeError({})).toBe("generic");
    expect(mapTicketTypeError({ message: null, code: null })).toBe("generic");
    expect(mapTicketTypeError({ message: "" })).toBe("generic");
    expect(mapTicketTypeError({ message: "connection reset by peer" })).toBe("generic");
    expect(mapTicketTypeError({ message: "something new", code: "XX000" })).toBe("generic");
  });
});

describe("ticketTypeErrorField", () => {
  const fields: Record<TicketTypeError, "name" | "description" | "price" | "quantity" | null> = {
    name_invalid: "name",
    name_taken: "name",
    description_invalid: "description",
    price_invalid: "price",
    quantity_invalid: "quantity",
    quantity_below_sold: "quantity",
    currency_invalid: null,
    ticket_type_in_use: null,
    too_many_ticket_types: null,
    event_locked: null,
    not_allowed: null,
    not_found: null,
    generic: null,
  };
  for (const [error, field] of Object.entries(fields) as [TicketTypeError, string | null][]) {
    it(`puts ${error} under ${field ?? "no input"}`, () => {
      expect(ticketTypeErrorField(error)).toBe(field);
    });
  }

  it("covers every form error the cleaning can return", () => {
    const formErrors: TicketTypeFormError[] = [
      "name_invalid",
      "description_invalid",
      "price_invalid",
      "quantity_invalid",
      "currency_invalid",
    ];
    for (const error of formErrors) expect(error in fields).toBe(true);
  });
});
