import { getFormatter, getTranslations } from "next-intl/server";
import { Surface } from "@/components/ui/surface";
import type { DoorAnalytics, DoorProgress } from "@/lib/scan-report";

export async function CheckInProgress({ progress }: { progress: DoorProgress }) {
  const [t, format] = await Promise.all([getTranslations("EventAnalytics"), getFormatter()]);
  return (
    <Surface as="section" aria-labelledby="check-in-progress" className="flex flex-col gap-2">
      <h3 id="check-in-progress" className="font-semibold">{t("progress")}</h3>
      <p className="text-lg tabular-nums">
        {t("progressCount", { admitted: format.number(progress.admitted), allowed: format.number(progress.allowed) })}
      </p>
      {progress.allowed > 0 && (
        <progress
          aria-labelledby="check-in-progress"
          className="h-3 w-full accent-neon-cyan"
          value={Math.min(progress.allowed, progress.admitted)}
          max={progress.allowed}
        />
      )}
      <p className="text-sm text-fg-muted">{t("unused", { count: progress.unused })}</p>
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
    <Surface as="section" className="flex flex-col gap-2" aria-labelledby="door-flow">
      <h3 id="door-flow" className="font-semibold">{t("flow")}</h3>
      {peak === null || peak.entries === 0 ? <p className="text-sm text-fg-muted">{t("flowEmpty")}</p> : (
        <>
          <p className="text-sm text-fg-muted">{t("peak", { at: clock(peak.at), count: peak.entries })}</p>
          <ol className="flex max-h-80 flex-col gap-2 overflow-y-auto">
            {rows.map((row) => (
              <li key={row.at} className="grid grid-cols-[minmax(5rem,auto)_minmax(1rem,1fr)_auto] items-center gap-2 text-sm">
                <time dateTime={row.at}>{clock(row.at)}</time>
                <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-3">
                  <div className="h-full rounded-full bg-neon-cyan" style={{ width: `${row.entries / peak.entries * 100}%` }} />
                </div>
                <span className="tabular-nums">{format.number(row.entries)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Surface>
  );
}
