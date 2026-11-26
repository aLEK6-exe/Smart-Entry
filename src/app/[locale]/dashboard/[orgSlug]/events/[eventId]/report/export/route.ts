import { can, type OrgRole } from "@/lib/permissions";
import { eventTimeZone } from "@/lib/event-list";
import { toCsv } from "@/lib/csv";
import {
  readAlertListRows,
  readScanHistoryRows,
  readScanReport,
  type ScanHistoryRow,
} from "@/lib/scan-report";
import { createClient } from "@/lib/supabase/server";
import { doorArgs, historyArgs, readReportFilters, type HistoryFilters } from "../filters";
import { loadOrderRows, loadTicketRows, spreadsheetText } from "./table-rows";

// Exports share the statement's scan queries. Device, date and gate filters apply to history
// and staff. Orders, attendees, reconciliation and alerts retain their event-wide scope.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EXPORT_TYPES = ["report", "history", "staff", "alerts", "orders", "attendees"] as const;
type ExportType = (typeof EXPORT_TYPES)[number];

// The history door's own page size (its LIMIT, pinned by the pgtap suite) and the walk's own
// guard: 400 pages = 20,000 scans, NFR-03's 10,000-entry scale with a door's worth of headroom.
// A walk that would not end is a bug, not a download.
const HISTORY_PAGE_SIZE = 50;
const HISTORY_MAX_PAGES = 400;

const YES_NO = (value: boolean): string => (value ? "yes" : "no");
const OR_NULL = (value: string | null): string => value ?? "";

export async function GET(
  request: Request,
  context: { params: Promise<{ locale: string; orgSlug: string; eventId: string }> },
): Promise<Response> {
  const { orgSlug, eventId } = await context.params;
  const query = new URL(request.url).searchParams;
  const type = query.get("type");
  if (type === null || !EXPORT_TYPES.includes(type as ExportType)) {
    return Response.json({ error: "bad_type" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user === null) {
    return Response.json({ error: "not_authenticated" }, { status: 401 });
  }

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "export_data")) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  if (!UUID_PATTERN.test(eventId)) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, slug, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const scope = type === "history" || type === "staff" ? Object.fromEntries(query) : {};
  const { filters, rangeInvalid } = readReportFilters(scope, eventTimeZone(event.timezone));
  if (rangeInvalid) return Response.json({ error: "invalid_range" }, { status: 400 });
  const rows = await buildRows(supabase, event.id, org.id, type as ExportType, filters);
  if (rows === null) {
    // A door that will not vouch is no export, never half of one (the all-or-nothing rule the
    // readers carry): the honest answer is a 500 and the organizer's retry, not a file that
    // quietly dropped a row.
    return Response.json({ error: "export_failed" }, { status: 500 });
  }

  const csv = toCsv(rows);
  const date = new Date().toISOString().slice(0, 10);
  const filename = `${event.slug}-${type}-${date}.csv`;
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

// ---------------------------------------------------------------------------
// The four walks
// ---------------------------------------------------------------------------

/** The history door's cursor walk, to exhaustion: the same 50-row pages the view pages
 *  through, the same (received_at, id) cursor, the same all-or-nothing reader — never a second
 *  query path. Null on any failure; the caller answers 500. */
async function walkHistory(
  supabase: Awaited<ReturnType<typeof createClient>>,
  eventId: string,
  filters: HistoryFilters,
): Promise<ScanHistoryRow[] | null> {
  const rows: ScanHistoryRow[] = [];
  let before: string | null = null;
  let beforeId: string | null = null;
  for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
    const { data, error } = await supabase.rpc("list_scan_history_v3", historyArgs(eventId, {
      ...filters, before, beforeId,
    }));
    if (error !== null) return null;
    const read = readScanHistoryRows(data);
    if (read === null) return null;
    rows.push(...read);
    if (read.length < HISTORY_PAGE_SIZE) return rows;
    const last = read[read.length - 1];
    if (last === undefined || (last.receivedAt === before && last.id === beforeId)) return null;
    before = last.receivedAt;
    beforeId = last.id;
  }
  return null;
}

