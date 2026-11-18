"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Link } from "@/i18n/navigation";
import { acceptInvitation, switchAccount } from "./actions";
import type { AcceptState } from "./types";

const primary =
  "block w-full rounded-xl bg-violet-600 px-4 py-3 text-center text-base font-semibold disabled:opacity-60";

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
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="mt-2 break-all text-sm opacity-70">{t("signedInAs", { email })}</p>
        {error === null && <p className="mt-4 opacity-80">{t("body")}</p>}
      </div>

      {error !== null && (
        <p role="alert" className="text-amber-300">
          {t(`errors.${error}`)}
        </p>
      )}

      {canAccept && (
        <form action={action}>
          <input type="hidden" name="token" value={token} />
          <button type="submit" disabled={pending} className={primary}>
            {pending ? t("accepting") : t("accept")}
          </button>
        </form>
      )}

      {!canAccept && !wrongAccount && (
        <Link href="/dashboard" className={primary}>
          {t("goToDashboard")}
        </Link>
      )}

      {(canAccept || wrongAccount) && (
        <form action={switchAccount}>
          <input type="hidden" name="token" value={token} />
          <button
            type="submit"
            className={wrongAccount ? primary : "w-full text-center text-sm underline opacity-70"}
          >
            {t("switchAccount")}
          </button>
        </form>
      )}
    </div>
  );
}
