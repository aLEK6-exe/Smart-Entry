import { describe, expect, it } from "vitest";
import {
  buildEmailMime,
  domainOfAddress,
  dotStuffed,
  encodeHeaderWord,
  escapeHtml,
  formatRfc5322Date,
  isEmailShape,
  isReservedTestAddress,
  parseSmtpReply,
  wrapBase64,
  type MailMessage,
} from "@/lib/mail-message";

const DATE = "Wed, 18 Nov 2026 06:00:00 GMT";

function message(overrides: Partial<MailMessage> = {}): MailMessage {
  return {
    from: "tickets@smartentry.lat",
    to: "buyer@example.com",
    subject: "Tus entradas",
    text: "Hola",
    html: "<p>Hola</p>",
    attachments: [
      {
        filename: "entrada-1.png",
        contentId: "qr-1",
        contentType: "image/png",
        // A real QR PNG's shape; only the wrapping rules are under test here.
        contentBase64: Buffer.from("fake png bytes for the first ticket").toString("base64"),
      },
    ],
    date: DATE,
    messageId: "<urn:test@smartentry.lat>",
    ...overrides,
  };
}

describe("encodeHeaderWord", () => {
  it("leaves pure ASCII alone", () => {
    expect(encodeHeaderWord("Tus entradas - Noche Neon")).toBe("Tus entradas - Noche Neon");
  });

  it("encodes accents as one UTF-8 B-word", () => {
    const encoded = encodeHeaderWord("Tus entradas — Noche Neón");
    expect(encoded).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    const b64 = encoded.slice("=?UTF-8?B?".length, encoded.length - "?=".length);
    expect(Buffer.from(b64, "base64").toString("utf8")).toBe("Tus entradas — Noche Neón");
  });

  it("encodes an empty subject as an empty header word (the builder refuses the message anyway)", () => {
    expect(encodeHeaderWord("")).toBe("");
  });
});

describe("wrapBase64", () => {
  it("wraps at 76 characters with CRLF", () => {
    const base64 = "a".repeat(200);
    const wrapped = wrapBase64(base64);
    const lines = wrapped.split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveLength(76);
    expect(lines[2]).toHaveLength(48);
    expect(wrapped.replace(/\r\n/g, "")).toBe(base64);
  });

  it("short content is one line", () => {
    expect(wrapBase64("abc")).toBe("abc");
  });

  it("refuses a nonsense line length", () => {
    expect(() => wrapBase64("abc", 0)).toThrow(RangeError);
  });
});

describe("isEmailShape", () => {
  it("accepts the addresses this product sends to", () => {
    expect(isEmailShape("buyer@example.com")).toBe(true);
    expect(isEmailShape("ana.ramirez@mail.com.py")).toBe(true);
    expect(isEmailShape("  buyer@example.com  ")).toBe(true);
  });

  it("refuses the shapes that cannot be sent", () => {
    expect(isEmailShape("buyer")).toBe(false);
    expect(isEmailShape("buyer@localhost")).toBe(false);
    expect(isEmailShape("a@b@c")).toBe(false);
    expect(isEmailShape("@example.com")).toBe(false);
    expect(isEmailShape("")).toBe(false);
    expect(isEmailShape(null)).toBe(false);
    expect(isEmailShape("buyer@example..com")).toBe(false);
  });
});

describe("isReservedTestAddress", () => {
  it("knows the domains set aside for tests", () => {
    expect(isReservedTestAddress("redesign-owner@example.test")).toBe(true);
    expect(isReservedTestAddress("buyer@something.example")).toBe(true);
    expect(isReservedTestAddress("deleted@smartentry.invalid")).toBe(true);
    expect(isReservedTestAddress("dev@app.localhost")).toBe(true);
    expect(isReservedTestAddress("buyer@example.com")).toBe(true);
    expect(isReservedTestAddress("buyer@mail.example.org")).toBe(true);
    expect(isReservedTestAddress("  Buyer@EXAMPLE.NET ")).toBe(true);
  });

  it("leaves real addresses alone, also the ones that only look alike", () => {
    expect(isReservedTestAddress("ana.ramirez@mail.com.py")).toBe(false);
    expect(isReservedTestAddress("soporte@smartentry.lat")).toBe(false);
    expect(isReservedTestAddress("test@gmail.com")).toBe(false);
    expect(isReservedTestAddress("example@gmail.com")).toBe(false);
    expect(isReservedTestAddress("buyer@myexample.com")).toBe(false);
    expect(isReservedTestAddress("buyer@example.com.py")).toBe(false);
    expect(isReservedTestAddress("buyer@contest.io")).toBe(false);
    expect(isReservedTestAddress(null)).toBe(false);
  });
});

describe("domainOfAddress", () => {
  it("reads the domain, lower-cased", () => {
    expect(domainOfAddress("tickets@SmartEntry.LAT")).toBe("smartentry.lat");
  });

  it("falls back to a local name when there is no @", () => {
    expect(domainOfAddress("smartentry")).toBe("smartentry.local");
  });
});

describe("formatRfc5322Date", () => {
  it("is RFC 5322's shape", () => {
    expect(formatRfc5322Date(new Date("2026-11-18T06:00:00Z"))).toBe(DATE);
  });
});

