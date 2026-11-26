"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/lib/encoding";
import { createClient } from "@/lib/supabase/server";

export type ModerationState = { status: "idle" | "saved" | "denied" | "missing" | "failed" };

export async function moderate(
  orgId: string,
  eventId: string | null,
  active: boolean,
  _previous: ModerationState,
): Promise<ModerationState> {
  if (!isUuid(orgId) || (eventId !== null && !isUuid(eventId)) || typeof active !== "boolean") {
    return { status: "failed" };
  }
  const supabase = await createClient();
  // The RPC checks platform membership for every mutation and owns the audit transaction.
  const { error } = eventId === null
    ? await supabase.rpc("moderate_organization", { p_org: orgId, p_suspended: active })
    : await supabase.rpc("moderate_event_listing", { p_org: orgId, p_event: eventId, p_unlisted: active });
  if (error) {
    if (error.code === "42501") return { status: "denied" };
    if (error.code === "P0002") return { status: "missing" };
    return { status: "failed" };
  }

  revalidatePath("/[locale]/admin", "page");
  revalidatePath("/[locale]/admin/[orgSlug]", "page");
  revalidatePath("/[locale]/agenda", "page");
  return { status: "saved" };
}
