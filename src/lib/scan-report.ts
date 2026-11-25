// The reconciliation report's read side (3.6 Part 2, RPT-07/RPT-09 + SCN-13): skeptical readers
// for the three new doors' answers — get_scan_report's one jsonb, list_scan_history's rows, and
// the alerts table's rows (the lifecycle list, read under the table's own RLS the devices-panel
// way) — plus the banner's arithmetic. Pure code, no I/O: the page decides, this file is the
// decision's arithmetic, and the unit tests drive the real rules without a server.
//
// THE READERS' ONE RULE (readEventPack's own): all-or-nothing. A wounded row poisons the whole
// list, because a report an organizer may act on must never be a report that quietly dropped a
// row — the devices panel's own words, and the reason a partial history page reads as a failed
// page, never as a shorter log.
//
// WHAT THE DOORS OFFER (the migration 20261204120000_scan_report.sql header is the spec):
//   public.get_scan_report(p_event) -> one jsonb {totals, by_gate, by_device, by_staff, alerts}
//   public.list_scan_history(p_event, …) -> 50 rows, scan_-prefixed columns, newest first
//   public.over_admission_alerts — the alerts list read directly under its own SELECT policy
//     (owner/manager/admin read; the presses' UPDATE policy is the same set minus admin).
//
// THE WIRE NAMES are the doors' own (snake_case keys, whole-uuid strings, ISO instants); the
// types here are the app's (camelCase, null honesty). One reader, one mapping, never two.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The result words schema v0's own enum spells (the reject reasons are its second enum). */
export type ScanResultWord = "admitted" | "manual_admitted" | "cancelled" | "rejected";
export type ScanRejectReason = "invalid" | "forged" | "wrong_event" | "voided" | "all_used";

export const SCAN_RESULT_WORDS = ["admitted", "manual_admitted", "cancelled", "rejected"] as const;
export const SCAN_REJECT_REASONS = ["invalid", "forged", "wrong_event", "voided", "all_used"] as const;

