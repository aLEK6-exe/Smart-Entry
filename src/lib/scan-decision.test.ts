import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { decideScan, toScanRecord } from "@/lib/scan-decision";
import { SPIKE_EVENT_A, SPIKE_EVENT_B } from "@/lib/spike-events";
import { signTicketToken, verifyTicketToken } from "@/lib/ticket-token";

const TICKET = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";
const { secretKey, publicKey } = ed25519.keygen();
const keys = new Map([[1, publicKey]]);

function scan(entries: number, usedBefore: number, selected: string | undefined = SPIKE_EVENT_A) {
  const token = signTicketToken(
    { eventId: SPIKE_EVENT_A, ticketId: TICKET, entries },
    { kid: 1, secretKey },
  );
  return decideScan(verifyTicketToken(token, { keys, eventId: selected }), usedBefore);
}

describe("decideScan", () => {
  it("admits the first scan of a normal ticket", () => {
    expect(scan(1, 0)).toEqual({
      kind: "admitted",
      ticketId: TICKET,
      eventId: SPIKE_EVENT_A,
      used: 1,
      allowance: 1,
    });
  });

  it("rejects a second scan of a normal ticket: all entries used", () => {
    expect(scan(1, 1)).toMatchObject({ kind: "all_used", used: 1, allowance: 1 });
  });

  it("counts down a group pass and then rejects", () => {
    expect(scan(4, 2)).toMatchObject({ kind: "admitted", used: 3, allowance: 4 });
    expect(scan(4, 3)).toMatchObject({ kind: "admitted", used: 4, allowance: 4 });
    expect(scan(4, 4)).toMatchObject({ kind: "all_used", used: 4, allowance: 4 });
  });

  it("reports a ticket from another event as wrong event", () => {
    expect(scan(1, 0, SPIKE_EVENT_B)).toEqual({ kind: "wrong_event" });
  });

  it("reports a tampered token as forged and garbage as invalid", () => {
    const token = signTicketToken(
      { eventId: SPIKE_EVENT_A, ticketId: TICKET, entries: 1 },
      { kid: 1, secretKey },
    );
    const tampered = `${token.slice(0, 60)}${token[60] === "A" ? "B" : "A"}${token.slice(61)}`;
    expect(decideScan(verifyTicketToken(tampered, { keys, eventId: SPIKE_EVENT_A }), 0)).toEqual({
      kind: "forged",
    });
    expect(decideScan(verifyTicketToken("hello", { keys, eventId: SPIKE_EVENT_A }), 0)).toEqual({
      kind: "invalid",
    });
  });
});

describe("toScanRecord", () => {
  it("records 1 entry for admitted and 0 for everything else, never a token", () => {
    const admitted = toScanRecord(scan(1, 0), "id-1", 1000);
    expect(admitted).toEqual({
      id: "id-1",
      scannedAt: 1000,
      outcome: "admitted",
      ticketId: TICKET,
      eventId: SPIKE_EVENT_A,
      entries: 1,
      allowance: 1,
    });
    expect(toScanRecord(scan(1, 1), "id-2", 2000).entries).toBe(0);
    expect(toScanRecord({ kind: "forged" }, "id-3", 3000)).toMatchObject({
      outcome: "forged",
      ticketId: null,
      entries: 0,
    });
  });
});
