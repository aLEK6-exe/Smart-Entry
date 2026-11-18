import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { invitePath } from "@/lib/invitations";
import { createClient } from "@/lib/supabase/server";
import { AcceptForm } from "./accept-form";

// The secret is in the address. Keep the page out of search results, and keep the address out of
// the Referer header of anything this page might ever link to or load.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function InvitePage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    // Signed out: sign in first, then come straight back here (login honours ?next=).
    redirect({ href: { pathname: "/login", query: { next: invitePath(token) } }, locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Opening the link never joins anyone. Link previews (WhatsApp, email scanners) fetch pages
  // too, and would otherwise use up the invitation. Joining happens only on the button press.
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6">
      <AcceptForm token={token} email={user.email ?? ""} />
    </main>
  );
}