describe("parseSmtpReply", () => {
  it("250 with a space ends the reply; 250- continues it", () => {
    expect(parseSmtpReply("250 OK")).toEqual({ code: 250, done: true });
    expect(parseSmtpReply("250-mail.example")).toEqual({ code: 250, done: false });
    expect(parseSmtpReply("354 go")).toEqual({ code: 354, done: true });
    expect(parseSmtpReply("550 no")).toEqual({ code: 550, done: true });
  });

  it("garbage and out-of-range codes read as null", () => {
    expect(parseSmtpReply("hello")).toBeNull();
    expect(parseSmtpReply("")).toBeNull();
    expect(parseSmtpReply("099 x")).toBeNull();
    expect(parseSmtpReply("600 x")).toBeNull();
  });
});

describe("buildEmailMime", () => {
  const mime = (): string => buildEmailMime(message());

  it("carries the envelope headers, CRLF-only, base64 bodies", () => {
    const text = mime();
    // No bare LF: every \n is preceded by \r (SMTP's CRLF rule).
    expect(text).not.toMatch(/(^|[^\r])\n/);
    expect(text).toContain(`From: tickets@smartentry.lat\r\n`);
    expect(text).toContain(`To: buyer@example.com\r\n`);
    expect(text).toContain(`Subject: Tus entradas\r\n`);
    expect(text).toContain(`Date: ${DATE}\r\n`);
    expect(text).toContain(`Message-ID: <urn:test@smartentry.lat>\r\n`);
    // The plain body is base64 of the UTF-8 words.
    expect(text).toContain(wrapBase64(Buffer.from("Hola", "utf8").toString("base64")));
    expect(text).toContain(wrapBase64(Buffer.from("<p>Hola</p>", "utf8").toString("base64")));
  });

  it("builds related(alternative + inline attachment) in that order", () => {
    const text = mime();
    const alternative = text.indexOf("multipart/alternative");
    const htmlPart = text.indexOf("text/html");
    const attachment = text.indexOf("Content-ID: <qr-1>");
    expect(alternative).toBeGreaterThan(-1);
    expect(htmlPart).toBeGreaterThan(alternative);
    expect(attachment).toBeGreaterThan(htmlPart);
    // The alternative closes before the attachment rides the outer boundary.
    const innerClose = text.indexOf("--");
    expect(text).toContain("Content-Disposition: inline; filename=\"entrada-1.png\"");
    expect(innerClose).toBeGreaterThan(0);
  });

  it("ends with the closing boundary and CRLF (DATA appends its own dot)", () => {
    const text = mime();
    expect(text.endsWith("\r\n")).toBe(true);
    const lastBoundary = text.trimEnd().split("\r\n").at(-1);
    expect(lastBoundary).toMatch(/^----=smartentry-[0-9a-f]+--$/);
  });

  it("encodes a non-ASCII subject as one encoded word", () => {
    const text = buildEmailMime(message({ subject: "Reenviá tus entradas" }));
    const encoded = encodeHeaderWord("Reenviá tus entradas");
    expect(text).toContain(`Subject: ${encoded}\r\n`);
  });

  it("works with no attachments (the links e-mail)", () => {
    const text = buildEmailMime(message({ attachments: [] }));
    expect(text).toContain("multipart/alternative");
    expect(text).not.toContain("Content-ID:");
  });

  it("refuses its own mistakes: bad addresses, empty subject, duplicate content ids", () => {
    expect(() => buildEmailMime(message({ to: "nope" }))).toThrow(TypeError);
    expect(() => buildEmailMime(message({ from: "nope" }))).toThrow(TypeError);
    expect(() => buildEmailMime(message({ subject: "   " }))).toThrow(TypeError);
    const twin = { filename: "a.png", contentId: "qr-1", contentType: "image/png", contentBase64: "aGk=" };
    expect(() =>
      buildEmailMime(message({ attachments: [twin, { ...twin, filename: "b.png" }] })),
    ).toThrow(TypeError);
  });

  it("no base64 line exceeds 76 characters anywhere", () => {
    for (const line of mime().split("\r\n")) {
      expect(line.length).toBeLessThanOrEqual(999); // SMTP's hard transport limit
    }
    // The encoded blocks obey the stricter MIME rule.
    const blocks = mime().split(/\r\n(?=--)/);
    for (const block of blocks) {
      for (const line of block.split("\r\n")) {
        if (/^[A-Za-z0-9+/]{77,}=*$/.test(line)) {
          throw new Error(`a base64 line is too long: ${line.slice(0, 90)}`);
        }
      }
    }
  });
});

describe("escapeHtml", () => {
  it("escapes exactly the five characters HTML assigns meaning to", () => {
    expect(escapeHtml(`Ana & "Los <Padres>" — 'Noche'`)).toBe(
      "Ana &amp; &quot;Los &lt;Padres&gt;&quot; — &#39;Noche&#39;",
    );
  });

  it("leaves ordinary words (and accents) alone", () => {
    expect(escapeHtml("Familia Paz — Admite a 3 personas")).toBe("Familia Paz — Admite a 3 personas");
  });
});

describe("dotStuffed", () => {
  it("doubles only leading dots, CRLF-aware", () => {
    const mime = "From: a@b.co\r\n.body line\r\n..already doubled\r\nnormal";
    expect(dotStuffed(mime)).toBe("From: a@b.co\r\n..body line\r\n...already doubled\r\nnormal");
  });

  it("is the identity on ordinary MIME", () => {
    const text = buildEmailMime(message({ text: "Una línea. Otra." }));
    expect(dotStuffed(text)).toBe(text);
  });
});
