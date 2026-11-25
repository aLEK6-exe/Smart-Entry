import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { POST } from "./route";

const event = "00000000-0000-0000-0000-000000000001";
const device = "00000000-0000-0000-0000-000000000002";
const scan = "00000000-0000-0000-0000-000000000003";
const valid = { event, device, scan };
const answer = {
  id: "00000000-0000-0000-0000-000000000004",
  scan_id: scan,
  at: "2026-12-05T12:00:00Z",
  entries_restored: 3,
  replayed: false,
};

function request(body: unknown): Request {
  return new Request("http://localhost/api/scan/undo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/scan/undo", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createClient.mockResolvedValue({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc });
    mocks.getUser.mockResolvedValue({ data: { user: { id: "supervisor" } } });
    mocks.rpc.mockResolvedValue({ data: answer, error: null });
  });

  it("rejects malformed JSON before opening a database session", async () => {
    const response = await POST(new Request("http://localhost/api/scan/undo", { method: "POST", body: "{" }));
    expect(response.status).toBe(400);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it.each([
    null, [], "invalid", {},
    { event, device },
    { ...valid, event: "invalid" },
    { ...valid, device: null },
    { ...valid, scan: 123 },
    { ...valid, entries: 999 },
  ])("rejects invalid request bodies: %j", async (body) => {
    const response = await POST(request(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "bad_request" });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("requires an authenticated user", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const response = await POST(request(valid));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "not_authenticated" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("delegates restoration and authorization to the undo RPC", async () => {
    const response = await POST(request(valid));
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("undo_admission", {
      p_event: event, p_device: device, p_scan: scan,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual(answer);
  });

  it("preserves the server's idempotent replay result", async () => {
    const replay = { ...answer, replayed: true };
    mocks.rpc.mockResolvedValue({ data: replay, error: null });
    const response = await POST(request(valid));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(replay);
  });

  it.each([
    ["28000", "not authenticated", 401, "not_authenticated"],
    ["42501", "not allowed", 403, "not_allowed"],
    ["42501", "device_not_allowed", 403, "not_allowed"],
    ["22023", "undo_request_invalid", 400, "bad_request"],
    ["P0002", "admission_not_found", 404, "admission_not_found"],
    ["P0001", "undo_window_expired", 409, "undo_window_expired"],
    ["P0001", "not_latest_admission", 409, "not_latest_admission"],
    ["P0001", "unexpected internal detail", 500, "undo_failed"],
    ["XX000", "private database detail", 500, "undo_failed"],
  ])("maps SQL error %s (%s) to HTTP %s", async (code, message, status, expected) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });
    const response = await POST(request(valid));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: expected });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each([null, [], "invalid"])("rejects malformed RPC responses: %j", async (data) => {
    mocks.rpc.mockResolvedValue({ data, error: null });
    const response = await POST(request(valid));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "undo_failed" });
  });
});
