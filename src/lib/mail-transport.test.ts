import { describe, expect, it } from "vitest";
import {
  DEV_SMTP_PORT,
  DEV_SMTP_HOST,
  DEV_FROM,
  resolveMailTransport,
} from "@/lib/mail-transport";

describe("resolveMailTransport", () => {
  it("chooses Resend when the key and the from-address are both set", () => {
    expect(resolveMailTransport({ apiKey: "re_abc", from: "tickets@smartentry.lat", dev: true })).toEqual({
      kind: "resend",
      from: "tickets@smartentry.lat",
      apiKey: "re_abc",
    });
  });

  it("Resend also wins in production", () => {
    expect(resolveMailTransport({ apiKey: "re_abc", from: "tickets@smartentry.lat", dev: false })).toEqual({
      kind: "resend",
      from: "tickets@smartentry.lat",
      apiKey: "re_abc",
    });
  });

  it("a key without an address is a half-configuration, not a door: dev falls back to Mailpit", () => {
    expect(resolveMailTransport({ apiKey: "re_abc", dev: true })).toEqual({
      kind: "smtp",
      from: DEV_FROM,
      host: DEV_SMTP_HOST,
      port: DEV_SMTP_PORT,
    });
  });

  it("no key, production: nothing is sent (null, never a guess)", () => {
    expect(resolveMailTransport({ from: "tickets@smartentry.lat", dev: false })).toBeNull();
    expect(resolveMailTransport({ dev: false })).toBeNull();
  });

  it("no key in dev: Mailpit's SMTP door with its default address", () => {
    expect(resolveMailTransport({ dev: true })).toEqual({
      kind: "smtp",
      from: DEV_FROM,
      host: DEV_SMTP_HOST,
      port: DEV_SMTP_PORT,
    });
  });

  it("honors the dev overrides, and only sane ones", () => {
    expect(
      resolveMailTransport({ dev: true, devHost: "mailpit.local", devPort: 2525 }),
    ).toEqual({ kind: "smtp", from: DEV_FROM, host: "mailpit.local", port: 2525 });
    expect(resolveMailTransport({ dev: true, devPort: 0 })).toEqual({
      kind: "smtp",
      from: DEV_FROM,
      host: DEV_SMTP_HOST,
      port: DEV_SMTP_PORT,
    });
    expect(resolveMailTransport({ dev: true, devPort: 70000 })).toEqual({
      kind: "smtp",
      from: DEV_FROM,
      host: DEV_SMTP_HOST,
      port: DEV_SMTP_PORT,
    });
  });

  it("values are trimmed; blanks read as unset", () => {
    expect(resolveMailTransport({ apiKey: "  ", from: "tickets@smartentry.lat", dev: true })).toEqual({
      kind: "smtp",
      from: "tickets@smartentry.lat",
      host: DEV_SMTP_HOST,
      port: DEV_SMTP_PORT,
    });
    expect(resolveMailTransport({ dev: true, devHost: "  " })).toEqual({
      kind: "smtp",
      from: DEV_FROM,
      host: DEV_SMTP_HOST,
      port: DEV_SMTP_PORT,
    });
  });

  it("EMAIL_FROM is used in dev when set, so a dev send and a prod send say the same sender", () => {
    expect(resolveMailTransport({ dev: true, from: " tickets@smartentry.lat " })).toEqual({
      kind: "smtp",
      from: "tickets@smartentry.lat",
      host: DEV_SMTP_HOST,
      port: DEV_SMTP_PORT,
    });
  });
});
