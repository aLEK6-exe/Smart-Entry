"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
import type { OrgRole } from "@/lib/permissions";
import { changeMemberRole, removeMember } from "./actions";
import type { MemberState } from "./types";

const IDLE: MemberState = { status: "idle" };

// The message for a failed change. When the list on screen is out of date (the person was already
// removed, or is gone), the row has to stay visible so the message can be read, so the page is
// refreshed by hand with a button instead of automatically.
function ErrorNote({ state }: { state: MemberState }) {
  const t = useTranslations("Team");
  const router = useRouter();
  if (state.status !== "error") return null;

  const stale = state.error === "already_removed" || state.error === "not_found";
  return (
    <div role="alert" className="flex flex-col gap-2 font-body text-sm font-medium text-danger">
      <p>{t(`memberErrors.${state.error}`)}</p>
      {stale && (
        <Button type="button" variant="secondary" onClick={() => router.refresh()} className="self-start">
          {t("refresh")}
        </Button>
      )}
    </div>
  );
}

type Props = {
  orgId: string;
  memberId: string;
  email: string;
};

/**
 * Role picker for one member. `roles` is what this person may give (the page works it out with
 * memberActions) and includes the member's current role. Saving needs a tap on the button, so a
 * slip on the dropdown on a phone never changes anyone's access. The page gives this component a
 * key that includes the current role, so it starts over from the new role after a save.
 */
export function RoleForm({
  orgId,
  memberId,
  email,
  currentRole,
  roles,
}: Props & { currentRole: OrgRole; roles: OrgRole[] }) {
  const t = useTranslations("Team");
  const tRoles = useTranslations("Dashboard.roles");
  const [state, action, pending] = useActionState(changeMemberRole, IDLE);
  const [role, setRole] = useState<OrgRole>(currentRole);
  const changed = role !== currentRole;
  // The select would not survive React's form reset by itself: after a refused change it would
  // show the old role while the Save button was still about to send the new one.
  const keepChoices = useKeepChoicesOnReset();

  return (
    <form ref={keepChoices} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="memberId" value={memberId} />
      <div className="flex flex-wrap items-end gap-2">
        {/* The visible label is "Role"; the name read aloud also says whose, because a screen
            reader hears this select once per member. */}
        <Field label={t("roleLabel")} hint={t(`roleHelp.${role}`)} className="min-w-0 flex-1">
          {(control) => (
            <Select
              {...control}
              name="role"
              value={role}
              onChange={(event) => setRole(event.target.value as OrgRole)}
              aria-label={t("roleSelectLabel", { email })}
            >
              {roles.map((value) => (
                <option key={value} value={value}>
                  {tRoles(value)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {changed && (
          <Button type="submit" loading={pending} className="shrink-0">
            {t("saveRole")}
          </Button>
        )}
      </div>
      <ErrorNote state={state} />
    </form>
  );
}

/**
 * Remove (or, on your own row, leave) with a confirmation step. Nothing is sent until the second
 * tap. The confirmation is a separate component so cancelling throws away its state, including
 * any error from an earlier try.
 */
export function RemoveControl({ orgId, memberId, email, self }: Props & { self: boolean }) {
  const t = useTranslations("Team");
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <Button type="button" variant="secondary" onClick={() => setConfirming(true)} className="self-start">
        {self ? t("leave") : t("remove")}
      </Button>
    );
  }
  return (
    <ConfirmRemove
      orgId={orgId}
      memberId={memberId}
      email={email}
      self={self}
      onCancel={() => setConfirming(false)}
    />
  );
}

function ConfirmRemove({
  orgId,
  memberId,
  email,
  self,
  onCancel,
}: Props & { self: boolean; onCancel: () => void }) {
  const t = useTranslations("Team");
  const [state, action, pending] = useActionState(removeMember, IDLE);

  return (
    <form
      action={action}
      className="flex flex-col gap-3 rounded-ui-md border border-danger bg-danger-soft p-4 text-fg"
    >
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="memberId" value={memberId} />
      <p className="font-body text-sm font-medium">{self ? t("removeConfirmSelf") : t("removeConfirm", { email })}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" loading={pending}>
          {self ? t("confirmLeave") : t("confirmRemove")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
      <ErrorNote state={state} />
    </form>
  );
}
