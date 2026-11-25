// 3.6 Part 2: tests of the report's readers (src/lib/scan-report.ts) — the three doors'
// answers, read skeptically. The wire fixtures mirror the doors' own shapes (the migration's
// jsonb keys, the history door's scan_-prefixed columns, the alerts table's embedded ticket),
// so these tests pin the doors and the readers against each other.

import { describe, expect, it } from "vitest";
import {
  alertTone,
  isAlertStatus,
  isScanResultWord,
  readAlertBanner,
  readAlertListRows,
  readScanHistoryRows,
  readScanReport,
  readTicketExportRows,
} from "@/lib/scan-report";

const SCAN = "00000000-0000-0000-0000-000000a5c001";
const TICKET = "00000000-0000-0000-0000-000000a56002";
const STAFF = "00000000-0000-0000-0000-0000000a5a04";
const DEVICE = "00000000-0000-0000-0000-000000a5d001";
const ALERT = "00000000-0000-0000-0000-000000a5e001";

/** A whole, honest report answer, door-shaped. */
function reportAnswer(): Record<string, unknown> {
  return {
    totals: {
      scans: 9,
      entries_admitted: 6,
      unique_tickets: 3,
      admitted: 4,
      manual_admitted: 2,
      cancelled: 1,
      rejected: 2,
      by_reject_reason: { invalid: 1, forged: 0, wrong_event: 1, voided: 0, all_used: 0 },
      not_in_pack: 1,
      repeat_reads: { reads: 4, tickets: 2 },
    },
    by_gate: [{ gate: "Puerta A", scans: 9, entries: 6 }],
    by_device: [{ device: DEVICE, scans: 9, entries: 6 }],
    by_staff: [
      {
        staff: STAFF,
        email: "staff@hand.test",
        scans: 9,
        entries: 6,
        rejected: 2,
        first_scan: "2026-12-04T22:00:00+00:00",
        last_scan: "2026-12-04T23:30:00+00:00",
        gates: ["Puerta A"],
        devices: [DEVICE],
      },
    ],
    alerts: { open: 1, acknowledged: 0, resolved: 0, live_excess: 2 },
  };
}

describe("SCN-14 reversal totals", () => {
  function withTotals(fields: Record<string, unknown>) {
    const answer = reportAnswer();
    Object.assign(answer.totals as Record<string, unknown>, fields);
    return answer;
  }

  it("preserves legacy reports without inventing reversal totals", () => {
    const report = readScanReport(reportAnswer());
    expect(report).not.toBeNull();
    expect(report?.totals.reversedAdmissions).toBeUndefined();
    expect(report?.totals.entriesRestored).toBeUndefined();
  });

  it("reads confirmed zero reversal totals", () => {
    expect(readScanReport(withTotals({ reversed_admissions: 0, entries_restored: 0 }))?.totals).toMatchObject({ reversedAdmissions: 0, entriesRestored: 0 });
  });

  it("preserves group reversal counts and net attendance", () => {
    expect(readScanReport(withTotals({ reversed_admissions: 1, entries_restored: 3 }))?.totals).toMatchObject({ reversedAdmissions: 1, entriesRestored: 3, entriesAdmitted: 6 });
  });

  it.each([
    { reversed_admissions: 1 },
    { entries_restored: 1 },
    { reversed_admissions: -1, entries_restored: 2 },
    { reversed_admissions: 1.5, entries_restored: 2 },
    { reversed_admissions: 1, entries_restored: -1 },
    { reversed_admissions: 1, entries_restored: 1.5 },
    { reversed_admissions: 2, entries_restored: 1 },
    { reversed_admissions: 0, entries_restored: 1 },
    { reversed_admissions: 7, entries_restored: 7 },
    { reversed_admissions: "1", entries_restored: 2 },
    { reversed_admissions: null, entries_restored: null },
  ])("rejects malformed or inconsistent reversal totals: %j", (fields) => {
    expect(readScanReport(withTotals(fields))).toBeNull();
  });
});

