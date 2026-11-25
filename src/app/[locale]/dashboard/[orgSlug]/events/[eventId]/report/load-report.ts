import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  readAlertListRows,
  readDoorAnalytics,
  readScanHistoryRows,
  readScanReport,
  type AlertListRow,
  type DoorAnalytics,
  type ScanHistoryRow,
  type ScanReport,
} from "@/lib/scan-report";

import { doorArgs, historyArgs, type HistoryFilters } from "./filters";

export type LoadedReport = {
  /** get_scan_report's answer; null when the door or its reader refused. */
  report: ScanReport | null;
  door: DoorAnalytics | null;
  options: ScanReport | null;
  /** The history door's page for the current filters; null when it refused. */
  history: ScanHistoryRow[] | null;
  /** The alerts list under the table's own RLS; null when the read refused. */
  alerts: AlertListRow[] | null;
  /** The members' e-mails for the lifecycle's names (acknowledged_by / resolved_by); an empty
   *  map leaves the honest unknown word, never a blank. */
  resolverEmails: Map<string, string>;
};

type MemberRow = {
  member_user_id: string;
  member_email: string | null;
};

// The report page's one load (3.6 Part 2, DECISION 2): three independent blocks, each honest on
// its own — a report door that fails is the page's own load-failed word, while a history or
// alerts read that fails is that section's word, because the sections the organizer may act on
// must not fall together with the ones they may not (the orders page's own rule for its
// delivery logs, applied to a page whose sections are three doors).
//
// THE READS, all through the signed-in organizer's client so row-level security is the gate:
//   * get_scan_report — the door (granted to authenticated, gated owner/manager inside);
//   * list_scan_history — the door, with the address's filters and cursor;
//   * over_admission_alerts with the ticket embedded — the TABLE's own read policy (the
//     devices-panel way: no new door for a list a policy already vouches for), the presses'
//     UPDATE policy being exactly the resolve_alerts set the page checks before drawing them;
//   * list_team_members — the existing members door built for the join (the browser cannot read
//     auth.users), a list that fails leaving the NAMES unresolved and the rows untouched.
export async function loadReport(
  supabase: SupabaseClient,
  eventId: string,
  orgId: string,
  filters: HistoryFilters,
  invalidRange: boolean,
): Promise<LoadedReport> {
  const scope = invalidRange ? { ...filters, from: null, to: null, gate: null, device: null } : filters;
  const hasScope = Boolean(scope.from || scope.to || scope.gate || scope.device);
  const [reportCall, historyCall, alertsCall, membersCall, optionsCall] = await Promise.all([
    supabase.rpc("get_event_door_analytics", doorArgs(eventId, scope)),
    invalidRange ? null : supabase.rpc("list_scan_history_v3", historyArgs(eventId, filters)),
    supabase
      .from("over_admission_alerts")
      .select(
        "id, ticket_id, entries, entries_admitted, excess, status, first_detected_at, acknowledged_at, acknowledged_by, resolved_at, resolved_by, note, tickets ( holder_name, orders ( reference ) )",
      )
      .eq("event_id", eventId)
      .order("first_detected_at", { ascending: false }),
    supabase.rpc("list_team_members", { p_org: orgId }),
    hasScope ? supabase.rpc("get_scan_report", { p_event: eventId }) : null,
  ]);

  const report = reportCall.error === null ? readScanReport(reportCall.data) : null;
  const door = reportCall.error === null ? readDoorAnalytics(reportCall.data) : null;
  const options = optionsCall === null ? report :
    optionsCall.error === null ? readScanReport(optionsCall.data) : null;
  const history = historyCall?.error === null ? readScanHistoryRows(historyCall.data) : null;
  const alerts = alertsCall.error !== null ? null : readAlertListRows(alertsCall.data);

  const resolverEmails = new Map<string, string>();
  if (membersCall.error === null && Array.isArray(membersCall.data)) {
    for (const row of membersCall.data as MemberRow[]) {
      if (typeof row !== "object" || row === null) continue;
      if (typeof row.member_user_id !== "string") continue;
      if (typeof row.member_email !== "string" || row.member_email === "") continue;
      resolverEmails.set(row.member_user_id, row.member_email);
    }
  }

  return { report, door, options, history, alerts, resolverEmails };
}
