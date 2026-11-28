"use client";

import { useTranslations } from "next-intl";
import { useActionState, useRef, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button, buttonClasses } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
import type { OrgRole } from "@/lib/permissions";
import { createInvitation } from "./actions";
import type { InviteState } from "./types";

const IDLE: InviteState = { status: "idle" };

export function InviteForm({ orgId, roles }: { orgId: string; roles: OrgRole[] }) {
  const t = useTranslations("Team");
  const tRoles = useTranslations("Dashboard.roles");
  const [state, action, pending] = useActionState(createInvitation, IDLE);
  const [role, setRole] = useState<OrgRole>(roles[0] ?? "door_staff"); // the page never renders this form with no roles
  // The role select would not survive React's form reset by itself: a refused invitation would
  // put it back to the first role while the help text still described the one that was chosen.
  const keepChoices = useKeepChoicesOnReset();

  return (
    <div className="flex flex-col gap-5">
      {state.status === "created" && <CreatedLink state={state} />}

      {/* Changing the key after a success clears the email box for the next invitation. */}
      <form
        key={state.status === "created" ? state.link : "form"}
        ref={keepChoices}
        action={action}
        className="flex flex-col gap-5"
      >
        <input type="hidden" name="orgId" value={orgId} />
        <Field label={t("roleLabel")} hint={t(`roleHelp.${role}`)}>
          {(control) => (
            <Select
              {...control}
              name="role"
              value={role}
              onChange={(event) => setRole(event.target.value as OrgRole)}
            >
              {roles.map((value) => (
                <option key={value} value={value}>
                  {tRoles(value)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field label={t("emailLabel")} hint={t("emailHelp")}>
          {(control) => (
            <Input
              {...control}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              maxLength={254}
            />
          )}
        </Field>

        {state.status === "error" && (
          <Banner tone="danger" role="alert">
            {t(`errors.${state.error}`)}
          </Banner>
        )}

        <Button type="submit" loading={pending} className="w-full sm:w-auto sm:self-start">
          {t("createInvite")}
        </Button>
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
      className="flex flex-col gap-3 rounded-ui-md border border-success bg-success-soft p-4 text-fg"
    >
      <div>
        <h3 className="font-display text-base font-semibold">{t("createdTitle")}</h3>
        <p className="mt-1 font-body text-sm">
          {state.email
            ? t("createdForEmail", { role: tRoles(state.role), email: state.email })
            : t("createdForLink", { role: tRoles(state.role) })}
        </p>
      </div>
      <Input
        ref={fieldRef}
        readOnly
        value={state.link}
        onFocus={(event) => event.currentTarget.select()}
        aria-label={t("linkLabel")}
        className="font-mono text-sm"
      />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="button" onClick={copy}>
          {copied ? t("copied") : t("copyLink")}
        </Button>
        {state.role === "rrpp" && state.email && (
          <a
            href={`mailto:${encodeURIComponent(state.email)}?subject=${encodeURIComponent(t("rrppEmailSubject"))}&body=${encodeURIComponent(t("rrppEmailBody", { link: state.link }))}`}
            className={buttonClasses("secondary")}
          >
            {t("rrppEmailAction")}
          </a>
        )}
      </div>
      {copyFailed && (
        <p role="alert" className="font-body text-sm font-medium text-danger">
          {t("copyFailed")}
        </p>
      )}
      <p className="font-body text-sm text-fg-muted">{t("onceWarning")}</p>
    </section>
  );
}
