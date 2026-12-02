import { useScannerLanguage } from "./language";
// The entry sheet (3.3 Part 2, DECISIONS 6 and 7; SCN-21/22/23/24/25): the one in-page form
// where a multi-entry decision becomes a count. It opens for the two outcomes that need staff
// attention — a ticket the pack knows with 2+ entries left (§6.3 step 7) and the amber
// not-in-pack read (§6.3 step 6, where the used count is this device's log alone and the
// allowance is the signed QR's own word) — and NOTHING is admitted until a tap.
//
// The shape (SCN-21): holder, type, perk, "N of M used · R left", a −/+ stepper bounded 1..R
// (R = allowance − used, SCN-24's cap: the scanner never admits more than it believes is left),
// the quick buttons "Admit 1" and "Admit all remaining (R)", and Cancel. A ticket with exactly
// one entry left has nothing to choose — a single "Admit" (DECISION 6: "Admit" for a 1-entry
// ticket; the sheet is for 2+). Cancel admits nobody and is logged as a cancelled read
// (SCN-25), a decision the CALLER owns — this component only reports the tap.
//
// Every target is ≥ 56 px (UX-04): the action buttons are min-h-14, the stepper's round buttons
// are 64 px. The count pops as the stepper moves (UX-04) — `sheet-count-pop` in globals.css,
// a transform-only one-shot, skipped under reduced motion.
//
// No "use client": the scanner's own client module makes this client-side where it is
// imported, and the unit test renders it to a string the way ui.test.ts does.

import { useState } from "react";
import type { ScanOutcome } from "@/lib/scan-decision";

/** The two outcomes that open the sheet — everything else is decided without staff. */
export type SheetOutcome = Extract<ScanOutcome, { kind: "entry_sheet" | "not_in_pack" }>;

/** The sheet's view model, pure so the test can pin it without a browser. */
export type SheetView = {
  /** True for the amber not-in-pack read: no holder, type or perk — the pack cannot vouch. */
  amber: boolean;
  holder: string | null;
  typeName: string | null;
  perk: string | null;
  used: number;
  allowance: number;
  left: number;
};

export function sheetView(outcome: SheetOutcome): SheetView {
  return {
    amber: outcome.kind === "not_in_pack",
    holder: outcome.kind === "entry_sheet" ? outcome.info.holder : null,
    typeName: outcome.kind === "entry_sheet" ? outcome.info.typeName : null,
    perk: outcome.kind === "entry_sheet" ? outcome.info.perk : null,
    used: outcome.used,
    allowance: outcome.allowance,
    left: outcome.allowance - outcome.used,
  };
}

/** SCN-24's cap as the stepper's own rule: the count never leaves 1..left, whatever the taps.
 * (admitFromSheet re-asserts the same bound and throws outside it — the UI clamp keeps the
 * function honest, the RangeError is the pin behind it.) */
export function clampCount(count: number, left: number): number {
  if (!Number.isInteger(count) || left < 1) return 1;
  return Math.min(Math.max(count, 1), left);
}

export function EntrySheet({
  outcome,
  onAdmit,
  onCancel,
}: {
  outcome: SheetOutcome;
  /** Admits `count` entries — the caller resolves the outcome, writes the log, shows green. */
  onAdmit: (count: number) => void;
  /** Cancels: the caller logs the cancelled read (SCN-25) and shows the warn screen. */
  onCancel: () => void;
}) {
  const view = sheetView(outcome);
  const { t, lang } = useScannerLanguage();
  const [count, setCount] = useState(1);

  function step(delta: number) {
    setCount((current) => clampCount(current + delta, view.left));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-scan-warn p-6 text-center text-scan-warn-on"
      role="dialog"
      aria-modal="true"
      aria-label={t("Entry sheet")}
    >
      <span className="text-3xl font-extrabold">{view.amber ? t("NOT IN PACK") : t("ENTRIES")}</span>
      {view.amber ? (
        <p className="max-w-sm text-sm font-semibold">
          {lang === "es" ? `Entrada válida, sin datos del titular ni de otras puertas. Este teléfono registra ${view.used} de ${view.allowance} ingresos. Confirmá cuántas personas van a entrar.` : `Valid ticket, but other gates’ admissions are unknown. This phone recorded ${view.used} of ${view.allowance}. Look at the party in front of you before admitting.`}
        </p>
      ) : (
        <p className="text-lg font-semibold">
          {[view.holder, view.typeName, view.perk].filter((line) => line !== null).join(" · ")}
        </p>
      )}
      <p className="text-xl font-bold">
        {view.used} {t("of")} {view.allowance} {t("used")} · {view.left} {t("left")}
      </p>

      {view.left >= 2 ? (
        <>
          {/* The −/+ stepper (SCN-21), bounded 1..left; the count pops as it moves (UX-04). */}
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => step(-1)}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-scan-warn-on/15 text-3xl font-bold"
            >
              −
            </button>
            <span key={count} className="sheet-count-pop text-5xl font-extrabold tabular-nums">
              {count}
            </span>
            <button
              type="button"
              onClick={() => step(1)}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-scan-warn-on/15 text-3xl font-bold"
            >
              +
            </button>
          </div>
          {/* The stepper's confirm exists only for a DELIBERATE step: at 1 the quick button
              below already is "Admit 1" (SCN-21's own one-tap), and a second button with the
              same word would be an ambiguity at a busy door — the hand test caught exactly
              that. So the primary appears the moment the count leaves 1 and stays until staff
              step back, and its label always carries the number it admits (SCN-22's partial
              entry: fewer than all remaining, at this gate, by this tap). */}
          {count > 1 && (
            <button
              type="button"
              onClick={() => onAdmit(clampCount(count, view.left))}
              className="min-h-14 w-full max-w-sm rounded-xl bg-scan-warn-on text-lg font-bold text-scan-warn"
            >
              {t("Admit")} {count}
            </button>
          )}
          <div className="flex w-full max-w-sm gap-3">
            <button
              type="button"
              onClick={() => onAdmit(1)}
              className="min-h-14 flex-1 rounded-xl bg-scan-warn-on/15 font-bold"
            >
              {t("Admit 1")}
            </button>
            <button
              type="button"
              onClick={() => onAdmit(view.left)}
              className="min-h-14 flex-1 rounded-xl bg-scan-warn-on/15 font-bold"
            >
              {t("Admit all remaining")} ({view.left})
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={() => onAdmit(1)}
          className="min-h-14 w-full max-w-sm rounded-xl bg-scan-warn-on text-lg font-bold text-scan-warn"
        >
          {t("Admit")}
        </button>
      )}
      <button type="button" onClick={onCancel} className="min-h-14 w-full max-w-sm rounded-xl bg-scan-warn-on/10 font-bold">
        {t("Cancel")}
      </button>
    </div>
  );
}