/** Reads a result word back from an untrusted value; the page's guard, like isOrderStatus. */
export function isScanResultWord(value: unknown): value is ScanResultWord {
  return SCAN_RESULT_WORDS.includes(value as ScanResultWord);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readWord(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function readInstant(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || Number.isNaN(Date.parse(value))) return null;
  return value;
}

/** A whole count ≥ 0 (the doors' own arithmetic; a wounded number is never clamped). */
function readCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

function readBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

// ---------------------------------------------------------------------------
// get_scan_report's answer
// ---------------------------------------------------------------------------

/** SCN-13's "duplicates", the honest word: scans beyond the FIRST on the same ticket. */
export type ScanRepeatReads = { reads: number; tickets: number };

export type ScanReportTotals = {
  scans: number;
  entriesAdmitted: number;
  /** SCN-14: historical admissions reversed by supervisors. */
  reversedAdmissions?: number;
  /** Total entries restored by those reversals. */
  entriesRestored?: number;
  uniqueTickets: number;
  admitted: number;
  manualAdmitted: number;
  cancelled: number;
  rejected: number;
  byRejectReason: Record<ScanRejectReason, number>;
  notInPack: number;
  repeatReads: ScanRepeatReads;
};

export type ScanReportGateRow = { gate: string | null; scans: number; entries: number };
export type ScanReportDeviceRow = { device: string | null; scans: number; entries: number };
export type ScanReportStaffRow = {
  /** The staff member's user id — the row's key, the resolver of nothing by itself. */
  staff: string;
  /** The e-mail joined from auth.users at read time (the list_team_members precedent). */
  email: string | null;
  scans: number;
  entries: number;
  rejected: number;
  firstScan: string | null;
  lastScan: string | null;
  gates: string[];
  devices: string[];
};

export type ScanReportAlerts = {
  open: number;
  acknowledged: number;
  resolved: number;
  /** The excess carried by the live alerts (open + acknowledged) — the banner's own number. */
  liveExcess: number;
};

export type ScanReport = {
  totals: ScanReportTotals;
  byGate: ScanReportGateRow[];
  byDevice: ScanReportDeviceRow[];
  byStaff: ScanReportStaffRow[];
  alerts: ScanReportAlerts;
};

function readRejectReasonCounts(value: unknown): Record<ScanRejectReason, number> | null {
  if (!isObject(value)) return null;
  const counts = {} as Record<ScanRejectReason, number>;
  for (const reason of SCAN_REJECT_REASONS) {
    const count = readCount(value[reason]);
    if (count === null) return null;
    counts[reason] = count;
  }
  return counts;
}

function readRepeatReads(value: unknown): ScanRepeatReads | null {
  if (!isObject(value)) return null;
  const reads = readCount(value.reads);
  const tickets = readCount(value.tickets);
  if (reads === null || tickets === null) return null;
  return { reads, tickets };
}

function readTotals(value: unknown): ScanReportTotals | null {
  if (!isObject(value)) return null;
  const byRejectReason = readRejectReasonCounts(value.by_reject_reason);
  const repeatReads = readRepeatReads(value.repeat_reads);
  if (byRejectReason === null || repeatReads === null) return null;
  const fields = {
    scans: readCount(value.scans),
    entriesAdmitted: readCount(value.entries_admitted),
    uniqueTickets: readCount(value.unique_tickets),
    admitted: readCount(value.admitted),
    manualAdmitted: readCount(value.manual_admitted),
    cancelled: readCount(value.cancelled),
    rejected: readCount(value.rejected),
    notInPack: readCount(value.not_in_pack),
  };
  for (const count of Object.values(fields)) {
    if (count === null) return null;
  }
  // SCN-14: legacy reports may omit both reversal totals. New reports must
  // provide both, with consistent non-negative integer counts.
  if (value.reversed_admissions === undefined && value.entries_restored === undefined) {
    return { ...fields, byRejectReason, repeatReads } as ScanReportTotals;
  }
  const reversedAdmissions = readCount(value.reversed_admissions);
  const entriesRestored = readCount(value.entries_restored);
  if (reversedAdmissions === null || entriesRestored === null || entriesRestored < reversedAdmissions || (reversedAdmissions === 0 && entriesRestored !== 0) || reversedAdmissions > Number(fields.admitted) + Number(fields.manualAdmitted)) {
    return null;
  }
  return { ...fields, byRejectReason, repeatReads, reversedAdmissions, entriesRestored } as ScanReportTotals;
}

function readWordList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const words: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry === "") return null;
    words.push(entry);
  }
  return words;
}

function readGateRows(value: unknown): ScanReportGateRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: ScanReportGateRow[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return null;
    const gate = entry.gate === null ? null : readWord(entry.gate);
    const scans = readCount(entry.scans);
    const entries = readCount(entry.entries);
    if (gate === undefined || scans === null || entries === null) return null;
    rows.push({ gate, scans, entries });
  }
  return rows;
}

function readDeviceRows(value: unknown): ScanReportDeviceRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: ScanReportDeviceRow[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return null;
    const device = readUuid(entry.device);
    const scans = readCount(entry.scans);
    const entries = readCount(entry.entries);
    if ((entry.device !== null && device === null) || scans === null || entries === null) return null;
    rows.push({ device, scans, entries });
  }
  return rows;
}

function readStaffRows(value: unknown): ScanReportStaffRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: ScanReportStaffRow[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return null;
    const staff = readUuid(entry.staff);
    const email = entry.email === null ? null : readWord(entry.email);
    const scans = readCount(entry.scans);
    const entries = readCount(entry.entries);
    const rejected = readCount(entry.rejected);
    const firstScan = readInstant(entry.first_scan);
    const lastScan = readInstant(entry.last_scan);
    const gates = readWordList(entry.gates);
    const devices = entry.devices === null ? [] : readUuidList(entry.devices);
    if (
      staff === null ||
      email === undefined ||
      scans === null ||
      entries === null ||
      rejected === null ||
      firstScan === null ||
      lastScan === null ||
      gates === null ||
      devices === null
    ) {
      return null;
    }
    rows.push({ staff, email, scans, entries, rejected, firstScan, lastScan, gates, devices });
  }
  return rows;
}

