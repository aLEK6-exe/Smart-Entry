"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { cleanEventForm, mapEventError } from "@/lib/events";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { CreateEventState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// create_event() is the only way to create an event (the browser has no INSERT on the table). It
// checks that the caller is an owner or a manager of the organization, checks every value again,
// forces status = 'draft', and writes the audit log. We still check first so the form fails fast
// with a clear message and so nothing that could not be saved is ever sent.
//
// The order is: who is asking, then the organization, then the values. The values come last
// because cleanEventForm needs the organization's default currency (read here from the database,
// never taken from the form), and because create_event itself checks authority before the values:
// a reviewer who sends bad values is told "not allowed", not what is wrong with them.
export async function createEvent(
  _previous: CreateEventState,
  formData: FormData,
): Promise<CreateEventState> {
  const orgIdValue = formData.get("orgId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  if (!UUID.test(orgId)) return { status: "error", error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_events")) return { status: "error", error: "not_allowed" };

  // The default currency and the short address (for the redirect) come from the database.
  const { data: org } = await supabase
    .from("organizations")
    .select("slug, default_currency")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { status: "error", error: "not_found" };

  const cleaned = cleanEventForm(
    {
      title: formData.get("title"),
      slug: formData.get("slug"),
      startsAt: formData.get("startsAt"),
      endsAt: formData.get("endsAt"),
      timezone: formData.get("timezone"),
      currency: formData.get("currency"),
    },
    // char(3) in the database; trimmed in case a driver ever hands it back padded. It is the
    // fallback when the currency is left blank.
    { defaultCurrency: String(org.default_currency ?? "").trim() },
  );
  if (!cleaned.ok) return { status: "error", error: cleaned.error };
  const { event } = cleaned;

  const { error } = await supabase.rpc("create_event", {
    p_org: orgId,
    p_title: event.title,
    p_slug: event.slug,
    p_starts_at: event.startsAt,
    p_ends_at: event.endsAt,
    p_timezone: event.timezone,
    p_currency: event.currency,
  });
  if (error) return { status: "error", error: mapEventError(error) };

  // The events list and the organization's Overview both show the events: make sure they show
  // the new draft.
  revalidatePath("/[locale]/dashboard/[orgSlug]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events", "page");

  redirect({ href: `/dashboard/${org.slug}/events`, locale: await getLocale() });
  // redirect() throws and never returns; this line only satisfies the return type.
  return { status: "idle" };
}
