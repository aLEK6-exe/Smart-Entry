"use client";

import { useTranslations } from "next-intl";
import { useActionState, useRef, useState } from "react";
import type { OrgRole } from "@/lib/permissions";
import { createInvitation } from "./actions";
import type { InviteState } from "./types";

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

const IDLE: InviteState = { status: "idle" };

export function InviteForm({ orgId, roles }: { orgId: string; roles: OrgRole[] }) {
  const t = useTranslations("Team");
  const tRoles = useTranslations("Dashboard.roles");
  const [state, action, pending] = useActionState(createInvitation, IDLE);
  const [role, setRole] = useState<OrgRole>(roles[0] ?? "door_staff"); // the page never renders this form with no roles

  return (
    <div className="flex flex-col gap-4">
      {state.status === "created" && <CreatedLink state={state} />}

      {/* Changing the key after a success clears the email box for the next invitation. */}
      <form
        key={state.status === "created" ? state.link : "form"}
        action={action}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="orgId" value={orgId} />
        <label className="flex flex-col gap-2 text-sm">
          <span className="opacity-70">{t("roleLabel")}</span>
          <select
            name="role"
            value={role}
            onChange={(event) => setRole(event.target.value as OrgRole)}
            className={input}
          >
            {roles.map((value) => (
              <option key={value} value={value}>
                {tRoles(value)}
              </option>
            ))}
          </select>
          <span className="text-xs opacity-60">{t(`roleHelp.${role}`)}</span>
        </label>

        <label className="flex flex-col gap-2 text-sm">
          <span className="opacity-70">{t("emailLabel")}</span>
          <input
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            maxLength={254}
            className={input}
          />
          <span className="text-xs opacity-60">{t("emailHelp")}</span>
        </label>

        {state.status === "error" && (
          <p role="alert" className="text-sm text-amber-300">
            {t(`errors.${state.error}`)}
          </p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60"
        >
          {pending ? t("creating") : t("createInvite")}
        </button>
      </form>
    </div>
  );
}

function CreatedLink({ state }: { state: Extract<InviteState, { status: "created" }> }) {
  const t = useTranslations("Team");
  const tRoles = useTranslations("Dashboard.roles");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(state.link);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      // Clipboard access can be refused (older browsers, in-app browsers). Select the text so
      // a long-press or Ctrl+C still works.
      fieldRef.current?.select();
      setCopied(false);
      setCopyFailed(true);
    }
  }

  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-3 rounded-xl border border-emerald-400/40 bg-emerald-400/10 p-4"
    >
      <div>
        <h3 className="font-semibold">{t("createdTitle")}</h3>
        <p className="mt-1 text-sm opacity-80">
          {state.email
            ? t("createdForEmail", { role: tRoles(state.role), email: state.email })
            : t("createdForLink", { role: tRoles(state.role) })}
        </p>
      </div>
      <input
        ref={fieldRef}
        readOnly
        value={state.link}
        onFocus={(event) => event.currentTarget.select()}
        aria-label={t("linkLabel")}
        className="w-full rounded-lg border border-white/20 bg-black/30 px-3 py-2 font-mono text-xs"
      />
      <button
        type="button"
        onClick={copy}
        className="w-full rounded-xl bg-white/15 px-4 py-3 text-base font-semibold"
      >
        {copied ? t("copied") : t("copyLink")}
      </button>
      {state.role === "rrpp" && state.email && (
        <a
          href={`mailto:${encodeURIComponent(state.email)}?subject=${encodeURIComponent(t("rrppEmailSubject"))}&body=${encodeURIComponent(t("rrppEmailBody", { link: state.link }))}`}
          className="rounded-xl border border-white/20 px-4 py-3 text-center text-sm font-semibold"
        >
          {t("rrppEmailAction")}
        </a>
      )}
      {copyFailed && <p className="text-sm text-amber-300">{t("copyFailed")}</p>}
      <p className="text-xs opacity-70">{t("onceWarning")}</p>
    </section>
  );
}
