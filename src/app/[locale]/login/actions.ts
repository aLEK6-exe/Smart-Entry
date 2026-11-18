"use server";

import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { safeNextPath } from "@/lib/invitations";
import { createClient } from "@/lib/supabase/server";
import type { SendState, VerifyState } from "./types";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

function validEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_PATTERN.test(email);
}

// Step 1: email the one-time code. A new address creates the account (shouldCreateUser), and
// the reply is identical for new and existing users so it cannot be used to probe who has one.
export async function requestCode(_previous: SendState, formData: FormData): Promise<SendState> {
  const email = text(formData.get("email")).toLowerCase();
  if (!validEmail(email)) {
    return { status: "error", error: "invalid_email", email };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  if (error) {
    const limited = error.status === 429 || error.code === "over_email_send_rate_limit";
    return { status: "error", error: limited ? "rate_limited" : "generic", email };
  }
  return { status: "sent", email };
}

// Step 2: check the code. On success the session cookies are set and we go back to where the
// person was headed (the hidden "next" field), or to the dashboard when there is none.
export async function verifyCode(_previous: VerifyState, formData: FormData): Promise<VerifyState> {
  const email = text(formData.get("email")).toLowerCase();
  const token = text(formData.get("token")).replace(/\s+/g, "");
  // Form data can be posted by anyone, so "next" is checked again here, not trusted from the page.
  const next = safeNextPath(formData.get("next"));
  if (!validEmail(email) || !/^\d{6,10}$/.test(token)) {
    return { status: "error", error: "invalid_code" };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) {
    const serverProblem = error.status !== undefined && error.status >= 500;
    return { status: "error", error: serverProblem ? "generic" : "invalid_code" };
  }

  redirect({ href: next, locale: await getLocale() });
  // redirect() throws and never returns; this line only satisfies the return type.
  return { status: "idle" };
}
