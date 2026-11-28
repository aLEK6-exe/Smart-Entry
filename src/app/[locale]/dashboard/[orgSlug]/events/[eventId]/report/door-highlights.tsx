import { getFormatter, getTranslations } from "next-intl/server";
import { ProgressRing } from "@/components/ui/progress-ring";
import { Surface } from "@/components/ui/surface";
import type { DoorAnalytics, DoorProgress } from "@/lib/scan-report";

export async function CheckInProgress({ progress }: { progress: DoorProgress }) {
  const [t, format] = await Promise.all([getTranslations("EventAnalytics"), getFormatter()]);
  const fraction = progress.allowed > 0 ? Math.min(1, progress.admitted / progress.allowed) : 0;
  const count = t("progressCount", {
    admitted: format.number(progress.admitted),
    allowed: format.number(progress.allowed),
  });
  return (
    <Surface as="section" aria-labelledby="check-in-progress" className="flex flex-col gap-4">
      <h3 id="check-in-progress" className="font-display text-base font-semibold">
        {t("progress")}
      </h3>
      <div className="flex flex-wrap items-center gap-5">
        <ProgressRing
          fraction={fraction}
          valueText={format.number(fraction, { style: "percent", maximumFractionDigits: 0 })}
          label={count}
        />
        <div className="min-w-0">
          <p className="font-body text-base font-semibold tabular-nums">{count}</p>
          <p className="font-body text-sm text-fg-muted">{t("unused", { count: progress.unused })}</p>
        </div>
      </div>
    </Surface>
  );
}

export async function DoorFlow({
  rows, timeZone,
}: { rows: DoorAnalytics["flow"]; timeZone: string }) {
  const [t, format] = await Promise.all([getTranslations("EventAnalytics"), getFormatter()]);
  const clock = (value: string) => format.dateTime(new Date(value), {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone,
  });
  const peak = rows.reduce<(typeof rows)[number] | null>(
    (best, row) => best === null || row.entries > best.entries ? row : best, null,
  );
  return (
    <Surface as="section" className="flex min-w-0 flex-col gap-3" aria-labelledby="door-flow">
      <h3 id="door-flow" className="font-display text-base font-semibold text-fg">{t("flow")}</h3>
      {peak === null || peak.entries === 0 ? <p className="font-body text-sm text-fg-muted">{t("flowEmpty")}</p> : (
        <>
          <p className="font-body text-sm text-fg-muted">{t("peak", { at: clock(peak.at), count: peak.entries })}</p>
          <ol className="flex max-h-80 flex-col gap-2 overflow-y-auto">
            {rows.map((row) => (
              <li key={row.at} className="grid grid-cols-[minmax(7.5rem,auto)_minmax(1rem,1fr)_minmax(1.5rem,auto)] items-center gap-3 font-body text-sm text-fg">
                <time dateTime={row.at} className="whitespace-nowrap tabular-nums">{clock(row.at)}</time>
                <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${row.entries / peak.entries * 100}%` }} />
                </div>
                <span className="text-right font-medium tabular-nums">{format.number(row.entries)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Surface>
  );
}
