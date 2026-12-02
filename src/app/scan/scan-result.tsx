import { translator, useScannerLanguage, type ScannerLang } from "./language";
// The result screens' view model and card (3.3 Part 2, SCN-06, DECISION 9). Pure rendering of
// a RESOLVED scan outcome: green ADMITTED (type · holder · perk · what is left), red
// INVALID / FORGED / WRONG EVENT / VOIDED / ALL ENTRIES USED (the used-up screens carry the
// earlier admissions: time · gate · staff, newest first, capped at three rows plus "+N more"),
// amber-warned cancelled sheets. The amber NOT IN PACK screen itself is the entry sheet's
// business (entry-sheet.tsx); what lands here is the ADMISSION after its tap — green, with
// the honest "not in the pack — flagged" line, because the attention was given before the tap
// and the record carries the flag.
//
// No "use client": the card is markup only, so the unit test renders it to a string the way
// ui.test.ts does (the scanner's own component makes it client-side where it is imported).

import type { Admission, ResolvedScan } from "@/lib/scan-decision";

export type ResultTone = "good" | "bad" | "warn";

export type ResultView = {
  tone: ResultTone;
  title: string;
  detail: string;
  /** SCN-23's hand-over count ("4 × General"), in large type, for an admission of 2+. */
  big: string | null;
  /** Type · holder · perk lines, when the outcome knows them. */
  lines: string[];
  /** The earlier admissions of a used-up ticket, newest first (rendered capped). */
  admissions: Admission[];
};

/** How many earlier admissions the red screens list before "+N more". */
export const ADMISSIONS_SHOWN = 3;

/**
 * The full-screen colour of a tone — the fixed scanner tokens (UX-02: never brandable), the same
 * in both themes. Each fill comes WITH the colour of what is written on it: the scanner follows
 * the theme now, so a result that only set its fill would take the page's text colour, dark on
 * green in the light theme.
 */
export const TONE_BG: Record<ResultTone, string> = {
  good: "bg-scan-ok text-scan-ok-on",
  bad: "bg-scan-fail text-scan-fail-on",
  warn: "bg-scan-warn text-scan-warn-on",
};

function admissionText(row: Admission, lang: ScannerLang): string {
  const t = translator(lang);
  const when = new Date(row.at).toLocaleString(lang);
  const where = row.gate ?? t("no gate");
  const who = row.staff ?? t("unknown staff");
  return `${when} · ${where} · ${who} · ${row.entries} ${row.entries === 1 ? t("entry") : t("entries")}`;
}

/** The screen a resolved scan shows. The sheet outcomes (entry_sheet, not_in_pack) have no
 * screen — they open the entry sheet — and reaching here with one throws, the same pin
 * toScanRecord carries. */
export function resultView(outcome: ResolvedScan | { kind: "storage_error" }, lang: ScannerLang = "en"): ResultView {
  const t = translator(lang);
  switch (outcome.kind) {
    case "admitted": {
      // `used` already counts this admission, so this is what is left AFTER it. t("Last entry")
      // is SCN-21's closing line — the one-entry ticket's only admission; an admission of 2+
      // that empties the pass says its count instead (the big line carries the news).
      const left = outcome.allowance - outcome.used;
      return {
        tone: "good",
        title: t("ADMITTED"),
        detail: outcome.admitted === 1 && left === 0 ? t("Last entry") : lang === "es" ? `Ingresos: ${outcome.admitted} · Disponibles: ${left}` : `Admitted ${outcome.admitted} · ${left} left`,
        big:
          outcome.admitted >= 2
            ? outcome.info !== null
              ? `${outcome.admitted} × ${outcome.info.typeName}`
              : `${outcome.admitted} ${t("entries")}`
            : null,
        lines: [
          ...(outcome.info !== null ? [outcome.info.typeName, outcome.info.holder] : []),
          ...(outcome.info?.perk !== null && outcome.info !== null ? [outcome.info.perk] : []),
          ...(outcome.notInPack ? [t("Not in the pack — flagged")] : []),
        ],
        admissions: [],
      };
    }
    case "all_used":
      return {
        tone: "bad",
        title: t("ALL ENTRIES USED"),
        detail: lang === "es" ? `Ingresos utilizados: ${outcome.used} de ${outcome.allowance}` : `${outcome.used} of ${outcome.allowance} already admitted`,
        big: null,
        lines: outcome.info !== null ? [outcome.info.typeName, outcome.info.holder] : [],
        admissions: outcome.admissions,
      };
    case "voided":
      return {
        tone: "bad",
        title: t("VOIDED"),
        detail: t("This ticket was voided"),
        big: null,
        lines: [outcome.info.typeName, outcome.info.holder],
        // DECISION 9's own pair: all_used AND voided answer "when, where, by whom".
        admissions: outcome.admissions,
      };
    case "forged":
      return { tone: "bad", title: t("FORGED"), detail: t("Not a genuine ticket"), big: null, lines: [], admissions: [] };
    case "invalid":
      return { tone: "bad", title: t("INVALID CODE"), detail: t("Not a Smart Entry ticket"), big: null, lines: [], admissions: [] };
    case "wrong_event":
      return { tone: "bad", title: t("WRONG EVENT"), detail: t("Genuine ticket for another event"), big: null, lines: [], admissions: [] };
    case "cancelled":
      return {
        tone: "warn",
        title: t("NOTHING ADMITTED"),
        detail: t("The entry sheet was cancelled"),
        big: null,
        lines: [],
        admissions: [],
      };
    case "storage_error":
      return {
        tone: "bad",
        title: t("NOT SAVED"),
        detail: t("Could not write to this phone. Do not admit."),
        big: null,
        lines: [],
        admissions: [],
      };
  }
}

export function ScanResultCard({ view }: { view: ResultView }) {
  const { lang, t } = useScannerLanguage();
  const shown = view.admissions.slice(0, ADMISSIONS_SHOWN);
  const more = view.admissions.length - shown.length;
  return (
    <div className="flex flex-col items-center justify-center gap-3 text-center">
      <span className="text-4xl font-extrabold">{view.title}</span>
      {/* SCN-23: the hand-over count is the largest thing on the screen — staff read it to the
          buyer while handing over wristbands or stamps. */}
      {view.big !== null && <span className="text-5xl font-extrabold">{view.big}</span>}
      <span className="text-xl">{view.detail}</span>
      {view.lines.length > 0 && (
        <span className="text-base font-semibold opacity-90">{view.lines.join(" · ")}</span>
      )}
      {shown.length > 0 && (
        <span className="mt-2 flex flex-col gap-1 text-sm">
          {shown.map((row, index) => (
            <span key={index}>{admissionText(row, lang)}</span>
          ))}
          {more > 0 && <span className="opacity-80">+{more} {t("more")}</span>}
        </span>
      )}
    </div>
  );
}
