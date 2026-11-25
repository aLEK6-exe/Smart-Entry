"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { UUID } from "./access";

export async function moderate(
  orgId: string,
  eventId: string | null,
  enabled: boolean,
): Promise<"saved" | "error"> {
  if (!UUID.test(orgId) || (eventId !== null && !UUID.test(eventId)) || typeof enabled !== "boolean") {
    return "error";
  }
  const supabase = await createClient();
  // Both RPCs verify platform administrator status inside the transaction.
  const { error } = eventId === null
    ? await supabase.rpc("set_platform_org_suspended", { p_org: orgId, p_suspended: enabled })
    : await supabase.rpc("set_platform_event_unlisted", {
        p_org: orgId, p_event: eventId, p_unlisted: enabled,
      });
  if (error) return "error";

  revalidatePath("/[locale]/admin", "page");
  revalidatePath("/[locale]/admin/[orgId]", "page");
  revalidatePath("/[locale]/agenda", "page");
  return "saved";
}
