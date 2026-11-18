// The ticket structure of an order line (step 2.6, ORD-19/20/21 — Part 3, the helpers): how a
// line's tickets are issued (one QR per person, or one QR admitting the whole line) and who each
// of them is for (the holder names). Two sides, one file:
//
//   * the CHECKOUT side (`cleanTicketStructure`, `mapStructureError`): the friendly copy of
//     Part 1's rules — the same words, the same order — so the browser's answer and the
//     database's agree. The database function `create_order` (20261120120000) stays the referee:
//     everything here only reads what it was given and never widens it, and the function re-checks
//     every rule under its locks anyway (a bad request never takes a lock, a stale page never
//     slips a structure through).
//   * the DISPLAY side (`structureForDisplay`, `structurePeopleTotal`, ORD-21): what the
//     confirmation and the buyer's status page show per line — "4 × General, group pass, 1 QR" or
//     "4 × General, 4 separate tickets", each recipient name, and the total in PEOPLE (EVT-05
//     counts people, never QR codes). The WORDS live in the ES/EN messages (Checkout and Order);
//     this file owns the RULES and returns the parts.
//   * the FORM side (Part 4: `defaultDeliveryMode`, `holderFieldCount`, `modePickerVisible`,
//     `nameFieldsVisible`): what the checkout form renders per line — which mode a line starts
//     on, whether the ORD-19 picker is a choice at all, and how many name fields follow from it.
//
// THE LINE'S TWO MEMBERS, exactly as Part 1 defined them:
//   * delivery_mode: 'separate' (one ticket per person, entries = 1 each) or 'group' (ONE ticket,
//     entries = the line's quantity). Missing means 'separate' — the shape every order had until
//     2.6, and what a quantity-1 line always is (ORD-19: a line of one has no choice).
//   * holder_names: the recipient names (ORD-20), one per person for separate, one for a group —
//     stored CLEANED (the buyer name's own cleaner `private.clean_one_line` and its 1..200
//     limit), so what the app sends and what is stored are the same string.
//
// THE FRIENDLY COPY'S ORDER is Part 1's own within-line order (the first problem is the one
// reported): the shape rules first — items_invalid for a mode that is not exactly one of the two
// words, for a group line of quantity 1, for a name that is not text or not 1..200 characters
// after the cleaner — then the cardinality (names_invalid: over 1 for a group, over the quantity
// for separate), and only then the event's settings (delivery_mode_not_allowed when
// allow_separate/allow_group refuses the mode, names_invalid for any name on a names-off event,
// names_required when a names-required event is short of names). Across lines the form reports
// the first line in RENDER order, where the database's pre-lock pass is arrival order and its
// settings pass is type-id order — the friendly copy is not the referee, and the function's own
// message lands through mapStructureError/mapOrderError whatever it decides.
//
// THE BLANK RULE (the one place the copy is kinder than the database, on purpose): a name field
// the buyer left empty is DROPPED here, never sent. Part 1 refuses a blank name in what ARRIVES
// (items_invalid), and ORD-20's optional events promise "blanks allowed — the server writes the
// defaults": both stay true because what this cleaner returns never contains a blank, and the
// database fills every missing name with the buyer's own (the first) and numbered guests after.
// The stored default's guest word ("Ana R. · guest 2") is the database's fixed shape, one string
// in every language — like the reference alphabet — and the form's help text never quotes it, so
// neither language lies about the other.
//
// Builds on event-settings.ts (`RecipientNamesMode`, the EVT-10 words) and org-settings.ts
// (`charLength`, the Postgres way of counting). Neither is changed, and no rule is copied from
// them that they do not already own.
//
// Error messages the app maps to friendly text (SQLSTATE in brackets; the messages test pins one
// ES/EN text per code): names_invalid, names_required, delivery_mode_not_allowed [22023] — the
// three new words of 20261120120000. items_invalid stays checkout.ts's own (same word, same
// meaning: "we could not read your selection"), and mapOrderError there keeps mapping it.

import { charLength } from "./org-settings";
import type { RecipientNamesMode } from "./event-settings";

// ---------------------------------------------------------------------------
// The mode and the names
// ---------------------------------------------------------------------------

