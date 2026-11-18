import { describe, expect, it } from "vitest";
import { ticketPagePath } from "@/lib/ticket-link";
import { signTicketToken } from "@/lib/ticket-token";
import { ed25519 } from "@noble/curves/ed25519.js";

const EVENT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const TICKET = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";

const signer = { kid: 1, secretKey: ed25519.keygen().secretKey };

describe("ticketPagePath", () => {
  it("is /ticket/{token} for the token of a one-entry ticket", () => {
    const token = signTicketToken({ eventId: EVENT, ticketId: TICKET, entries: 1 }, signer);
    expect(ticketPagePath(token)).toBe(`/ticket/${token}`);
  });

  it("is /ticket/{token} for a group pass token too (the page and the door read one string)", () => {
    const token = signTicketToken({ eventId: EVENT, ticketId: TICKET, entries: 4 }, signer);
    expect(ticketPagePath(token)).toBe(`/ticket/${token}`);
  });

  it("does not touch the token", () => {
    expect(ticketPagePath("abc")).toBe("/ticket/abc");
  });
});