describe("readScanReport", () => {
  it("reads a whole answer exactly, every block", () => {
    const report = readScanReport(reportAnswer());
    expect(report).not.toBeNull();
    expect(report?.totals.scans).toBe(9);
    expect(report?.totals.entriesAdmitted).toBe(6);
    expect(report?.totals.uniqueTickets).toBe(3);
    expect(report?.totals.admitted).toBe(4);
    expect(report?.totals.manualAdmitted).toBe(2);
    expect(report?.totals.cancelled).toBe(1);
    expect(report?.totals.rejected).toBe(2);
    expect(report?.totals.byRejectReason).toEqual({
      invalid: 1,
      forged: 0,
      wrong_event: 1,
      voided: 0,
      all_used: 0,
    });
    expect(report?.totals.notInPack).toBe(1);
    expect(report?.totals.repeatReads).toEqual({ reads: 4, tickets: 2 });
    expect(report?.byGate).toEqual([{ gate: "Puerta A", scans: 9, entries: 6 }]);
    expect(report?.byDevice).toEqual([{ device: DEVICE, scans: 9, entries: 6 }]);
    expect(report?.byStaff[0]?.email).toBe("staff@hand.test");
    expect(report?.byStaff[0]?.firstScan).toBe("2026-12-04T22:00:00+00:00");
    expect(report?.byStaff[0]?.gates).toEqual(["Puerta A"]);
    expect(report?.alerts).toEqual({ open: 1, acknowledged: 0, resolved: 0, liveExcess: 2 });
  });

  it("retains counts when a scan's device has been deleted", () => {
    const answer = reportAnswer();
    answer.by_device = [{ device: null, scans: 9, entries: 6 }];
    expect(readScanReport(answer)?.byDevice).toEqual([{ device: null, scans: 9, entries: 6 }]);
  });

  it("a null gate row and a null staff e-mail are facts, not wounds (the door's own honesty)", () => {
    const answer = reportAnswer();
    (answer.by_gate as Record<string, unknown>[])[0]!.gate = null;
    (answer.by_staff as Record<string, unknown>[])[0]!.email = null;
    const report = readScanReport(answer);
    expect(report?.byGate[0]?.gate).toBeNull();
    expect(report?.byStaff[0]?.email).toBeNull();
  });

  it("refuses the whole answer when any block is wounded — all-or-nothing, never half a report", () => {
    for (const wound of [
      (answer: Record<string, unknown>) => {
        answer.totals = null;
      },
      (answer: Record<string, unknown>) => {
        (answer.totals as Record<string, unknown>).scans = -1;
      },
      (answer: Record<string, unknown>) => {
        (answer.totals as Record<string, unknown>).by_reject_reason = { invalid: 1 };
      },
      (answer: Record<string, unknown>) => {
        (answer.totals as Record<string, unknown>).repeat_reads = { reads: "4", tickets: 2 };
      },
      (answer: Record<string, unknown>) => {
        answer.by_gate = "Puerta A";
      },
      (answer: Record<string, unknown>) => {
        (answer.by_device as Record<string, unknown>[])[0]!.device = "not-a-uuid";
      },
      (answer: Record<string, unknown>) => {
        (answer.by_staff as Record<string, unknown>[])[0]!.first_scan = "not-a-clock";
      },
      (answer: Record<string, unknown>) => {
        answer.alerts = { open: 1 };
      },
    ]) {
      const answer = reportAnswer();
      wound(answer);
      expect(readScanReport(answer)).toBeNull();
    }
    expect(readScanReport(null)).toBeNull();
    expect(readScanReport("nope")).toBeNull();
    expect(readScanReport([])).toBeNull();
  });
});

