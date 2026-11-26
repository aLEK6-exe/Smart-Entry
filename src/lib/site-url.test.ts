import { describe, expect, it } from "vitest";
import { configuredOrigin, LOCAL_HOST, resolveSiteOrigin } from "./site-url";

// The origin rule of 1.15 (b). Nothing here touches a request: `site-origin.ts` is the half that
// reads the headers, and this file is the half that decides.

describe("resolveSiteOrigin", () => {
  it("prefers NEXT_PUBLIC_SITE_URL over anything the request says", () => {
    expect(
      resolveSiteOrigin({
        configured: "https://smartentry.lat",
        forwardedHost: "internal:3000",
        host: "127.0.0.1:3000",
        forwardedProto: "http",
      }),
    ).toBe("https://smartentry.lat");
  });

  it("trims the configured value, including its trailing slashes", () => {
    expect(resolveSiteOrigin({ configured: "  https://smartentry.lat/  " })).toBe("https://smartentry.lat");
    expect(resolveSiteOrigin({ configured: "https://smartentry.lat///" })).toBe("https://smartentry.lat");
  });

  it("keeps a base path in the configured value, because a deployment may live under one", () => {
    expect(resolveSiteOrigin({ configured: "https://smartentry.lat/app/" })).toBe("https://smartentry.lat/app");
  });

  it("ignores a configured value that is not a plain http(s) address", () => {
    // A value copied out of a .env file with a stray quote is a typo, not an origin: the request's
    // own host is a better answer than half a URL.
    for (const configured of ["smartentry.lat", "ftp://smartentry.lat", 'https://smartentry.lat"', "https://a b"]) {
      expect(resolveSiteOrigin({ configured, host: "events.example", forwardedProto: "https" })).toBe(
        "https://events.example",
      );
    }
  });

  it("falls through an empty or non-text configured value", () => {
    expect(resolveSiteOrigin({ configured: "", host: "events.example" })).toBe("https://events.example");
    expect(resolveSiteOrigin({ configured: "   ", host: "events.example" })).toBe("https://events.example");
    expect(resolveSiteOrigin({ configured: null, host: "events.example" })).toBe("https://events.example");
  });

  it("uses the forwarded host before the host, because behind a proxy the host is internal", () => {
    expect(resolveSiteOrigin({ forwardedHost: "smartentry.lat", host: "app-1.internal:3000" })).toBe(
      "https://smartentry.lat",
    );
  });

  it("takes the first value of a forwarded host that a proxy chain repeated", () => {
    expect(resolveSiteOrigin({ forwardedHost: "smartentry.lat, proxy.internal" })).toBe("https://smartentry.lat");
    expect(resolveSiteOrigin({ forwardedProto: "https, http", host: "smartentry.lat" })).toBe("https://smartentry.lat");
  });

  it("uses the protocol the proxy reports", () => {
    expect(resolveSiteOrigin({ host: "smartentry.lat", forwardedProto: "https" })).toBe("https://smartentry.lat");
    expect(resolveSiteOrigin({ host: "smartentry.lat", forwardedProto: "HTTPS" })).toBe("https://smartentry.lat");
  });

  it("ignores a protocol that is neither http nor https", () => {
    expect(resolveSiteOrigin({ host: "smartentry.lat", forwardedProto: "ftp" })).toBe("https://smartentry.lat");
    expect(resolveSiteOrigin({ host: "localhost:3000", forwardedProto: "ws" })).toBe("http://localhost:3000");
  });

  it("guesses http for this machine and https for everything else", () => {
    expect(resolveSiteOrigin({ host: "localhost:3000" })).toBe("http://localhost:3000");
    expect(resolveSiteOrigin({ host: "127.0.0.1:3000" })).toBe("http://127.0.0.1:3000");
    expect(resolveSiteOrigin({ host: "[::1]:3000" })).toBe("http://[::1]:3000");
    expect(resolveSiteOrigin({ host: "smartentry.lat" })).toBe("https://smartentry.lat");
    expect(resolveSiteOrigin({ host: "192.168.1.20:3000" })).toBe("https://192.168.1.20:3000");
  });

  it("answers the local address when the request carries nothing at all", () => {
    expect(resolveSiteOrigin({})).toBe(`http://${LOCAL_HOST}`);
    expect(resolveSiteOrigin({ host: "", forwardedHost: "  ", forwardedProto: "" })).toBe(`http://${LOCAL_HOST}`);
  });

  it("refuses a header value that is not a host, so a request cannot write a URL's authority", () => {
    for (const host of ["smartentry.lat/path", "smartentry.lat evil", "smartentry.lat<>", "user@smartentry.lat", "-bad-"]) {
      expect(resolveSiteOrigin({ host })).toBe(`http://${LOCAL_HOST}`);
    }
  });

  it("falls back to the host when the forwarded host is unusable", () => {
    expect(resolveSiteOrigin({ forwardedHost: "bad host", host: "events.example" })).toBe("https://events.example");
  });

  it("lower-cases the host, which is not case-sensitive, and never ends in a slash", () => {
    expect(resolveSiteOrigin({ host: "Events.Example" })).toBe("https://events.example");
    expect(resolveSiteOrigin({ configured: "https://SmartEntry.LAT/" })).toBe("https://SmartEntry.LAT");
    for (const origin of [resolveSiteOrigin({}), resolveSiteOrigin({ host: "a.b" }), resolveSiteOrigin({ configured: "https://a.b/" })]) {
      expect(origin.endsWith("/")).toBe(false);
    }
  });
});

describe("configured email origin", () => {
  it.each([undefined, "https:///app", "https://user@events.example", "https://events.example:99999",
    "https://events.example?x=1", "https://events.example/#x", "https://events.example\\app"])(
    "refuses the unusable configured value %s",
    (input) => expect(configuredOrigin(input)).toBeNull(),
  );
});
