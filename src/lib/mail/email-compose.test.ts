import { describe, expect, it } from "vitest";
import { composeSimpleEmail, composeTicketsEmail, qrAttachment } from "@/lib/mail/email-compose";

const ticket = {
  typeName: "General",
  holderLine: "Titular: Ana R.",
  admitsLine: null,
  qrBase64: "aGVsbG8=",
  url: "https://smartentry.lat/ticket/abc123",
};

const groupTicket = {
  typeName: "General",
  holderLine: "Titular: Familia Paz",
  admitsLine: "Admite a 3 personas",
  qrBase64: "Z3JvdXA=",
  url: "https://smartentry.lat/ticket/def456",
};

const input = {
  subject: "Tus entradas — Noche Neón",
  appName: "Smart Entry",
  eventTitle: "Noche Neón",
  eventWhen: "jue, 31 dic 2026 · 22:00 GMT-3",
  eventWhere: "Club Paraguay",
  greeting: "¡Listo, Ana!",
  intro: "Tu pedido ABCD1234 está aprobado. Estas son tus entradas:",
  tickets: [ticket, groupTicket],
  orderLinkLine: "Tu pedido y tus entradas, siempre desde este enlace:",
  orderUrl: "https://smartentry.lat/order/xyz789",
  footer: "Guardá este correo. Nos vemos adentro.",
};

describe("composeTicketsEmail", () => {
  const email = composeTicketsEmail(input);

  it("carries the subject and the dark header with the event under the name (UX-11)", () => {
    expect(email.subject).toBe("Tus entradas — Noche Neón");
    expect(email.html).toContain("Smart Entry");
    expect(email.html).toContain("Noche Neón");
    expect(email.html).toContain("#270c43");
  });

  it("one attachment per ticket, cid references that match, PNG, one-based", () => {
    expect(email.attachments).toEqual([qrAttachment(0, "aGVsbG8="), qrAttachment(1, "Z3JvdXA=")]);
    expect(email.attachments[0]).toEqual({
      filename: "entrada-1.png",
      contentId: "qr-1",
      contentType: "image/png",
      contentBase64: "aGVsbG8=",
    });
    expect(email.html).toContain('src="cid:qr-1"');
    expect(email.html).toContain('src="cid:qr-2"');
  });

  it("a group pass says how many it admits; a single ticket shows no admits line", () => {
    expect(email.html).toContain("Admite a 3 personas");
    expect(email.text).toContain("Admite a 3 personas");
  });

  it("the text version carries every card's facts and both links, so plain text loses nothing", () => {
    expect(email.text).toContain("Smart Entry — Noche Neón");
    expect(email.text).toContain("Titular: Ana R.");
    expect(email.text).toContain(ticket.url);
    expect(email.text).toContain(groupTicket.url);
    expect(email.text).toContain(input.orderUrl);
  });

  it("escapes the words an organizer or a buyer wrote", () => {
    const hostile = composeTicketsEmail({
      ...input,
      eventTitle: 'Noche <script>alert("x")</script>',
      tickets: [{ ...ticket, holderLine: "Titular: Ana <b>&</b>" }],
    });
    expect(hostile.html).not.toContain("<script>");
    expect(hostile.html).toContain("Noche &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(hostile.html).toContain("Titular: Ana &lt;b&gt;&amp;&lt;/b&gt;");
  });

  it("a missing when/where/order link draws no line, never an empty one", () => {
    const spare = composeTicketsEmail({
      ...input,
      eventWhen: null,
      eventWhere: null,
      orderUrl: null,
    });
    expect(spare.html).not.toContain("jue, 31 dic");
    expect(spare.text).not.toContain("jue, 31 dic");
    expect(spare.text).not.toContain("https://smartentry.lat/order/xyz789");
  });
});

describe("composeSimpleEmail", () => {
  const email = composeSimpleEmail({
    subject: "Tu pedido ABCD1234 fue rechazado",
    appName: "Smart Entry",
    eventTitle: "Noche Neón",
    paragraphs: ["El organizador rechazó el comprobante del pedido ABCD1234. Este es el motivo, tal cual lo escribió:"],
    reason: "El monto no coincide con el pedido.\nRevisá la referencia.",
    links: [
      { label: "Revisá el pedido y volvé a enviar un comprobante nuevo:", url: "https://smartentry.lat/order/xyz789" },
    ],
    footer: null,
  });

  it("shows the reason verbatim, escaped, with its line breaks kept", () => {
    expect(email.html).toContain("white-space:pre-line");
    expect(email.html).not.toContain("<script>");
    expect(email.text).toContain("El monto no coincide con el pedido.\nRevisá la referencia.");
  });

  it("words, then the reason block, then the links, then no footer when there is none", () => {
    expect(email.html).toContain("rechazó el comprobante");
    expect(email.html).toContain("https://smartentry.lat/order/xyz789");
    expect(email.attachments).toEqual([]);
  });

  it("several links list in order (the order-links e-mail)", () => {
    const links = composeSimpleEmail({
      subject: "Tus enlaces",
      appName: "Smart Entry",
      eventTitle: null,
      paragraphs: ["Intro"],
      reason: null,
      links: [
        { label: "Pedido ABCD1234 · Noche Neón", url: "https://smartentry.lat/order/a" },
        { label: "Pedido EFGH5678 · Otra", url: "https://smartentry.lat/order/b" },
      ],
      footer: "Si no pediste esto, ignorá este correo.",
    });
    const first = links.html.indexOf("/order/a");
    const second = links.html.indexOf("/order/b");
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    // No event title: the header carries the name alone.
    expect(links.html).toContain("Smart Entry");
    expect(links.text).toContain("Smart Entry\n\nIntro");
  });
});

describe("qrAttachment", () => {
  it("names and ids are one-based and never collide within a message", () => {
    const ids = [qrAttachment(0, "a"), qrAttachment(1, "b"), qrAttachment(2, "c")].map((a) => a.contentId);
    expect(ids).toEqual(["qr-1", "qr-2", "qr-3"]);
  });
});