function readUuidList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  for (const entry of value) {
    const id = readUuid(entry);
    if (id === null) return null;
    ids.push(id);
  }
  return ids;
}

function readAlertsSummary(value: unknown): ScanReportAlerts | null {
  if (!isObject(value)) return null;
  const fields = {
    open: readCount(value.open),
    acknowledged: readCount(value.acknowledged),
    resolved: readCount(value.resolved),
    liveExcess: readCount(value.live_excess),
  };
  for (const count of Object.values(fields)) {
    if (count === null) return null;
  }
  return fields as ScanReportAlerts;
}

/** get_scan_report's jsonb, all-or-nothing: a wounded body is no report, never half of one. */
export function readScanReport(value: unknown): ScanReport | null {
  if (!isObject(value)) return null;
  const totals = readTotals(value.totals);
  const byGate = readGateRows(value.by_gate);
  const byDevice = readDeviceRows(value.by_device);
  const byStaff = readStaffRows(value.by_staff);
  const alerts = readAlertsSummary(value.alerts);
  if (totals === null || byGate === null || byDevice === null || byStaff === null || alerts === null) {
    return null;
  }
  return { totals, byGate, byDevice, byStaff, alerts };
}

// ---------------------------------------------------------------------------
// list_scan_history's rows (RPT-07's log)
// ---------------------------------------------------------------------------

export type ScanHistoryRow = {
  id: string;
  receivedAt: string;
  /** The device's own clock (§6.4: the server keeps it, the drift is the door's own honesty). */
  scannedAt: string | null;
  result: ScanResultWord;
  rejectReason: ScanRejectReason | null;
  entries: number;
  gate: string | null;
  device: string | null;
  staffEmail: string | null;
  ticketId: string | null;
  holder: string | null;
  typeName: string | null;
  orderRef: string | null;
  syncedOffline: boolean;
  notInPack: boolean;
  /** RPT-07's highlight: a row that pushed its ticket past the allowance. */
  overLimit: boolean;
  /** SCN-14: confirmed reversal metadata; absent on legacy history responses. */
  reversalId?: string | null;
  reversedAt?: string | null;
};

const RESULT_WORDS_SET = new Set<string>(SCAN_RESULT_WORDS);
const REJECT_REASONS_SET = new Set<string>(SCAN_REJECT_REASONS);

function readResultWord(value: unknown): ScanResultWord | null {
  return typeof value === "string" && RESULT_WORDS_SET.has(value) ? (value as ScanResultWord) : null;
}

function readRejectReason(value: unknown): ScanRejectReason | null {
  return typeof value === "string" && REJECT_REASONS_SET.has(value) ? (value as ScanRejectReason) : null;
}

