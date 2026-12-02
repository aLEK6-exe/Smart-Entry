import { useScannerLanguage } from "./language";
// The counters strip (3.5, SCN-10, DECISION 4): the phone's honest belief, in entries,
// computed by countersOf from the same truth the ladder uses. Three lines: admitted/total
// overall, one line per ticket type (the pack's own type order), and this staff member's own
// count. The online/offline chip and the last-sync line are 3.4's and stay where they are.
//
// No "use client": pure markup over the Counters view model, so the unit test renders it to a
// string the way ui.test.ts does.

import type { Counters } from "@/lib/scan-counters";

export function CountersStrip({ counters }: { counters: Counters }) {
  const { t } = useScannerLanguage();
  return (
    <section className="rounded-xl border border-line bg-surface-1 p-3 text-sm" aria-label={t("Admissions so far")}>
      <p className="font-semibold">
        {t("Admitted")} {counters.admitted} {t("of")} {counters.total} {t("entries")}
      </p>
      {counters.byType.length > 0 && (
        <p className="mt-1 text-xs text-fg-muted">
          {counters.byType.map((type) => `${type.name} ${type.admitted} ${t("of")} ${type.total}`).join(" · ")}
        </p>
      )}
      <p className="mt-1 text-xs text-fg-muted">{t("You admitted")} {counters.own}</p>
    </section>
  );
}
