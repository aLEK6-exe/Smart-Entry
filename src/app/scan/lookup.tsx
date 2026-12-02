import { useScannerLanguage } from "./language";
// The manual lookup panel (3.5, SCN-09): the Scan tab's second mode, over the pack, OFFLINE.
// One search box carries all three handles — the holder's name, the order reference, the
// ticket code typed verbatim (or the buyer's link pasted) — and the PARENT decides which
// handle the text is: a token-shaped answer walks the camera's ladder, anything else walks the
// pack search. This panel is the dumb half: it holds the query, lists the matches the parent
// computed, and reports the taps; the ladder, the sheet and the log are the parent's roads.
//
// The rows are SCN-09's own shape: holder · type · N of M used, a voided badge when the
// revocation list holds the ticket. Picking a row hands the ticket to the parent, which opens
// the SAME entry sheet a scan opens — nothing is admitted until staff tap (the sheet is
// entry-sheet.tsx's, untouched). Every target ≥ 56 px (UX-04).
//
// No "use client": the scanner's own client module makes this client-side where it is
// imported, and the unit test renders it to a string the way ui.test.ts does.

import { useState } from "react";

/** One match row, as the parent computed it (the used count is the ladder's own arithmetic,
 *  usedBelief — the same N the sheet will show when the row is picked). */
export type LookupRow = {
  ticketId: string;
  holder: string;
  typeName: string;
  used: number;
  entries: number;
  voided: boolean;
};

export function LookupPanel({
  rows,
  note,
  onSearch,
  onPick,
  onClose,
}: {
  /** The matches of the last search; empty before the first one. */
  rows: readonly LookupRow[];
  /** The one honest line about the last search ("No matches…", "50 matches — keep typing…"). */
  note: string | null;
  /** Runs the search: the parent decides token-shape vs. pack search. */
  onSearch: (query: string) => void;
  /** A row was picked: the parent runs the lookup ladder and opens the sheet or answers a red. */
  onPick: (ticketId: string) => void;
  /** Closes the lookup and returns to the camera. */
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const { t } = useScannerLanguage();

  return (
    <section className="flex flex-col gap-3" aria-label={t("Manual lookup")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{t("Manual lookup")}</h2>
        <button type="button" onClick={onClose} className="min-h-14 rounded-xl border border-line-strong bg-surface-1 text-fg px-4 font-semibold">
          {t("Close")}
        </button>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSearch(query);
        }}
        className="flex flex-col gap-2"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-fg-muted">{t("Find the ticket")}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Holder name · order reference · ticket code")}
            autoComplete="off"
            className="rounded-lg border border-line-strong bg-surface-3 px-3 py-3 text-base text-fg placeholder:text-fg-muted"
          />
        </label>
        <button type="submit" className="min-h-14 rounded-xl bg-accent px-4 py-3 text-lg font-semibold text-white">
          {t("Search")}
        </button>
      </form>

      <p className="text-xs text-fg-muted">
        {t("Search works offline.")}
      </p>

      {note !== null && <p className="text-sm text-fg-muted">{note}</p>}

      <ul className="divide-y divide-line rounded-xl border border-line bg-surface-1">
        {rows.map((row) => (
          <li key={row.ticketId}>
            <button
              type="button"
              onClick={() => onPick(row.ticketId)}
              className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{row.holder}</span>
                <span className="block text-xs text-fg-muted">{row.typeName}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2 text-sm">
                {row.voided && <span className="rounded bg-danger-soft px-2 py-0.5 text-xs font-bold text-danger">{t("VOIDED")}</span>}
                <span className="text-fg-muted">
                  {row.used} {t("of")} {row.entries} {t("used")}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
