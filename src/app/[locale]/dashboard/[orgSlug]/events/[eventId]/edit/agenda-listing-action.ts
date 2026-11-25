"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function updateAgendaListing(
  orgId: string,
  eventId: string,
  _previous: "saved" | "error" | null,
  formData: FormData,
): Promise<"saved" | "error"> {
  const listed = formData.get("listed");
  if (!UUID.test(orgId) || !UUID.test(eventId) || (listed !== "true" && listed !== "false")) {
    return "error";
  }

  const supabase = await createClient();
  // The RPC verifies the signed-in caller's role and binds the event to the form's organization.
  const { error } = await supabase.rpc("set_event_agenda_listing", {
    p_org: orgId,
    p_event: eventId,
    p_listed: listed === "true",
  });
  if (error) return "error";

  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");
  revalidatePath("/[locale]/agenda", "page");
  return "saved";
}
