import { ed25519 } from "@noble/curves/ed25519.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signOrderToken } from "@/lib/order-link";
import { uploadProof } from "./proof-actions";

const mocks = vi.hoisted(() => ({ client: vi.fn(), keys: vi.fn(), notice: vi.fn() }));
vi.mock("@/lib/order-link-server", () => ({ orderLinkKeys: mocks.keys }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: mocks.client }));
vi.mock("@/lib/mail/tickets-email", () => ({ sendProofNoticeEmail: mocks.notice }));

const ORDER = "00000000-0000-4000-8000-00000000000a";
const EVENT = "00000000-0000-4000-8000-00000000000b";
const OTHER = "00000000-0000-4000-8000-00000000000c";
const signer = { kid: 1, secretKey: new Uint8Array(32).fill(1) };
const orderToken = signOrderToken(ORDER, signer);
const PDF = "%PDF-1.7\n";

function form(token: string | null, event = EVENT) {
  const data = new FormData();
  data.set("orderId", ORDER.toUpperCase());
  data.set("eventId", event.toUpperCase());
  if (token !== null) data.set("orderToken", token);
  data.set("file", new File([PDF], "proof.pdf"));
  return data;
}

function setup({ readError = false, attachCode }: { readError?: boolean; attachCode?: string } = {}) {
  const filters = new Map<string, string>();
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: string) => {
      filters.set(column, value);
      return query;
    }),
    maybeSingle: vi.fn(async () => ({
      data: filters.get("id") === ORDER && filters.get("event_id") === EVENT ? { id: ORDER } : null,
      error: readError ? { message: "read failed" } : null,
    })),
  };
  const upload = vi.fn(async () => ({ error: null }));
  const remove = vi.fn(async () => ({ error: null }));
  const storage = vi.fn(() => ({ upload, remove }));
  const rpc = vi.fn(async () => ({
    error: attachCode === undefined ? null : {
      code: attachCode,
      message: attachCode === "22023" ? "hold_expired" : "request failed",
    },
  }));
  mocks.client.mockReturnValue({ from: vi.fn(() => query), storage: { from: storage }, rpc });
  return { rpc, storage, upload, remove };
}

describe("buyer proof authorization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.keys.mockReturnValue(new Map([[1, ed25519.getPublicKey(signer.secretKey)]]));
    mocks.notice.mockResolvedValue("sent");
  });

  it.each([
    ["missing token", null],
    ["malformed token", "malformed"],
    ["wrong signing key", signOrderToken(ORDER, { kid: 1, secretKey: new Uint8Array(32).fill(2) })],
    ["token for another order", signOrderToken(OTHER, signer)],
  ])("rejects a %s before privileged access", async (_label, token) => {
    expect(await uploadProof(form(token))).toEqual({ status: "error", error: "generic" });
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.notice).not.toHaveBeenCalled();
  });

  it.each(["event mismatch", "order lookup error"])("rejects an %s before storage", async (reason) => {
    const { storage, rpc } = setup({ readError: reason === "order lookup error" });
    expect(await uploadProof(form(orderToken, reason === "event mismatch" ? OTHER : EVENT))).toEqual({
      status: "error", error: "generic",
    });
    expect(storage).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(mocks.notice).not.toHaveBeenCalled();
  });

  it("uploads and attaches a proof only for the signed order and its event", async () => {
    const { storage, upload, rpc, remove } = setup();
    expect(await uploadProof(form(orderToken))).toEqual({ status: "uploaded" });
    expect(storage).toHaveBeenCalledExactlyOnceWith("payment-proofs");
    const path = expect.stringMatching(new RegExp(`^${EVENT}/${ORDER}/[a-f0-9-]+\\.pdf$`));
    expect(upload).toHaveBeenCalledExactlyOnceWith(
      path, new TextEncoder().encode(PDF), { contentType: "application/pdf", upsert: false },
    );
    expect(rpc).toHaveBeenCalledExactlyOnceWith("attach_payment_proof", {
      p_order: ORDER, p_storage_path: path, p_mime_type: "application/pdf",
      p_file_hash: expect.stringMatching(/^[a-f0-9]{64}$/), p_size_bytes: PDF.length,
    });
    expect(mocks.notice).toHaveBeenCalledExactlyOnceWith(ORDER);
    expect(remove).not.toHaveBeenCalled();
  });

  it("removes the new object after a definite database refusal", async () => {
    const { remove } = setup({ attachCode: "22023" });
    expect(await uploadProof(form(orderToken))).toEqual({ status: "error", error: "hold_expired" });
    expect(remove).toHaveBeenCalledExactlyOnceWith([expect.stringContaining(`${EVENT}/${ORDER}/`)]);
    expect(mocks.notice).not.toHaveBeenCalled();
  });

  it("keeps the object when the attachment result is uncertain", async () => {
    const { remove } = setup({ attachCode: "" });
    expect(await uploadProof(form(orderToken))).toEqual({ status: "error", error: "generic" });
    expect(remove).not.toHaveBeenCalled();
    expect(mocks.notice).not.toHaveBeenCalled();
  });
});
