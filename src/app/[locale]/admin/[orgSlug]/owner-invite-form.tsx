"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { inviteOwner, type OwnerInviteState } from "../actions";
import { OwnerLinkBox } from "../owner-link";

const IDLE: OwnerInviteState = { status: "idle" };

/**
 * A new owner link for an organization that has no owner yet: the first one expired, got lost,
 * or went to the wrong address. `defaultEmail` is the email the waiting link was made for.
 */
export function OwnerInviteForm({ orgId, defaultEmail }: { orgId: string; defaultEmail: string }) {
  const t = useTranslations("Moderation.owner");
  const [state, action, pending] = useActionState(inviteOwner.bind(null, orgId), IDLE);
  // Controlled: React empties a form after its action answers, and a refused email must stay.
  const [email, setEmail] = useState(defaultEmail);

  return (
    <div className="flex flex-col gap-4">
      {state.status === "created" && <OwnerLinkBox owner={state.owner} />}
      <form action={action} className="flex flex-col gap-4">
        <Field label={t("email")} hint={t("newLinkEffect")} required>
          {(control) => (
            <Input
              {...control}
              name="ownerEmail"
              type="email"
              inputMode="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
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
        <Button type="submit" variant="secondary" loading={pending} className="w-full sm:w-auto sm:self-start">
          {t("newLink")}
        </Button>
      </form>
    </div>
  );
}
