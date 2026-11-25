import "server-only";

import { notFound } from "next/navigation";
import { redirect } from "@/i18n/navigation";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { createClient } from "@/lib/supabase/server";

export async function platformAdminClient(locale: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect({ href: "/login", locale });
  if (!(await isPlatformAdmin(supabase))) notFound();
  return supabase;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
