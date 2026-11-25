import { can, type OrgRole } from "@/lib/permissions";
import { toCsv } from "@/lib/csv";
import {
  readAlertListRows,
  readScanHistoryRows,
  readScanReport,
  readTicketExportRows,
  type ScanHistoryRow,
} from "@/lib/scan-report";
import { createClient } from "@/lib/supabase/server";

// GET /dashboard/{org}/events/{event}/report/export?type=report|history|staff|alerts — 3.6 Part
// 3, DECISION 7: the reconciliation's four CSV walks. A plain Next route handler on the cookie
// session, in front of the SAME doors the view reads:
//
//   report   ONE ROW PER TICKET — the reconciliation core: holder, order reference, type,
//            allowance, the ledger's entries admitted, the scan count FOLDED FROM THE HISTORY
//            DOOR'S OWN WALK (never a second query path), over_limit, voided. The tickets are
//            read under their own RLS (owner/manager read — exactly this route's gate).
//   history  one row per scan, the door walked BY CURSOR to exhaustion — the same 50-row pages
//            the view pages through, the same cursor, never a second query path.
//   staff    the report door's byStaff block, verbatim.
//   alerts   one row per alert, open AND closed (§6.7 rule 5 verbatim), read under the alerts
//            table's own RLS — the same read the report page's list makes.
//
// WHO MAY CALL IT: owner and manager (export_data — the capability that has waited since
// schema v0's permissions). A wrong or foreign address answers the same 404 as the pages, so
// nobody can tell the route exists; a signed-out caller (unreachable through the UI, which
// only draws the link on the report page) answers the scan routes' own 401.
//
// THE HEADERS are machine words, never translated (the audit trail's own rule: a file is what
// HAPPENED, in the one spelling every door wrote), and the values are the doors' own words —
// ISO instants, the enum's result and reason words, full uuids (a CSV is data, not a screen:
// no short ids, no localized clocks). Booleans ride as yes/no, the spreadsheet's own word.
//
// no-store: an export is a moment in time, never an HTTP-cacheable one.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EXPORT_TYPES = ["report", "history", "staff", "alerts"] as const;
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
  const type = new URL(request.url).searchParams.get("type");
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

  const rows = await buildRows(supabase, event.id, org.id, type as ExportType);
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
): Promise<ScanHistoryRow[] | null> {
  const rows: ScanHistoryRow[] = [];
  let before: string | null = null;
  let beforeId: string | null = null;
  for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
    const { data, error } = await supabase.rpc("list_scan_history_v2", {
      p_event: eventId,
      p_query: null,
      p_result: null,
      p_gate: null,
      p_device: null,
      p_staff: null,
      p_before: before,
      p_before_id: beforeId,
    });
    if (error !== null) return null;
    const read = readScanHistoryRows(data);
    if (read === null) return null;
    rows.push(...read);
    if (read.length < HISTORY_PAGE_SIZE) return rows;
    const last = read[read.length - 1];
    if (last === undefined) return null;
    before = last.receivedAt;
    beforeId = last.id;
  }
  // The cap itself is the honest end: NFR-03's scale doubled, and a walk that would not stop
  // is a bug, not a download.
  return rows;
}

async function buildRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  eventId: string,
  orgId: string,
  type: ExportType,
): Promise<readonly (readonly string[])[] | null> {
  if (type === "history") {
    const history = await walkHistory(supabase, eventId);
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
        OR_NULL(row.holder),
        OR_NULL(row.typeName),
        OR_NULL(row.orderRef),
        row.result,
        OR_NULL(row.rejectReason),
        String(row.entries),
        OR_NULL(row.staffEmail),
        OR_NULL(row.device),
        OR_NULL(row.gate),
        YES_NO(row.syncedOffline),
        YES_NO(row.notInPack),
        YES_NO(row.overLimit),
        OR_NULL(row.reversalId ?? null),
        OR_NULL(row.reversedAt ?? null),
        row.reversalId === undefined ? "" : String(row.reversalId === null ? 0 : row.entries),
        row.reversalId === undefined ? "" : String(row.reversalId === null ? row.entries : 0),
      ]),
    ];
  }

  if (type === "staff") {
    const { data, error } = await supabase.rpc("get_scan_report", { p_event: eventId });
    if (error !== null) return null;
    const report = readScanReport(data);
    if (report === null) return null;
    return [
      ["email", "scans", "entries", "rejected", "first_scan", "last_scan", "gates", "devices"],
      ...report.byStaff.map((row) => [
        OR_NULL(row.email),
        String(row.scans),
        String(row.entries),
        String(row.rejected),
        OR_NULL(row.firstScan),
        OR_NULL(row.lastScan),
        row.gates.join("; "),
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
        OR_NULL(row.holder),
        OR_NULL(row.orderRef),
        String(row.allowance),
        String(row.admitted),
        String(row.excess),
        row.status,
        OR_NULL(row.firstDetectedAt),
        OR_NULL(row.acknowledgedAt),
        row.acknowledgedBy === null ? "" : (emails.get(row.acknowledgedBy) ?? ""),
        OR_NULL(row.resolvedAt),
        row.resolvedBy === null ? "" : (emails.get(row.resolvedBy) ?? ""),
        OR_NULL(row.note),
      ]),
    ];
  }

  // type === "report": ONE ROW PER TICKET. The tickets under their own RLS, the scan counts
  // folded from the history door's own walk — never a second query path (DECISION 7's own
  // words), so the CSV's scan column and the view's history can never disagree.
  const [ticketsRead, history] = await Promise.all([
    supabase
      .from("tickets")
      .select(
        "id, holder_name, entries, entries_used, over_limit, status, orders ( reference ), ticket_types ( name )",
      )
      .eq("event_id", eventId)
      .order("issued_at", { ascending: true }),
    walkHistory(supabase, eventId),
  ]);
  if (ticketsRead.error !== null || history === null) return null;
  const tickets = readTicketExportRows(ticketsRead.data);
  if (tickets === null) return null;

  const scanCounts = new Map<string, number>();
  for (const scan of history) {
    if (scan.ticketId === null) continue;
    scanCounts.set(scan.ticketId, (scanCounts.get(scan.ticketId) ?? 0) + 1);
  }

  return [
    ["holder", "order", "type", "allowance", "admitted", "scans", "over_limit", "voided"],
    ...tickets.map((row) => [
      OR_NULL(row.holder),
      OR_NULL(row.orderRef),
      OR_NULL(row.typeName),
      String(row.allowance),
      String(row.entriesUsed),
      String(scanCounts.get(row.id) ?? 0),
      YES_NO(row.overLimit),
      YES_NO(row.voided),
    ]),
  ];
}
