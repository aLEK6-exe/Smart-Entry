import { describe, expect, it } from "vitest";
import { shareMessage, WHATSAPP_SHARE_ORIGIN, whatsappShareUrl } from "./share";

const URL_EVENT = "https://smartentry.lat/e/noche-neon";

describe("shareMessage", () => {
  it("writes the title in bold, the details joined by a dot, and the address alone on the last line", () => {
    expect(
      shareMessage({
        title: "Noche Neón",
        when: "jue, 15 jul 2027 · 20:00",
        place: "Club Paraguay",
        url: URL_EVENT,
      }),
    ).toBe("*Noche Neón*\njue, 15 jul 2027 · 20:00 · Club Paraguay\nhttps://smartentry.lat/e/noche-neon");
  });

  it("leaves out a detail it was not given instead of printing an empty gap", () => {
    expect(shareMessage({ title: "Noche Neón", when: "jue, 15 jul", url: URL_EVENT })).toBe(
      "*Noche Neón*\njue, 15 jul\nhttps://smartentry.lat/e/noche-neon",
    );
    expect(shareMessage({ title: "Noche Neón", place: "Club Paraguay", url: URL_EVENT })).toBe(
      "*Noche Neón*\nClub Paraguay\nhttps://smartentry.lat/e/noche-neon",
    );
    expect(shareMessage({ title: "Noche Neón", when: null, place: "  ", url: URL_EVENT })).toBe(
      "*Noche Neón*\nhttps://smartentry.lat/e/noche-neon",
    );
  });

  it("still shares an address when there is no title, because the link is the point", () => {
    expect(shareMessage({ when: "jue, 15 jul", url: URL_EVENT })).toBe("jue, 15 jul\nhttps://smartentry.lat/e/noche-neon");
    expect(shareMessage({ url: URL_EVENT })).toBe(URL_EVENT);
  });

  it("refuses to build a message with no address: there would be nothing to share", () => {
    expect(shareMessage({ title: "Noche Neón" })).toBeNull();
    expect(shareMessage({ title: "Noche Neón", url: "   " })).toBeNull();
    expect(shareMessage({ title: "Noche Neón", url: null })).toBeNull();
  });

  it("only accepts an http(s) address", () => {
    expect(shareMessage({ title: "x", url: "javascript:alert(1)" })).toBeNull();
    expect(shareMessage({ title: "x", url: "wa.me/123" })).toBeNull();
    expect(shareMessage({ title: "x", url: "not a url" })).toBeNull();
    expect(shareMessage({ title: "x", url: "http://localhost:3000/e/x" })).toBe("*x*\nhttp://localhost:3000/e/x");
  });

  it("collapses a line break inside a part, which would otherwise break the shape", () => {
    expect(shareMessage({ title: "Noche\n  Neón", when: "jue,\t15 jul", url: URL_EVENT })).toBe(
      "*Noche Neón*\njue, 15 jul\nhttps://smartentry.lat/e/noche-neon",
    );
  });

  it("trims the address but does not otherwise change it", () => {
    expect(shareMessage({ title: "x", url: "  https://smartentry.lat/e/noche-neon?ref=a%20b  " })).toBe(
      "*x*\nhttps://smartentry.lat/e/noche-neon?ref=a%20b",
    );
  });
});

describe("whatsappShareUrl", () => {
  it("builds a wa.me address with no phone number, so WhatsApp opens the chat chooser", () => {
    expect(whatsappShareUrl("hola")).toBe(`${WHATSAPP_SHARE_ORIGIN}?text=hola`);
    expect(WHATSAPP_SHARE_ORIGIN).toBe("https://wa.me/");
  });

  it("encodes what would otherwise break the query string", () => {
    expect(whatsappShareUrl("a b")).toBe(`${WHATSAPP_SHARE_ORIGIN}?text=a%20b`);
    expect(whatsappShareUrl("a&b=c")).toBe(`${WHATSAPP_SHARE_ORIGIN}?text=a%26b%3Dc`);
    expect(whatsappShareUrl("a#b?c")).toBe(`${WHATSAPP_SHARE_ORIGIN}?text=a%23b%3Fc`);
    expect(whatsappShareUrl("Noche Neón")).toBe(`${WHATSAPP_SHARE_ORIGIN}?text=Noche%20Ne%C3%B3n`);
    expect(whatsappShareUrl("a\nb")).toBe(`${WHATSAPP_SHARE_ORIGIN}?text=a%0Ab`);
  });

  it("answers null for a blank or non-text message, so no button is shown", () => {
    expect(whatsappShareUrl("")).toBeNull();
    expect(whatsappShareUrl("   ")).toBeNull();
    expect(whatsappShareUrl(null)).toBeNull();
    expect(whatsappShareUrl(undefined)).toBeNull();
    expect(whatsappShareUrl(42)).toBeNull();
  });

  it("trims the message it was given", () => {
    expect(whatsappShareUrl("  hola  ")).toBe(`${WHATSAPP_SHARE_ORIGIN}?text=hola`);
  });

  it("carries a composed message unchanged: encoding is reversible", () => {
    const message = shareMessage({
      title: "Noche Neón",
      when: "jue, 15 jul 2027 · 20:00",
      place: "Club Paraguay",
      url: URL_EVENT,
    });
    const share = whatsappShareUrl(message);
    expect(share).not.toBeNull();
    const encoded = share?.slice(`${WHATSAPP_SHARE_ORIGIN}?text=`.length) ?? "";
    expect(decodeURIComponent(encoded)).toBe(message);
  });
});
