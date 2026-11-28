"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
import { Link } from "@/i18n/navigation";
import { ASSIGNED_FIELD, GATE_MAX_LENGTH, gateField } from "@/lib/door-assignments";
import type { DoorStaffMember } from "./door-staff";
import { saveDoorStaff } from "./door-staff-actions";
import type { DoorStaffState } from "./door-staff-types";

const IDLE: DoorStaffState = { status: "idle" };

type Choice = { assigned: boolean; gate: string };

/**
 * Who scans at this event (AUTH-04, SCN-11). A member with the Door staff role sees, in the
 * scanner, only the events they are assigned to; this card is where an owner or a manager
 * assigns them, with an optional gate name the scanner then offers as the phone's gate.
 *
 * One form and one Save button: the page's other short cards save at once, but here a person
 * usually ticks several names in a row and types a gate for each, which is one decision.
 * The form keeps what the person chose after a refused save, so Save can be pressed again.
 * `staff` is null when the list could not be read.
 */
export function DoorStaffSection({
  orgId,
  orgSlug,
  eventId,
  staff,
}: {
  orgId: string;
  orgSlug: string;
  eventId: string;
  staff: DoorStaffMember[] | null;
}) {
  const t = useTranslations("Events.doorStaff");
  const [state, formAction, pending] = useActionState(
    saveDoorStaff.bind(null, orgId, eventId),
    IDLE,
  );
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(
      (staff ?? []).map((member) => [
        member.membershipId,
        { assigned: member.assigned, gate: member.gate ?? "" },
      ]),
    ),
  );
  // The checkboxes are controlled, so they would not survive React's form reset by themselves.
  const keepChoices = useKeepChoicesOnReset();

  const setChoice = (membershipId: string, change: Partial<Choice>) =>
    setChoices((current) => ({
      ...current,
      [membershipId]: { ...(current[membershipId] ?? { assigned: false, gate: "" }), ...change },
    }));

  return (
    <Surface as="section" aria-labelledby="door-staff-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="door-staff-heading" className="font-display text-lg font-semibold text-fg">
          {t("title")}
        </h2>
        <p className="mt-1 font-body text-sm text-fg-muted">{t("description")}</p>
      </div>

      {staff === null ? (
        <Banner tone="danger" role="alert">
          {t("loadFailed")}
        </Banner>
      ) : staff.length === 0 ? (
        <div className="flex flex-col items-start gap-2 font-body text-sm text-fg-muted">
          <p>{t("empty")}</p>
          <Link href={`/dashboard/${orgSlug}/team`} className={textLinkClasses()}>
            {t("inviteLink")}
          </Link>
        </div>
      ) : (
        <form ref={keepChoices} action={formAction} className="flex flex-col gap-4">
          <ul className="flex flex-col divide-y divide-line">
            {staff.map((member) => {
              const choice = choices[member.membershipId] ?? { assigned: false, gate: "" };
              return (
                <li key={member.membershipId} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
                  {/* The whole row is the label: a 44 px target. An unchecked box sends nothing,
                      so the choice travels in a hidden input of its own. */}
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 font-body text-sm text-fg">
                    {choice.assigned && (
                      <input type="hidden" name={ASSIGNED_FIELD} value={member.membershipId} />
                    )}
                    <input
                      type="checkbox"
                      checked={choice.assigned}
                      onChange={(event) =>
                        setChoice(member.membershipId, { assigned: event.target.checked })
                      }
                      className="size-5 shrink-0 accent-accent"
                    />
                    <span className="min-w-0 font-medium break-all">
                      {member.email ?? t("noEmail")}
                    </span>
                  </label>
                  {choice.assigned && (
                    <Field label={t("gateLabel")} hint={t("gateHint")} className="pl-8">
                      {(control) => (
                        <Input
                          {...control}
                          name={gateField(member.membershipId)}
                          value={choice.gate}
                          onChange={(event) =>
                            setChoice(member.membershipId, { gate: event.target.value })
                          }
                          maxLength={GATE_MAX_LENGTH}
                          autoComplete="off"
                        />
                      )}
                    </Field>
                  )}
                </li>
              );
            })}
          </ul>

          {state.status === "saved" && (
            <Banner tone="success" role="status">
              {t("saved")}
            </Banner>
          )}
          {state.status === "error" && (
            <Banner tone="danger" role="alert">
              {t(`errors.${state.error}`, { max: GATE_MAX_LENGTH })}
            </Banner>
          )}

          <Button type="submit" variant="secondary" loading={pending} className="self-start">
            {t("save")}
          </Button>
        </form>
      )}

      <p className="font-body text-sm text-fg-muted">{t("supervisorsNote")}</p>
    </Surface>
  );
}
