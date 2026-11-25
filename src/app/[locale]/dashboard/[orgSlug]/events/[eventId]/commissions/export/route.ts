import { getCommissionAccess } from "../access";
import { loadCommissionCsv } from "../statement";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string; orgSlug: string; eventId: string }> },
): Promise<Response> {
  const { orgSlug, eventId } = await params;
  const access = await getCommissionAccess(orgSlug, eventId);
  const headers = { "cache-control": "private, no-store" };
  if (access.status === "signed_out") {
    return Response.json({ error: "not_authenticated" }, { status: 401, headers });
  }
  if (access.status !== "allowed") {
    return Response.json({ error: "not_found" }, { status: 404, headers });
  }

  const csv = await loadCommissionCsv(access.supabase, access.event.id);
  if (csv === null) {
    return Response.json({ error: "export_failed" }, { status: 500, headers });
  }

  return new Response(csv, {
    headers: {
      ...headers,
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="commission-${access.event.id}.csv"`,
    },
  });
}
