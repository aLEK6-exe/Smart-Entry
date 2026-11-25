import { isUuid } from "@/lib/encoding";
import { zonedLocalToUtc } from "@/lib/events";
import { isScanResultWord, type ScanResultWord } from "@/lib/scan-report";

export type HistoryFilters = {
  query: string | null;
  result: ScanResultWord | null;
  gate: string | null;
  device: string | null;
  staff: string | null;
  fromLocal: string | null;
  toLocal: string | null;
  from: string | null;
  to: string | null;
  before: string | null;
  beforeId: string | null;
};

export function readReportFilters(
  raw: Record<string, string | string[] | undefined>,
  timeZone: string,
): { filters: HistoryFilters; rangeInvalid: boolean } {
  const one = (key: string) => {
    const value = raw[key];
    return typeof value === "string" ? value.trim() || null : null;
  };
  const uuid = (key: string) => {
    const value = one(key);
    return value !== null && isUuid(value) ? value : null;
  };
  const fromLocal = one("from");
  const toLocal = one("to");
  const start = fromLocal === null ? null : zonedLocalToUtc(fromLocal, timeZone);
  const end = toLocal === null ? null : zonedLocalToUtc(toLocal, timeZone);
  const from = start?.ok ? start.iso : null;
  const to = end?.ok ? end.iso : null;
  const rangeInvalid = start?.ok === false || end?.ok === false || (from !== null && to !== null && from >= to);

  const rawBefore = one("before");
  const rawBeforeId = uuid("beforeId");
  const cursorValid = rawBefore !== null && rawBeforeId !== null && Number.isFinite(Date.parse(rawBefore));
  const result = one("result");

  return {
    rangeInvalid,
    filters: {
      query: one("q"),
      result: isScanResultWord(result) ? result : null,
      gate: one("gate"),
      device: uuid("device"),
      staff: uuid("staff"),
      fromLocal, toLocal, from, to,
      before: cursorValid ? rawBefore : null,
      beforeId: cursorValid ? rawBeforeId : null,
    },
  };
}

export function doorArgs(eventId: string, filters: HistoryFilters) {
  return {
    p_event: eventId, p_from: filters.from, p_to: filters.to,
    p_gate: filters.gate, p_device: filters.device,
  };
}

export function historyArgs(eventId: string, filters: HistoryFilters) {
  return {
    ...doorArgs(eventId, filters),
    p_query: filters.query, p_result: filters.result, p_staff: filters.staff,
    p_before: filters.before, p_before_id: filters.beforeId,
  };
}

export function reportQuery(filters: HistoryFilters): URLSearchParams {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries({
    from: filters.fromLocal, to: filters.toLocal, gate: filters.gate, device: filters.device,
    q: filters.query, result: filters.result, staff: filters.staff,
  })) {
    if (value !== null) result.set(key, value);
  }
  return result;
}
