import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({ client: vi.fn(), rpc: vi.fn(), from: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: mocks.client }));

const SECRET = "local-retention-test";
const EVENT = "10000000-0000-4000-8000-000000000001";
const ORDER = "20000000-0000-4000-8000-000000000001";
const PROOF = "30000000-0000-4000-8000-000000000001";
const PATH = `${EVENT}/${ORDER}/${PROOF}.pdf`;
const row = { proof_id: PROOF, event_id: EVENT, order_id: ORDER, storage_path: PATH };

function request(method: "GET" | "POST", secret = SECRET) {
  return new Request("http://localhost/api/cron/payment-proof-retention", {
    method, headers: { Authorization: `Bearer ${secret}` },
  });
}

describe("payment-proof retention endpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("CRON_SECRET", SECRET);
    vi.stubEnv("PAYMENT_PROOF_RETENTION_DAYS", undefined);
    mocks.client.mockReturnValue({ rpc: mocks.rpc, storage: { from: mocks.from } });
    mocks.from.mockReturnValue({ remove: mocks.remove });
    mocks.rpc.mockResolvedValueOnce({ data: [row], error: null });
    mocks.remove.mockResolvedValue({ data: [], error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("requires configuration and authenticates both methods before opening Supabase", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await POST(request("POST"))).status).toBe(503);
    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await POST(request("POST", "wrong"))).status).toBe(401);
    expect((await GET(request("GET", "wrong"))).status).toBe(401);
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("previews a bounded batch without claiming paths or calling Storage", async () => {
    const result = await GET(request("GET"));
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ candidates: 1, invalid: 0, batchFull: false });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("payment_proof_retention_batch", {
      p_days: 90, p_apply: false,
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("uses the configured deadline and finishes only after successful Storage removal", async () => {
    vi.stubEnv("PAYMENT_PROOF_RETENTION_DAYS", "45");
    mocks.rpc.mockResolvedValueOnce({ data: 1, error: null });
    const result = await POST(request("POST"));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ removed: 1 });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "payment_proof_retention_batch", { p_days: 45, p_apply: true });
    expect(mocks.from).toHaveBeenCalledWith("payment-proofs");
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([PATH]);
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "finish_payment_proof_retention", { p_proofs: [PROOF] });
    expect(mocks.remove.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[1]!);
  });

  it("leaves the batch queued on Storage failure", async () => {
    mocks.remove.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    expect((await POST(request("POST"))).status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("reports a metadata failure after an idempotent Storage removal", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    const result = await POST(request("POST"));
    expect(result.status).toBe(503);
    expect(await result.json()).toMatchObject({ error: "retention_finish_failed" });
  });

  it("refuses a path that belongs to another event or order", async () => {
    mocks.rpc.mockReset().mockResolvedValue({
      data: [{ ...row, order_id: EVENT }], error: null,
    });
    const result = await POST(request("POST"));
    expect(result.status).toBe(500);
    expect(await result.json()).toMatchObject({ invalid: 1, removed: 0 });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("rejects a nonnumeric deadline before claiming anything", async () => {
    vi.stubEnv("PAYMENT_PROOF_RETENTION_DAYS", "short");
    expect((await POST(request("POST"))).status).toBe(503);
    expect(mocks.client).not.toHaveBeenCalled();
  });
});