/** The two ways a line's tickets are issued (ORD-19). Same words as the database enum. */
export const DELIVERY_MODES = ["separate", "group"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

/** Longest holder name, in characters, counted the way Postgres counts them (Part 1's rule). */
export const HOLDER_NAME_MAX = 200;

/**
 * The JS mirror of `private.clean_one_line`: every run of whitespace and control characters —
 * including the Unicode spaces a plain trim would leave — becomes one space, and the edges go.
 * The CLEANED name is what is stored, so the mirror and the database must agree exactly.
 */
export function cleanHolderName(value: string): string {
  // JS \s already covers the Unicode spaces the SQL class names; the control ranges it misses
  // (the C0 rest and the C1 range) ride along explicitly. One class, one pass, no lookarounds.
  return value.replace(/[\s\u0001-\u001f\u007f-\u009f]+/gu, " ").trim();
}

/** The event's three structure settings, exactly as update_event_settings wrote them (EVT-10). */
export type StructureSettings = {
  allowSeparate: boolean;
  allowGroup: boolean;
  recipientNames: RecipientNamesMode;
};

/** The structure a cleaned line carries into create_order's p_items. */
export type LineStructureInput = {
  deliveryMode: DeliveryMode;
  holderNames: string[];
};

/** Every problem the friendly copy can report, in Part 1's own words. */
export type StructureLineError =
  | "items_invalid"
  | "names_invalid"
  | "names_required"
  | "delivery_mode_not_allowed";

export type CleanStructureResult =
  | { ok: true; line: LineStructureInput }
  | { ok: false; error: StructureLineError };

/**
 * Reads ONE line's structure off the form (the mode radio and the name fields, raw from FormData)
 * and answers with the line's members, cleaned and bounded, or the first rule it breaks — Part
 * 1's own within-line order. `quantity` is the merged quantity readCheckoutLines already read
 * (a whole number, at most 7 digits); the mode and the names are untrusted. A name field the
 * form never rendered (undefined/null) and a name the buyer left blank are both simply absent:
 * what comes back never contains a blank, and on optional events the database writes the ORD-20
 * defaults for whatever is missing.
 */
export function cleanTicketStructure(
  input: { quantity: number; mode: unknown; names: readonly unknown[] },
  settings: StructureSettings,
): CleanStructureResult {
  // The mode: missing is 'separate' (the shape every order had until 2.6); anything that is not
  // exactly one of the two words — case included — is items_invalid, the same strictness the
  // proof mime has.
  let mode: DeliveryMode = "separate";
  if (input.mode !== undefined && input.mode !== null) {
    if (input.mode === "separate") {
      mode = "separate";
    } else if (input.mode === "group") {
      mode = "group";
    } else {
      return { ok: false, error: "items_invalid" };
    }
  }

  // A line of one has no choice (ORD-19): a group pass admits several, a single entry is a ticket.
  // The form never sends it; the rule keeps the door honest.
  if (mode === "group" && input.quantity === 1) {
    return { ok: false, error: "items_invalid" };
  }

  // The names: non-text is a bad request, a blank is an absent field, and a real name is the
  // CLEANED string, 1..200 characters — the limit counted the way the database counts it, never
  // cut short.
  const names: string[] = [];
  for (const raw of input.names) {
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "string") return { ok: false, error: "items_invalid" };
    const name = cleanHolderName(raw);
    if (name === "") continue;
    if (charLength(name) > HOLDER_NAME_MAX) return { ok: false, error: "items_invalid" };
    names.push(name);
  }

  // The cardinality, the table's own check (over 1 for a group, over the quantity for separate).
  if ((mode === "group" && names.length > 1) || (mode === "separate" && names.length > input.quantity)) {
    return { ok: false, error: "names_invalid" };
  }

  // The event's settings (EVT-10), Part 1's under-the-lock order: the mode the event allows,
  // then the names its recipient_names setting demands.
  if ((mode === "group" && !settings.allowGroup) || (mode === "separate" && !settings.allowSeparate)) {
    return { ok: false, error: "delivery_mode_not_allowed" };
  }
  if (settings.recipientNames === "off" && names.length > 0) {
    return { ok: false, error: "names_invalid" };
  }
  const needed = mode === "group" ? 1 : input.quantity;
  if (settings.recipientNames === "required" && names.length < needed) {
    return { ok: false, error: "names_required" };
  }

  return { ok: true, line: { deliveryMode: mode, holderNames: names } };
}

// ---------------------------------------------------------------------------
// The error map (the three new words; checkout.ts keeps the old ones)
// ---------------------------------------------------------------------------

/** The three messages Part 1 added that mapOrderError does not know. */
export type StructureDbError = "names_invalid" | "names_required" | "delivery_mode_not_allowed";

type DbError = { message?: string | null; code?: string | null };

const STRUCTURE_MESSAGES: readonly StructureDbError[] = [
  "names_invalid",
  "names_required",
  "delivery_mode_not_allowed",
];

/**
 * What create_order answered, as one of the three new codes — or null when the answer is not
 * this file's business (every old word, and anything unknown, is checkout.ts's mapOrderError's).
 * The caller chains the two: `mapStructureError(e) ?? mapOrderError(e)`, so the structure codes
 * get their own texts and every other answer keeps the one it always had.
 */
