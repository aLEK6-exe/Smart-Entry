"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import type { OrgRole } from "@/lib/permissions";
import { changeMemberRole, removeMember } from "./actions";
import type { MemberState } from "./types";

const IDLE: MemberState = { status: "idle" };

const select =
  "min-w-0 flex-1 rounded-xl border border-white/20 bg-white/5 px-3 py-2 text-base outline-none focus:border-violet-400";

// The message for a failed change. When the list on screen is out of date (the person was already
// removed, or is gone), the row has to stay visible so the message can be read, so the page is
// refreshed by hand with a button instead of automatically.
function ErrorNote({ state }: { state: MemberState }) {
  const t = useTranslations("Team");
  const router = useRouter();
  if (state.status !== "error") return null;

  const stale = state.error === "already_removed" || state.error === "not_found";
  return (
    <div role="alert" className="flex flex-col gap-2 text-sm text-amber-300">
      <p>{t(`memberErrors.${state.error}`)}</p>
      {stale && (
        <button
          type="button"
          onClick={() => router.refresh()}
          className="self-start rounded-lg bg-white/10 px-3 py-2 text-white"
        >
          {t("refresh")}
        </button>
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

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="memberId" value={memberId} />
      <div className="flex items-center gap-2">
        <select
          name="role"
          value={role}
          onChange={(event) => setRole(event.target.value as OrgRole)}
          aria-label={t("roleSelectLabel", { email })}
          className={select}
        >
          {roles.map((value) => (
            <option key={value} value={value}>
              {tRoles(value)}
            </option>
          ))}
        </select>
        {changed && (
          <button
            type="submit"
            disabled={pending}
            className="shrink-0 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold disabled:opacity-60"
          >
            {pending ? t("savingRole") : t("saveRole")}
          </button>
        )}
      </div>
      <p className="text-xs opacity-60">{t(`roleHelp.${role}`)}</p>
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
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="self-start rounded-lg bg-white/10 px-3 py-2 text-sm"
      >
        {self ? t("leave") : t("remove")}
      </button>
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
      className="flex flex-col gap-3 rounded-xl border border-amber-300/40 bg-amber-300/10 p-3"
    >
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="memberId" value={memberId} />
      <p className="text-sm">{self ? t("removeConfirmSelf") : t("removeConfirm", { email })}</p>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          {pending ? t("removing") : self ? t("confirmLeave") : t("confirmRemove")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded-xl bg-white/10 px-4 py-2 text-sm disabled:opacity-60"
        >
          {t("cancel")}
        </button>
      </div>
      <ErrorNote state={state} />
    </form>
  );
}