/** The history door's rows, all-or-nothing: a log that dropped a row is a log that lies. */
export function readScanHistoryRows(value: unknown): ScanHistoryRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: ScanHistoryRow[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return null;
    const id = readUuid(entry.scan_id);
    const receivedAt = readInstant(entry.scan_received_at);
    const scannedAt = entry.scan_scanned_at === null ? null : readInstant(entry.scan_scanned_at);
    const result = readResultWord(entry.scan_result);
    const rejectReason = entry.scan_reject_reason === null ? null : readRejectReason(entry.scan_reject_reason);
    const entries = readCount(entry.scan_entries);
    const gate = entry.scan_gate === null ? null : readWord(entry.scan_gate);
    const device = entry.scan_device === null ? null : readUuid(entry.scan_device);
    const staffEmail = entry.scan_staff_email === null ? null : readWord(entry.scan_staff_email);
    const ticketId = entry.scan_ticket_id === null ? null : readUuid(entry.scan_ticket_id);
    const holder = entry.scan_holder === null ? null : readWord(entry.scan_holder);
    const typeName = entry.scan_type_name === null ? null : readWord(entry.scan_type_name);
    const orderRef = entry.scan_order_ref === null ? null : readWord(entry.scan_order_ref);
    const syncedOffline = readBoolean(entry.scan_synced_offline);
    const notInPack = readBoolean(entry.scan_not_in_pack);
    const overLimit = readBoolean(entry.scan_over_limit);
    if (
      id === null ||
      receivedAt === null ||
      scannedAt === undefined ||
      result === null ||
      rejectReason === undefined ||
      entries === null ||
      gate === undefined ||
      device === undefined ||
      staffEmail === undefined ||
      ticketId === undefined ||
      holder === undefined ||
      typeName === undefined ||
      orderRef === undefined ||
      syncedOffline === null ||
      notInPack === null ||
      overLimit === null
    ) {
      return null;
    }
    // The reason rides exactly the rejected rows, exactly the rejected rows only.
    if (result === "rejected" ? rejectReason === null : rejectReason !== null) return null;

    // SCN-14: legacy rows omit both fields; reversal-aware rows carry
    // either two nulls or a valid reversal identity and timestamp.
    let reversal: Pick<ScanHistoryRow, "reversalId" | "reversedAt"> = {};
    if (entry.scan_reversal_id !== undefined || entry.scan_reversed_at !== undefined) {
      if (entry.scan_reversal_id === null && entry.scan_reversed_at === null) {
        reversal = { reversalId: null, reversedAt: null };
      } else {
        const reversalId = readUuid(entry.scan_reversal_id);
        const reversedAt = readInstant(entry.scan_reversed_at);
        if (reversalId === null || reversedAt === null || reversalId.toLowerCase() === id.toLowerCase() || ticketId === null || entries <= 0 || (result !== "admitted" && result !== "manual_admitted") || Date.parse(reversedAt) < Date.parse(receivedAt)) {
          return null;
        }
        reversal = { reversalId, reversedAt };
      }
    }
    rows.push({
      ...reversal,
      id,
      receivedAt,
      scannedAt,
      result,
      rejectReason,
      entries,
      gate,
      device,
      staffEmail,
      ticketId,
      holder,
      typeName,
      orderRef,
      syncedOffline,
      notInPack,
      overLimit,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The alerts list (the lifecycle's rows, read under the table's own RLS)
// ---------------------------------------------------------------------------

export const ALERT_STATUSES = ["open", "acknowledged", "resolved"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** Reads a status word back from an untrusted value. */
export function isAlertStatus(value: unknown): value is AlertStatus {
  return ALERT_STATUSES.includes(value as AlertStatus);
}

const ALERT_STATUSES_SET = new Set<string>(ALERT_STATUSES);

function readAlertStatus(value: unknown): AlertStatus | null {
  return typeof value === "string" && ALERT_STATUSES_SET.has(value) ? (value as AlertStatus) : null;
}

/** The badge's own tone: red while it waits for a human, amber while one has seen it, green
 *  once it is closed — the lifecycle's own colors, never a second spelling of the status. */
export function alertTone(status: AlertStatus): "red" | "amber" | "emerald" {
  if (status === "open") return "red";
  if (status === "acknowledged") return "amber";
  return "emerald";
}

export type AlertListRow = {
  id: string;
  ticketId: string;
  /** Joined from the ticket row under its own read policy; null when the join came back empty. */
  holder: string | null;
  orderRef: string | null;
  /** The ticket's allowance (the alert's own `entries` column). */
  allowance: number;
  admitted: number;
  excess: number;
  status: AlertStatus;
  firstDetectedAt: string | null;
  acknowledgedAt: string | null;
  /** The acknowledging/acting member's user id; the page resolves the e-mail beside it. */
  acknowledgedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  note: string | null;
};

/** The alerts table's rows (with the ticket embedded), all-or-nothing. */
export function readAlertListRows(value: unknown): AlertListRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: AlertListRow[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return null;
    const id = readUuid(entry.id);
    const ticketId = readUuid(entry.ticket_id);
    const allowance = readCount(entry.entries);
    const admitted = readCount(entry.entries_admitted);
    const excess = readCount(entry.excess);
    const status = readAlertStatus(entry.status);
    const firstDetectedAt = readInstant(entry.first_detected_at);
    const acknowledgedAt = entry.acknowledged_at === null ? null : readInstant(entry.acknowledged_at);
    const acknowledgedBy = entry.acknowledged_by === null ? null : readUuid(entry.acknowledged_by);
    const resolvedAt = entry.resolved_at === null ? null : readInstant(entry.resolved_at);
    const resolvedBy = entry.resolved_by === null ? null : readUuid(entry.resolved_by);
    const note = entry.note === null ? null : readWord(entry.note);
    if (
      id === null ||
      ticketId === null ||
      allowance === null ||
      allowance === 0 ||
      admitted === null ||
      excess === null ||
      status === null ||
      firstDetectedAt === null ||
      acknowledgedAt === undefined ||
      acknowledgedBy === undefined ||
      resolvedAt === undefined ||
      resolvedBy === undefined ||
      note === undefined
    ) {
      return null;
    }
    // The table's own check, mirrored verbatim (never closed without a note, RPT-09): an open
    // row may carry none, a non-open row must carry one.
    if (status !== "open" && note === null) return null;
    const ticket = isObject(entry.tickets) ? entry.tickets : null;
    const holder = ticket === null ? null : ticket.holder_name === null ? null : readWord(ticket.holder_name);
    const order = ticket !== null && isObject(ticket.orders) ? ticket.orders : null;
    const orderRef = order === null ? null : order.reference === null ? null : readWord(order.reference);
    if (holder === undefined || orderRef === undefined) return null;
    rows.push({
      id,
      ticketId,
      holder,
      orderRef,
      allowance,
      admitted,
      excess,
      status,
      firstDetectedAt,
      acknowledgedAt,
      acknowledgedBy,
      resolvedAt,
      resolvedBy,
      note,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The export's ticket rows (the `report` CSV's core, DECISION 7)
// ---------------------------------------------------------------------------

/** One ticket of the reconciliation core: holder, order reference, type, allowance, the
 *  ledger's admitted count, the over-limit flag and the voided state. The scan COUNT is folded
 *  from the history door's own walk, never a second query path. */
export type TicketExportRow = {
  id: string;
  holder: string | null;
  orderRef: string | null;
  typeName: string | null;
  allowance: number;
  /** The ledger's entries_used (the maintained truth 3.4's sync keeps). */
  entriesUsed: number;
  overLimit: boolean;
  voided: boolean;
};

/** The tickets read under their own RLS (owner/manager read — exactly the export route's
 *  gate), all-or-nothing. */
export function readTicketExportRows(value: unknown): TicketExportRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: TicketExportRow[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return null;
    const id = readUuid(entry.id);
    const holder = entry.holder_name === null ? null : readWord(entry.holder_name);
    const order = isObject(entry.orders) ? entry.orders : null;
    const orderRef = order === null ? null : order.reference === null ? null : readWord(order.reference);
    const type = isObject(entry.ticket_types) ? entry.ticket_types : null;
    const typeName = type === null ? null : type.name === null ? null : readWord(type.name);
    const allowance = readCount(entry.entries);
    const entriesUsed = readCount(entry.entries_used);
    const overLimit = readBoolean(entry.over_limit);
    const status = entry.status === "voided" ? true : entry.status === "issued" ? false : null;
    if (
      id === null ||
      holder === undefined ||
      orderRef === undefined ||
      typeName === undefined ||
      allowance === null ||
      allowance === 0 ||
      entriesUsed === null ||
      overLimit === null ||
      status === null
    ) {
      return null;
    }
    rows.push({ id, holder, orderRef, typeName, allowance, entriesUsed, overLimit, voided: status });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The dashboard banner's arithmetic (RPT-09)
// ---------------------------------------------------------------------------

/** The banner's own two numbers: the live alerts (open or acknowledged — both wait for a human)
 *  and the excess they carry together. One rule, one number: the report's own liveExcess is the
 *  same arithmetic, so the banner and the report can never disagree. */
export type AlertBannerFacts = { count: number; excess: number };

/** Reads the alerts table's rows (status and excess are all the banner needs) into the banner's
 *  two numbers, or null when the read failed or any row is wounded: a block that will not vouch
 *  draws no line — the report page and the e-mail are the alert's durable surfaces, and a banner
 *  that guessed would cry wolf in the one color the door owns. */
export function readAlertBanner(value: unknown): AlertBannerFacts | null {
  if (!Array.isArray(value)) return null;
  let count = 0;
  let excess = 0;
  for (const entry of value) {
    if (!isObject(entry)) return null;
    const status = readAlertStatus(entry.status);
    const rowExcess = readCount(entry.excess);
    if (status === null || rowExcess === null) return null;
    if (status === "open" || status === "acknowledged") {
      count += 1;
      excess += rowExcess;
    }
  }
  return { count, excess };
}

export type DoorProgress = { allowed: number; admitted: number; unused: number };

type FlowBucket = { at: string; entries: number };
type StaffDeviceRow = {
  staff: string;
  gate: string | null;
  device: string | null;
  scans: number;
  entries: number;
  rejected: number;
  lastSyncAt: string | null;
  pendingScans: number | null;
};

export type DoorAnalytics = {
  progress: DoorProgress;
  flow: FlowBucket[];
  staffBreakdown: StaffDeviceRow[];
};

export function readDoorProgress(value: unknown): DoorProgress | null {
  if (!isObject(value) || !isObject(value.progress)) return null;
  const { allowed, admitted, unused } = value.progress;
  const limits = readCount(allowed);
  const entries = readCount(admitted);
  const left = readCount(unused);
  return limits === null || entries === null || left === null
    ? null
    : { allowed: limits, admitted: entries, unused: left };
}

export function readDoorAnalytics(value: unknown): DoorAnalytics | null {
  if (!isObject(value) || !Array.isArray(value.flow) || !Array.isArray(value.staff_breakdown)) return null;
  const progress = readDoorProgress(value);
  if (progress === null) return null;
  const flow: FlowBucket[] = [];
  for (const row of value.flow) {
    if (!isObject(row)) return null;
    const at = readInstant(row.bucket_at);
    const entries = readCount(row.entries);
    if (at === null || entries === null) return null;
    flow.push({ at, entries });
  }
  const staffBreakdown: StaffDeviceRow[] = [];
  for (const row of value.staff_breakdown) {
    if (!isObject(row)) return null;
    const staff = readUuid(row.staff);
    const gate = readWord(row.gate);
    const device = readUuid(row.device);
    const scans = readCount(row.scans);
    const entries = readCount(row.entries);
    const rejected = readCount(row.rejected);
    const lastSyncAt = readInstant(row.last_sync_at);
    const pendingScans = readCount(row.pending_scans);
    if (staff === null || scans === null || entries === null || rejected === null
      || (row.gate !== null && gate === null) || (row.device !== null && device === null)
      || (row.last_sync_at !== null && lastSyncAt === null)
      || (row.pending_scans !== null && pendingScans === null)) return null;
    staffBreakdown.push({ staff, gate, device, scans, entries, rejected, lastSyncAt, pendingScans });
  }
  return { progress, flow, staffBreakdown };
}