describe("readScanHistoryRows", () => {
  function historyRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      scan_id: SCAN,
      scan_received_at: "2026-12-04T23:00:00+00:00",
      scan_scanned_at: "2026-12-04T22:59:58+00:00",
      scan_result: "admitted",
      scan_reject_reason: null,
      scan_entries: 3,
      scan_gate: "Puerta A",
      scan_device: DEVICE,
      scan_staff_email: "staff@hand.test",
      scan_ticket_id: TICKET,
      scan_holder: "Familia",
      scan_type_name: "General",
      scan_order_ref: "SR0002",
      scan_synced_offline: true,
      scan_not_in_pack: false,
      scan_over_limit: true,
      ...overrides,
    };
  }

  const reversalId = "00000000-0000-0000-0000-000000a5f001";
  const reversedAt = "2026-12-04T23:00:20+00:00";
  const reversalFields = { scan_reversal_id: reversalId, scan_reversed_at: reversedAt };

  it("preserves the original group admission beside its confirmed reversal", () => {
    expect(readScanHistoryRows([historyRow(reversalFields)])?.[0]).toMatchObject({
      id: SCAN, result: "admitted", entries: 3, reversalId, reversedAt,
    });
  });

  it("supports reversed manual admissions", () => {
    expect(readScanHistoryRows([historyRow({ ...reversalFields, scan_result: "manual_admitted" })])?.[0]).toMatchObject({ reversalId, reversedAt });
  });

  it("distinguishes confirmed active admissions from legacy rows", () => {
    expect(readScanHistoryRows([historyRow({ scan_reversal_id: null, scan_reversed_at: null })])?.[0]).toMatchObject({ reversalId: null, reversedAt: null });
    const legacy = readScanHistoryRows([historyRow()])?.[0];
    expect(legacy).toBeDefined();
    expect(legacy?.reversalId).toBeUndefined();
    expect(legacy?.reversedAt).toBeUndefined();
  });

  it.each([
    { scan_reversal_id: reversalId },
    { scan_reversed_at: reversedAt },
    { ...reversalFields, scan_reversal_id: "invalid" },
    { ...reversalFields, scan_reversal_id: SCAN },
    { ...reversalFields, scan_reversed_at: "invalid" },
    { ...reversalFields, scan_reversed_at: "2026-12-04T22:59:59+00:00" },
    { ...reversalFields, scan_reversed_at: null },
    { ...reversalFields, scan_reversal_id: null },
    { ...reversalFields, scan_entries: 0 },
    { ...reversalFields, scan_ticket_id: null },
    { ...reversalFields, scan_result: "cancelled", scan_entries: 0 },
    { ...reversalFields, scan_result: "rejected", scan_reject_reason: "all_used", scan_entries: 0 },
  ])("rejects the entire history page containing invalid reversal metadata: %j", (fields) => {
    expect(readScanHistoryRows([historyRow(), historyRow(fields)])).toBeNull();
  });

  it("reads a whole row exactly, the joins included", () => {
    const rows = readScanHistoryRows([historyRow()]);
    expect(rows).not.toBeNull();
    expect(rows?.[0]?.id).toBe(SCAN);
    expect(rows?.[0]?.receivedAt).toBe("2026-12-04T23:00:00+00:00");
    expect(rows?.[0]?.scannedAt).toBe("2026-12-04T22:59:58+00:00");
    expect(rows?.[0]?.result).toBe("admitted");
    expect(rows?.[0]?.rejectReason).toBeNull();
    expect(rows?.[0]?.entries).toBe(3);
    expect(rows?.[0]?.gate).toBe("Puerta A");
    expect(rows?.[0]?.device).toBe(DEVICE);
    expect(rows?.[0]?.staffEmail).toBe("staff@hand.test");
    expect(rows?.[0]?.ticketId).toBe(TICKET);
    expect(rows?.[0]?.holder).toBe("Familia");
    expect(rows?.[0]?.typeName).toBe("General");
    expect(rows?.[0]?.orderRef).toBe("SR0002");
    expect(rows?.[0]?.syncedOffline).toBe(true);
    expect(rows?.[0]?.notInPack).toBe(false);
    expect(rows?.[0]?.overLimit).toBe(true);
  });

  it("the stranger rows keep their nulls (wrong-event and amber tickets land ticketless)", () => {
    const rows = readScanHistoryRows([
      historyRow({
        scan_ticket_id: null,
        scan_holder: null,
        scan_type_name: null,
        scan_order_ref: null,
        scan_result: "rejected",
        scan_reject_reason: "wrong_event",
        scan_entries: 0,
        scan_over_limit: false,
      }),
    ]);
    expect(rows?.[0]?.ticketId).toBeNull();
    expect(rows?.[0]?.holder).toBeNull();
    expect(rows?.[0]?.rejectReason).toBe("wrong_event");
  });

  it("the reason rides exactly the rejected rows — a reason on an admission is a wound", () => {
    expect(readScanHistoryRows([historyRow({ scan_reject_reason: "voided" })])).toBeNull();
    expect(
      readScanHistoryRows([historyRow({ scan_result: "rejected", scan_reject_reason: null })]),
    ).toBeNull();
  });

  it("refuses the whole page when any row is wounded — a log that dropped a row is a log that lies", () => {
    for (const wound of [
      { scan_id: "not-a-uuid" },
      { scan_received_at: "not-a-clock" },
      { scan_result: "bogus" },
      { scan_reject_reason: "bogus", scan_result: "rejected" },
      { scan_entries: -1 },
      { scan_synced_offline: "yes" },
      { scan_over_limit: null },
    ]) {
      expect(readScanHistoryRows([historyRow(), historyRow(wound)])).toBeNull();
    }
    expect(readScanHistoryRows(null)).toBeNull();
    expect(readScanHistoryRows({})).toBeNull();
  });

  it("an empty page is an empty log, not a failure", () => {
    expect(readScanHistoryRows([])).toEqual([]);
  });
});

