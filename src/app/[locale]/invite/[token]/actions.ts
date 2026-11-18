"use server";

import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { DEFAULT_NEXT_PATH, invitePath, mapAcceptError } from "@/lib/invitations";
import { isValidSlug } from "@/lib/slug";
import { createClient } from "@/lib/supabase/server";
import type { AcceptState } from "./types";

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

// The sign-in page with "come back here afterwards". The path is built from the token, not taken
// from the form, and the sign-in page checks it again (safeNextPath).
function signInHref(token: string) {
  const next = token === "" ? DEFAULT_NEXT_PATH : invitePath(token);
  return { pathname: "/login", query: { next } };
}

// accept_invitation() is the real authority (token, expiry, email, suspended team, already a
// member) and rolls everything back on any refusal, so a refused attempt never uses up the
// invitation. This only passes the token along and turns the refusal into a friendly key.
export async function acceptInvitation(
  _previous: AcceptState,
  formData: FormData,
): Promise<AcceptState> {
  const token = text(formData.get("token"));
  if (token === "") return { status: "error", error: "not_found" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invitation", { p_token: token });
  const locale = await getLocale();

  if (error) {
    const mapped = mapAcceptError(error);
    if (mapped === "not_signed_in") {
      // The session ran out while the page was open: sign in again and come back to this link.
      redirect({ href: signInHref(token), locale });
      return { status: "idle" };
    }
    return { status: "error", error: mapped };
  }

  // accept_invitation returns a TABLE, so data is an array of rows: land on the home of the team
  // the person just joined. If the slug is missing (or not a plausible slug), the dashboard
  // already lists that team.
  const slug: unknown = data?.[0]?.accepted_org_slug;
  const href = typeof slug === "string" && isValidSlug(slug) ? `/dashboard/${slug}` : DEFAULT_NEXT_PATH;
  redirect({ href, locale });
  // redirect() throws and never returns; this line only satisfies the return type.
  return { status: "idle" };
}

// "Not my account": sign out, then go to sign-in and come back to this same invitation. Needed
// for invitations tied to an email (email_mismatch) when the browser is signed in as someone else.
export async function switchAccount(formData: FormData): Promise<void> {
  const token = text(formData.get("token"));
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect({ href: signInHref(token), locale: await getLocale() });
}
