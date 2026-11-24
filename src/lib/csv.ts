// The CSV builder (3.6 Part 3, DECISION 7): PURE, RFC 4180, no I/O. Every export this product
// writes goes through this one file, because a hand-rolled escape in a route is how a holder
// name with a comma becomes two columns and a lie.
//
// THE RULES, pinned by the unit tests:
//   * MINIMAL QUOTING: a field is quoted if and only if it contains a comma, a double quote, a
//     CR or an LF — nothing else is ever quoted (a quoted field nobody asked for is still a
//     valid CSV, but a quiet one; the honest file quotes only when it must).
//   * A quote inside a quoted field is doubled, the RFC's own escape.
//   * Rows end CRLF, every row — the RFC's line break, the one Excel and every spreadsheet
//     agree on (a bare LF is a file half of them reopen with a row missing).
//   * A UTF-8 BOM leads the file: holder names carry accents, and Excel opens a BOM-less
//     UTF-8 CSV as mojibake — the honest file says its own encoding before anyone guesses.
//
// The HEADERS are the callers' business: the CSV's header words are machine words (holder,
// order, allowance…), never translated — the audit trail's own rule, because a file is what
// HAPPENED, in the one spelling every door wrote.

/** A field needs quotes iff it contains the RFC's own four: comma, quote, CR or LF. */
const NEEDS_QUOTES = /[",\r\n]/;

/** Escapes ONE field: minimal quoting, doubled quotes. */
export function csvField(field: string): string {
  if (!NEEDS_QUOTES.test(field)) return field;
  return `"${field.replaceAll('"', '""')}"`;
}

/** Builds the whole file: the BOM, then every row's fields joined by commas, every row ended
 *  by CRLF — including the last, so a file with one row is one line by the RFC's own reading. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const body = rows.map((row) => row.map(csvField).join(",")).join("\r\n");
  return `\uFEFF${body === "" ? "" : `${body}\r\n`}`;
}