describe("the alert list and its lifecycle words", () => {
  it("isAlertStatus knows the lifecycle's three words and nothing else", () => {
    expect(isAlertStatus("open")).toBe(true);
    expect(isAlertStatus("acknowledged")).toBe(true);
    expect(isAlertStatus("resolved")).toBe(true);
    expect(isAlertStatus("closed")).toBe(false);
    expect(isAlertStatus(1)).toBe(false);
  });

  it("isScanResultWord knows the enum's own words and nothing else", () => {
    expect(isScanResultWord("admitted")).toBe(true);
    expect(isScanResultWord("manual_admitted")).toBe(true);
    expect(isScanResultWord("cancelled")).toBe(true);
    expect(isScanResultWord("rejected")).toBe(true);
    expect(isScanResultWord("bogus")).toBe(false);
    expect(isScanResultWord(null)).toBe(false);
  });

  it("the tone is the lifecycle's own colors, one spelling each", () => {
    expect(alertTone("open")).toBe("red");
    expect(alertTone("acknowledged")).toBe("amber");
    expect(alertTone("resolved")).toBe("emerald");
  });
});

describe("readAlertListRows", () => {
  function alertRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: ALERT,
      ticket_id: TICKET,
      entries: 4,
      entries_admitted: 6,
      excess: 2,
      status: "open",
      first_detected_at: "2026-12-04T23:31:00+00:00",
      acknowledged_at: null,
      acknowledged_by: null,
      resolved_at: null,
      resolved_by: null,
      note: null,
      tickets: { holder_name: "Familia", orders: { reference: "SR0002" } },
      ...overrides,
    };
  }

  it("reads an open alert whole, the ticket's join included", () => {
    const rows = readAlertListRows([alertRow()]);
    expect(rows?.[0]?.id).toBe(ALERT);
    expect(rows?.[0]?.ticketId).toBe(TICKET);
    expect(rows?.[0]?.holder).toBe("Familia");
    expect(rows?.[0]?.orderRef).toBe("SR0002");
    expect(rows?.[0]?.allowance).toBe(4);
    expect(rows?.[0]?.admitted).toBe(6);
    expect(rows?.[0]?.excess).toBe(2);
    expect(rows?.[0]?.status).toBe("open");
    expect(rows?.[0]?.firstDetectedAt).toBe("2026-12-04T23:31:00+00:00");
    expect(rows?.[0]?.note).toBeNull();
  });

  it("a resolved alert carries its note and both names — one human saw it, another closed it", () => {
    const rows = readAlertListRows([
      alertRow({
        status: "resolved",
        acknowledged_at: "2026-12-04T23:40:00+00:00",
        acknowledged_by: STAFF,
        resolved_at: "2026-12-05T01:00:00+00:00",
        resolved_by: "00000000-0000-0000-0000-0000000a5a01",
        note: "Era la familia equivocada.",
      }),
    ]);
    expect(rows?.[0]?.status).toBe("resolved");
    expect(rows?.[0]?.note).toBe("Era la familia equivocada.");
    expect(rows?.[0]?.acknowledgedBy).toBe(STAFF);
    expect(rows?.[0]?.resolvedAt).toBe("2026-12-05T01:00:00+00:00");
  });

  it("never closed without a note — the table's own check, mirrored (a non-open row without one refuses the list)", () => {
    expect(readAlertListRows([alertRow({ status: "resolved", note: null })])).toBeNull();
    // An open row MAY carry none (the doors never write one; the table allows it).
    expect(readAlertListRows([alertRow()])).not.toBeNull();
  });

  it("a ticketless join is a fact (the row keeps its arithmetic), a wounded row is a refusal", () => {
    const rows = readAlertListRows([alertRow({ tickets: null })]);
    expect(rows?.[0]?.holder).toBeNull();
    expect(rows?.[0]?.orderRef).toBeNull();
    expect(rows?.[0]?.allowance).toBe(4);

    for (const wound of [
      { id: "not-a-uuid" },
      { ticket_id: null },
      { entries: 0 },
      { entries_admitted: "6" },
      { excess: -1 },
      { status: "closed" },
      { first_detected_at: "not-a-clock" },
    ]) {
      expect(readAlertListRows([alertRow(), alertRow(wound)])).toBeNull();
    }
    expect(readAlertListRows("nope")).toBeNull();
  });

  it("an empty list is an empty alert list, not a failure", () => {
    expect(readAlertListRows([])).toEqual([]);
  });
});