async function buildRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  eventId: string,
  orgId: string,
  type: ExportType,
  filters: HistoryFilters,
): Promise<readonly (readonly string[])[] | null> {
  if (type === "orders") return loadOrderRows(supabase, eventId);

  if (type === "history") {
    const history = await walkHistory(supabase, eventId, filters);
    if (history === null) return null;
    return [
      [
        "received_at",
        "scanned_at",
        "holder",
        "type",
        "order",
        "result",
        "reason",
        "entries",
        "staff",
        "device",
        "gate",
        "offline",
        "not_in_pack",
        "over_limit",
        "reversal_id",
        "reversed_at",
        "entries_restored",
        "net_entries",
      ],
      ...history.map((row) => [
        row.receivedAt,
        OR_NULL(row.scannedAt),
        spreadsheetText(OR_NULL(row.holder)),
        spreadsheetText(OR_NULL(row.typeName)),
        spreadsheetText(OR_NULL(row.orderRef)),
        row.result,
        OR_NULL(row.rejectReason),
        String(row.entries),
        spreadsheetText(OR_NULL(row.staffEmail)),
        OR_NULL(row.device),
        spreadsheetText(OR_NULL(row.gate)),
        YES_NO(row.syncedOffline),
        YES_NO(row.notInPack),
        YES_NO(row.overLimit),
        OR_NULL(row.reversalId ?? null),
        OR_NULL(row.reversedAt ?? null),
        row.reversalId === undefined ? "" : String(row.reversalId === null ? 0 : row.entries),
        row.reversalId === undefined ? "" :
          String(row.reversalId === null && (row.result === "admitted" || row.result === "manual_admitted")
            ? row.entries : 0),
      ]),
    ];
  }

  if (type === "staff") {
    const { data, error } = await supabase.rpc("get_event_door_analytics", doorArgs(eventId, filters));
    if (error !== null) return null;
    const report = readScanReport(data);
    if (report === null) return null;
    return [
      ["email", "scans", "entries", "rejected", "first_scan", "last_scan", "gates", "devices"],
      ...report.byStaff.map((row) => [
        spreadsheetText(OR_NULL(row.email)),
        String(row.scans),
        String(row.entries),
        String(row.rejected),
        OR_NULL(row.firstScan),
        OR_NULL(row.lastScan),
        spreadsheetText(row.gates.join("; ")),
        row.devices.join("; "),
      ]),
    ];
  }

  if (type === "alerts") {
    // The same read the report page's list makes, under the alerts table's own RLS, with the
    // acting members' e-mails resolved through the existing members door.
    const [alertsRead, membersRead] = await Promise.all([
      supabase
        .from("over_admission_alerts")
        .select(
          "id, ticket_id, entries, entries_admitted, excess, status, first_detected_at, acknowledged_at, acknowledged_by, resolved_at, resolved_by, note, tickets ( holder_name, orders ( reference ) )",
        )
        .eq("event_id", eventId)
        .order("first_detected_at", { ascending: false }),
      supabase.rpc("list_team_members", { p_org: orgId }),
    ]);
    if (alertsRead.error !== null) return null;
    const alerts = readAlertListRows(alertsRead.data);
    if (alerts === null) return null;

    const emails = new Map<string, string>();
    if (membersRead.error === null && Array.isArray(membersRead.data)) {
      for (const row of membersRead.data) {
        if (typeof row !== "object" || row === null) continue;
        const record = row as Record<string, unknown>;
        const id = record.member_user_id;
        const email = record.member_email;
        if (typeof id === "string" && typeof email === "string" && email !== "") {
          emails.set(id, email);
        }
      }
    }

    return [
      [
        "holder",
        "order",
        "allowance",
        "admitted",
        "excess",
        "status",
        "detected",
        "acknowledged_at",
        "acknowledged_by",
        "resolved_at",
        "resolved_by",
        "note",
      ],
      ...alerts.map((row) => [
        spreadsheetText(OR_NULL(row.holder)),
        spreadsheetText(OR_NULL(row.orderRef)),
        String(row.allowance),
        String(row.admitted),
        String(row.excess),
        row.status,
        OR_NULL(row.firstDetectedAt),
        OR_NULL(row.acknowledgedAt),
        spreadsheetText(row.acknowledgedBy === null ? "" : (emails.get(row.acknowledgedBy) ?? "")),
        OR_NULL(row.resolvedAt),
        spreadsheetText(row.resolvedBy === null ? "" : (emails.get(row.resolvedBy) ?? "")),
        spreadsheetText(OR_NULL(row.note)),
      ]),
    ];
  }

  if (type === "attendees") {
    const tickets = await loadTicketRows(supabase, eventId);
    if (tickets === null) return null;
    return [
      ["holder", "order", "type", "allowance", "voided"],
      ...tickets.map((row) => [
        spreadsheetText(OR_NULL(row.holder)), spreadsheetText(OR_NULL(row.orderRef)),
        spreadsheetText(OR_NULL(row.typeName)), String(row.allowance), YES_NO(row.voided),
      ]),
    ];
  }

  const [tickets, history] = await Promise.all([
    loadTicketRows(supabase, eventId),
    walkHistory(supabase, eventId, filters),
  ]);
  if (tickets === null || history === null) return null;

  const scanCounts = new Map<string, number>();
  for (const scan of history) {
    if (scan.ticketId === null) continue;
    scanCounts.set(scan.ticketId, (scanCounts.get(scan.ticketId) ?? 0) + 1);
  }

  return [
    ["holder", "order", "type", "allowance", "admitted", "scans", "over_limit", "voided"],
    ...tickets.map((row) => [
      spreadsheetText(OR_NULL(row.holder)),
      spreadsheetText(OR_NULL(row.orderRef)),
      spreadsheetText(OR_NULL(row.typeName)),
      String(row.allowance),
      String(row.entriesUsed),
      String(scanCounts.get(row.id) ?? 0),
      YES_NO(row.overLimit),
      YES_NO(row.voided),
    ]),
  ];
}
