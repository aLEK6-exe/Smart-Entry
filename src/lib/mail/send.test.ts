// sendMail's guards, with the real door stubbed: what is refused before any request is made,
// and what the request to Resend carries when one is. No e-mail leaves this test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sendMail, type MailSendInput } from "./send";

const mail = (to: string): MailSendInput => ({
  to,
  subject: "Tu entrada",
  text: "Hola",
  html: "<p>Hola</p>",
  attachments: [{ filename: "qr.png", contentId: "qr-1", contentType: "image/png", contentBase64: "AAAA" }],
});

describe("sendMail through the real door (Resend)", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key_for_this_file_only");
    vi.stubEnv("EMAIL_FROM", "entradas@smartentry.lat");
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "provider-id-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sends a real address, with the sender, the recipient and the inline image", async () => {
    expect(await sendMail(mail("ana.ramirez@mail.com.py"))).toEqual({
      status: "sent",
      providerId: "provider-id-1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.from).toBe("entradas@smartentry.lat");
    expect(body.to).toBe("ana.ramirez@mail.com.py");
    expect(body.attachments).toEqual([
      { filename: "qr.png", content: "AAAA", content_type: "image/png", content_id: "qr-1" },
    ]);
  });

  it("never mails a domain reserved for tests: skipped, and no request is made", async () => {
    for (const to of ["redesign-owner@example.test", "buyer@example.com", "dev@app.localhost"]) {
      expect(await sendMail(mail(to))).toEqual({ status: "skipped", error: "test_address" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never mails a buyer the retention job deleted", async () => {
    expect(await sendMail(mail("deleted@smartentry.invalid"))).toEqual({
      status: "skipped",
      error: "address_deleted",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails an address no door would accept, without a request", async () => {
    expect(await sendMail(mail("not-an-address"))).toEqual({ status: "failed", error: "bad_address" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports the provider's refusal as a short word", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 429 }));
    expect(await sendMail(mail("ana.ramirez@mail.com.py"))).toEqual({ status: "failed", error: "resend_429" });
  });
});

describe("sendMail with no door", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("skips when the key has no sender address beside it, outside development", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key_for_this_file_only");
    vi.stubEnv("EMAIL_FROM", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(await sendMail(mail("ana.ramirez@mail.com.py"))).toEqual({ status: "skipped", error: "no_transport" });
  });
});
