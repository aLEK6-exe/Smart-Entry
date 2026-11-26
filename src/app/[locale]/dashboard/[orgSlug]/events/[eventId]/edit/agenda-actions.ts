"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/lib/encoding";
import { createClient } from "@/lib/supabase/server";

export type AgendaListingState =
  | { status: "idle" | "saved" }
  | { status: "error"; error: "notAllowed" | "eventUnavailable" | "generic" };

export async function updateAgendaListing(
  orgId: string,
  eventId: string,
  _previous: AgendaListingState,
  formData: FormData,
): Promise<AgendaListingState> {
  const listed = formData.get("listed");
  if (!isUuid(orgId) || !isUuid(eventId) || (listed !== "true" && listed !== "false")) {
    return { status: "error", error: "generic" };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_event_agenda_listing", {
    p_org: orgId,
    p_event: eventId,
    p_listed: listed === "true",
  });
  if (error) {
    if (error.code === "28000" || error.code === "42501") {
      return { status: "error", error: "notAllowed" };
    }
    if (error.code === "P0002" || error.code === "55000") {
      return { status: "error", error: "eventUnavailable" };
    }
    return { status: "error", error: "generic" };
  }

  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");
  revalidatePath("/[locale]/agenda", "page");
  return { status: "saved" };
}