describe("readAlertBanner (the dashboard's red banner)", () => {
  it("counts the live alerts (open or acknowledged — both wait for a human) and their excess together", () => {
    const banner = readAlertBanner([
      { status: "open", excess: 2 },
      { status: "acknowledged", excess: 1 },
      { status: "resolved", excess: 5 },
    ]);
    expect(banner).toEqual({ count: 2, excess: 3 });
  });

  it("a quiet log is a zero banner, decided by the page — never a failure", () => {
    expect(readAlertBanner([])).toEqual({ count: 0, excess: 0 });
    expect(readAlertBanner([{ status: "resolved", excess: 5 }])).toEqual({ count: 0, excess: 0 });
  });

  it("a wounded row draws no banner — a block that will not vouch draws no line", () => {
    expect(readAlertBanner([{ status: "bogus", excess: 1 }])).toBeNull();
    expect(readAlertBanner([{ status: "open", excess: "2" }])).toBeNull();
    expect(readAlertBanner(null)).toBeNull();
    expect(readAlertBanner("nope")).toBeNull();
  });
});

describe("readTicketExportRows (the report CSV's core)", () => {
  function ticketRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: TICKET,
      holder_name: "Familia",
      entries: 4,
      entries_used: 6,
      over_limit: true,
      status: "issued",
      orders: { reference: "SR0002" },
      ticket_types: { name: "General" },
      ...overrides,
    };
  }

  it("reads a whole ticket: the joins, the ledger's count, both flags", () => {
    const rows = readTicketExportRows([ticketRow()]);
    expect(rows?.[0]?.id).toBe(TICKET);
    expect(rows?.[0]?.holder).toBe("Familia");
    expect(rows?.[0]?.orderRef).toBe("SR0002");
    expect(rows?.[0]?.typeName).toBe("General");
    expect(rows?.[0]?.allowance).toBe(4);
    expect(rows?.[0]?.entriesUsed).toBe(6);
    expect(rows?.[0]?.overLimit).toBe(true);
    expect(rows?.[0]?.voided).toBe(false);
  });

  it("a voided ticket is the voided word, and the ledger still counts its earlier admissions", () => {
    const rows = readTicketExportRows([ticketRow({ status: "voided" })]);
    expect(rows?.[0]?.voided).toBe(true);
    expect(rows?.[0]?.entriesUsed).toBe(6);
  });

  it("a status outside the two the door writes refuses the list — the vocabulary stays closed", () => {
    expect(readTicketExportRows([ticketRow({ status: "bogus" })])).toBeNull();
    for (const wound of [
      { id: "not-a-uuid" },
      { entries: 0 },
      { entries_used: -1 },
      { over_limit: "yes" },
    ]) {
      expect(readTicketExportRows([ticketRow(), ticketRow(wound)])).toBeNull();
    }
    expect(readTicketExportRows("nope")).toBeNull();
    expect(readTicketExportRows([])).toEqual([]);
  });
});