export function mapStructureError(error: DbError): StructureDbError | null {
  const message = error.message ?? "";
  for (const code of STRUCTURE_MESSAGES) {
    if (message.includes(code)) return code;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The display side (ORD-21)
// ---------------------------------------------------------------------------

/** What one line shows: the summary the page words, and the parts it words it from. */
export type LineStructure = {
  /** The ticket type's name, read by the caller's own reader (a label, not a fact to check). */
  typeName: string;
  /** The people on the line — what EVT-05 counts, never the QR codes. */
  quantity: number;
  mode: DeliveryMode;
  /**
   * How many QR codes the line issues at approval (ORD-22): 1 for a group pass, one per person
   * for separate. The number the summary shows next to the mode.
   */
  qrCount: number;
  /** The holder names as stored, cleaned; fewer than the people means the defaults fill the rest. */
  holderNames: readonly string[];
};

/**
 * Reads one order line's structure for display: the confirmation's block (Part 4, from the
 * client's own clean data) and the buyer's status page lines (Part 5, from the database row) —
 * the house scepticism either way (the readOrderResult habit): a quantity that is not a whole
 * number, a mode that is not one of the two words, a names list that is not a list of real
 * stored names, or a cardinality the table's own check forbids, is a row nobody can act on, and
 * the answer is null — never a made-up structure. A missing mode reads as 'separate' and missing
 * names as none: the shape every line had before 2.6, still a legal row (Part 2's defensive
 * case reads the buyer's name at issuance).
 */
export function structureForDisplay(input: {
  typeName: string;
  quantity: unknown;
  deliveryMode: unknown;
  holderNames: unknown;
}): LineStructure | null {
  if (typeof input.quantity !== "number" || !Number.isSafeInteger(input.quantity) || input.quantity < 1) {
    return null;
  }
  let mode: DeliveryMode = "separate";
  if (input.deliveryMode !== undefined && input.deliveryMode !== null) {
    if (input.deliveryMode === "separate") {
      mode = "separate";
    } else if (input.deliveryMode === "group") {
      mode = "group";
    } else {
      return null;
    }
  }
  const names: string[] = [];
  if (input.holderNames !== undefined && input.holderNames !== null) {
    if (!Array.isArray(input.holderNames)) return null;
    for (const raw of input.holderNames) {
      // A stored name is the cleaned 1..200 string, one line, never blank — anything else is a
      // row that did not come from the door, and it is refused whole.
      if (typeof raw !== "string" || raw === "" || raw.includes("\n") || raw.includes("\r")) return null;
      if (charLength(raw) > HOLDER_NAME_MAX) return null;
      names.push(raw);
    }
  }
  // The cardinality the table's own check enforces (≤ 1 for a group, ≤ the quantity for separate).
  if ((mode === "group" && names.length > 1) || (mode === "separate" && names.length > input.quantity)) {
    return null;
  }
  return {
    typeName: input.typeName,
    quantity: input.quantity,
    mode,
    qrCount: mode === "group" ? 1 : input.quantity,
    holderNames: names,
  };
}

/**
 * The total in people (ORD-21): the sum of the lines' quantities — what EVT-05's cap counts and
 * what the summary owes the buyer, never the QR codes. The lines are LineStructure objects (all
 * readable, the caller saw to that), so the sum is a fact, not a check.
 */
export function structurePeopleTotal(lines: readonly LineStructure[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

// ---------------------------------------------------------------------------
// The form side (Part 4): what the checkout form renders per line
// ---------------------------------------------------------------------------

/**
 * The mode a line starts on: separate when the event allows it (the shape every order had until
 * 2.6), the only other mode when it does not — a group-only event's lines are group passes from
 * the first render, with no picker to say so.
 */
export function defaultDeliveryMode(settings: StructureSettings): DeliveryMode {
  return settings.allowSeparate ? "separate" : "group";
}

/**
 * How many name fields a line renders (ORD-20): one per person for separate tickets, one for a
 * group pass. A quantity of 1 is one field, never none — the database demands one name for a
 * separate line of one on a names-required event, so the form must offer it.
 */
export function holderFieldCount(mode: DeliveryMode, quantity: number): number {
  return mode === "group" ? 1 : quantity;
}

/**
 * Whether the line shows the ORD-19 picker: a choice exists only when the event allows BOTH
 * modes and the line carries more than one person. A line of one has no choice (separate), and
 * a one-mode event forces its own field set without asking.
 */
export function modePickerVisible(quantity: number, settings: StructureSettings): boolean {
  return quantity > 1 && settings.allowSeparate && settings.allowGroup;
}

/**
 * Whether the line shows name fields: never on a names-off event, for every chosen line
 * otherwise (ORD-20 — optional asks with pre-filled blanks allowed, required demands them).
 */
export function nameFieldsVisible(quantity: number, settings: StructureSettings): boolean {
  return quantity > 0 && settings.recipientNames !== "off";
}
