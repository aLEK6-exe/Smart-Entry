"use server";

import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/server";

// Creating an organization is no longer here: only a platform admin creates one, from the admin
// area, and names its owner by email (AUTH-02; see src/app/[locale]/admin/actions.ts).

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect({ href: "/login", locale: await getLocale() });
}
