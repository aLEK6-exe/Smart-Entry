import { createClient } from "@/lib/supabase/server";

// SCN-14: online-only undo. The SQL RPC owns authorization, timing,
// latest-admission validation, idempotency and transactional restoration.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function reply(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return reply({ error: "bad_request" }, 400);
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return reply({ error: "bad_request" }, 400);
  }

  const fields = body as Record<string, unknown>;
  const { event, device, scan } = fields;
  if (Object.keys(fields).length !== 3 || !isUuid(event) || !isUuid(device) || !isUuid(scan)) {
    return reply({ error: "bad_request" }, 400);
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return reply({ error: "not_authenticated" }, 401);
  }

  const { data, error } = await supabase.rpc("undo_admission", {
    p_event: event,
    p_device: device,
    p_scan: scan,
  });

  if (error) {
    if (error.code === "28000") {
      return reply({ error: "not_authenticated" }, 401);
    }
    if (error.code === "42501") {
      return reply({ error: "not_allowed" }, 403);
    }
    if (error.code === "22023") {
      return reply({ error: "bad_request" }, 400);
    }
    if (error.code === "P0002") {
      return reply({ error: "admission_not_found" }, 404);
    }
    if (error.code === "P0001") {
      if (error.message === "undo_window_expired" || error.message === "not_latest_admission") {
        return reply({ error: error.message }, 409);
      }
    }
    return reply({ error: "undo_failed" }, 500);
  }

  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return reply({ error: "undo_failed" }, 500);
  }

  return reply(data, 200);
}
