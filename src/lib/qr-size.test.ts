// Spike A2: does a real token fit the QR size we promised in A1?
// Version 8 at error-correction level M is 49x49 modules (17 + 4 * 8) and holds 152 bytes.

import { ed25519 } from "@noble/curves/ed25519.js";
import QRCode from "qrcode";
import { describe, expect, it } from "vitest";
import { MAX_ENTRIES, signTicketToken } from "@/lib/ticket-token";

const EVENT = "0b1f6d54-6c2e-4f4a-9d0e-5a3c1b7e8f01";
const TICKET = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";
const { secretKey } = ed25519.keygen();

describe("QR size at error-correction level M", () => {
  it.each([
    [1, 132],
    [2, 135],
    [4, 135],
    [MAX_ENTRIES, 135],
  ])("entries=%i (%i characters) fits QR version 8 or smaller", (entries, length) => {
    const token = signTicketToken(
      { eventId: EVENT, ticketId: TICKET, entries },
      { kid: 1, secretKey },
    );
    expect(token).toHaveLength(length);

    const qr = QRCode.create(token, { errorCorrectionLevel: "M" });
    expect(qr.version).toBeLessThanOrEqual(8);
    expect(qr.modules.size).toBeLessThanOrEqual(49);
  });
});
