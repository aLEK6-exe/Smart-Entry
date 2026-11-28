"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button, buttonClasses } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { acceptInvitation, switchAccount } from "./actions";
import type { AcceptState } from "./types";

const IDLE: AcceptState = { status: "idle" };

export function AcceptForm({ token, email }: { token: string; email: string }) {
  const t = useTranslations("Invite");
  const [state, action, pending] = useActionState(acceptInvitation, IDLE);

  const error = state.status === "error" ? state.error : null;
  // Only a hiccup is worth retrying with the same link. Every other refusal is final for this
  // link (used, cancelled, expired, suspended team, already a member) or for this account.
  const canAccept = error === null || error === "generic";
  const wrongAccount = error === "email_mismatch";

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-balance text-fg">{t("title")}</h1>
        <p className="mt-2 font-body text-sm break-all text-fg-muted">{t("signedInAs", { email })}</p>
        {error === null && <p className="mt-4 font-body text-base text-fg">{t("body")}</p>}
      </div>

      {error !== null && (
        <Banner tone="danger" role="alert">
          {t(`errors.${error}`)}
        </Banner>
      )}

      {canAccept && (
        <form action={action}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit" loading={pending} className="w-full">
            {t("accept")}
          </Button>
        </form>
      )}

      {!canAccept && !wrongAccount && (
        <Link href="/dashboard" className={buttonClasses("primary", "w-full")}>
          {t("goToDashboard")}
        </Link>
      )}

      {/* With the wrong account, switching is the one thing left to do, so it is the main
          button; otherwise it is the quiet way out under the accept button. */}
      {(canAccept || wrongAccount) && (
        <form action={switchAccount}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit" variant={wrongAccount ? "primary" : "ghost"} className="w-full">
            {t("switchAccount")}
          </Button>
        </form>
      )}
    </div>
  );
}
