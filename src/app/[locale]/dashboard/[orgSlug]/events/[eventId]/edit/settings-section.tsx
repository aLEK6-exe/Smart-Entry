"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
import { BANK_DETAIL_MAX, type BankDetailField, type BankDetails } from "@/lib/org-settings";
import {
  HOLD_MINUTES_MAX,
  HOLD_MINUTES_MIN,
  MAX_ENTRIES_MAX,
  MAX_ENTRIES_MIN,
  RECIPIENT_NAMES_MODES,
  eventSettingsErrorField,
  type EventSettings,
  type EventSettingsErrorField,
  type RecipientNamesMode,
} from "@/lib/event-settings";
import { updateEventSettings } from "./settings-actions";
import type { EventSettingsState } from "./settings-types";

const IDLE: EventSettingsState = { status: "idle" };

// Every error field has an input on this form, so an error is always shown under its own field;
// only an error about the whole form (locked, not allowed, not found, bank details refused,
// generic) is shown above the button.

// The numbers a message can name. A message that does not use them simply ignores them.
function limitsFor(field: EventSettingsErrorField | null): { min: number; max: number } {
  switch (field) {
    case "hold_minutes":
      return { min: HOLD_MINUTES_MIN, max: HOLD_MINUTES_MAX };
    case "max_entries":
      return { min: MAX_ENTRIES_MIN, max: MAX_ENTRIES_MAX };
    case "bank":
    case "holder":
    case "account":
    case "notes":
      return { min: 0, max: BANK_DETAIL_MAX[field] };
    default:
      return { min: 0, max: 0 };
  }
}

// What is typed on screen. The two numbers stay text while they are typed (a half-typed or empty
// number must not be forced into a number); the server cleans them.
type FormValues = {
  holdMinutes: string;
  proofRequired: boolean;
  maxEntriesPerOrder: string;
  allowSeparate: boolean;
  allowGroup: boolean;
  recipientNames: RecipientNamesMode;
  bankDetailsOverride: BankDetails;
};

function toForm(settings: EventSettings): FormValues {
  return {
    holdMinutes: String(settings.holdMinutes),
    proofRequired: settings.proofRequired,
    maxEntriesPerOrder: String(settings.maxEntriesPerOrder),
    allowSeparate: settings.allowSeparate,
    allowGroup: settings.allowGroup,
    recipientNames: settings.recipientNames,
    bankDetailsOverride: settings.bankDetailsOverride,
  };
}

const BANK_FIELDS: readonly BankDetailField[] = ["bank", "holder", "account", "notes"];

function sameForm(a: FormValues, b: FormValues): boolean {
  return (
    a.holdMinutes === b.holdMinutes &&
    a.proofRequired === b.proofRequired &&
    a.maxEntriesPerOrder === b.maxEntriesPerOrder &&
    a.allowSeparate === b.allowSeparate &&
    a.allowGroup === b.allowGroup &&
    a.recipientNames === b.recipientNames &&
    BANK_FIELDS.every((field) => a.bankDetailsOverride[field] === b.bankDetailsOverride[field])
  );
}

// A controlled checkbox. It has no name on purpose: an unchecked checkbox sends nothing, and a
// missing value is refused, so the value travels in a hidden input as "true" or "false".
// The whole row is the label (a 44 px target): the native box in the accent color, then the name
// of the option with its explanation under it.
function CheckRow({
  name,
  checked,
  onChange,
  label,
  help,
}: {
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  help: string;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-0.5 font-body text-sm text-fg">
      <input type="hidden" name={name} value={String(checked)} />
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-5 shrink-0 accent-accent"
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="text-fg-muted">{help}</span>
      </span>
    </label>
  );
}

/**
 * The seven sale settings of an event (hold time, proof of payment, people per order, ways to
 * buy, recipient names and the bank details override), saved together with their own button
 * (update_event_settings takes all seven every time). It sits BELOW the event form and is a form
 * of its own: saving one never saves, or wipes, the other.
 *
 * The inputs are controlled on purpose: React 19 empties a form after its action finishes, and a
 * failed save must never wipe what someone just typed (least of all a bank account number). There
 * is no maxLength anywhere (a browser cuts pasted text without saying so; a too-long value is
 * refused with a message and never cut short) and nothing is `required` (an empty field gets a
 * friendly message in the language of the site, not the browser's).
 *
 * After a save the fields show the cleaned values that were stored. "Saved" is shown only while
 * the form still matches what was saved: any edit hides it. The four bank fields empty means "use
 * the organization's"; the page says so next to them.
 */
export function EventSettingsSection({
  orgId,
  eventId,
  initial,
}: {
  orgId: string;
  eventId: string;
  initial: EventSettings;
}) {
  const t = useTranslations("Events");
  // The labels and hints of the four bank fields are the ones of the organization's settings page.
  const ts = useTranslations("Settings");
  const [form, setForm] = useState<FormValues>(() => toForm(initial));
  const [savedForm, setSavedForm] = useState<FormValues | null>(null);

  const [state, action, pending] = useActionState(
    async (previous: EventSettingsState, formData: FormData): Promise<EventSettingsState> => {
      const result = await updateEventSettings(previous, formData);
      if (result.status === "saved") {
        const stored = toForm(result.settings);
        setForm(stored);
        setSavedForm(stored);
      }
      return result;
    },
    IDLE,
  );

  // The three checkboxes and the names select would not survive React's form reset by
  // themselves. The checkboxes' VALUES were always safe (they travel in hidden inputs); what
  // went wrong was the box on screen, which went back to the page's first state after a save.
  const keepChoices = useKeepChoicesOnReset();

  const setBank = (field: BankDetailField, value: string) =>
    setForm((current) => ({
      ...current,
      bankDetailsOverride: { ...current.bankDetailsOverride, [field]: value },
    }));

  const errorField = state.status === "error" ? eventSettingsErrorField(state.error) : null;
  const errorText = (field: EventSettingsErrorField): string | undefined =>
    state.status === "error" && errorField === field
      ? t(`settingsErrors.${state.error}`, limitsFor(field))
      : undefined;
  const formError = state.status === "error" && errorField === null ? state.error : null;
  const saved = state.status === "saved" && savedForm !== null && sameForm(form, savedForm);

  const proofError = errorText("proof_required");
  const entryError = errorText("entry_options");

  return (
    <Surface as="section" aria-labelledby="sale-settings-heading" className="flex flex-col gap-5">
      <div>
        <h2 id="sale-settings-heading" className="font-display text-lg font-semibold text-fg">
          {t("settingsTitle")}
        </h2>
        <p className="mt-1 font-body text-sm text-fg-muted">{t("settingsBody")}</p>
      </div>

      <form ref={keepChoices} action={action} className="flex flex-col gap-5">
        <input type="hidden" name="orgId" value={orgId} />
        <input type="hidden" name="eventId" value={eventId} />

        <Field
          label={t("settingsHoldLabel")}
          hint={t("settingsHoldHelp", limitsFor("hold_minutes"))}
          error={errorText("hold_minutes")}
        >
          {(control) => (
            <Input
              {...control}
              name="holdMinutes"
              value={form.holdMinutes}
              onChange={(event) =>
                setForm((current) => ({ ...current, holdMinutes: event.target.value }))
              }
              inputMode="numeric"
              autoComplete="off"
              className="tabular-nums sm:max-w-40"
            />
          )}
        </Field>

        <div className="flex flex-col gap-1.5">
          <CheckRow
            name="proofRequired"
            checked={form.proofRequired}
            onChange={(proofRequired) => setForm((current) => ({ ...current, proofRequired }))}
            label={t("settingsProofLabel")}
            help={t("settingsProofHelp")}
          />
          {proofError && (
            <p role="alert" className="font-body text-sm font-medium text-danger">
              {proofError}
            </p>
          )}
        </div>

        <Field
          label={t("settingsMaxLabel")}
          hint={t("settingsMaxHelp", limitsFor("max_entries"))}
          error={errorText("max_entries")}
        >
          {(control) => (
            <Input
              {...control}
              name="maxEntriesPerOrder"
              value={form.maxEntriesPerOrder}
              onChange={(event) =>
                setForm((current) => ({ ...current, maxEntriesPerOrder: event.target.value }))
              }
              inputMode="numeric"
              autoComplete="off"
              className="tabular-nums sm:max-w-40"
            />
          )}
        </Field>

        {/* The same order as a Field: the name of the group, its hint, the controls, the error. */}
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 font-body text-sm font-medium text-fg">
            {t("settingsEntryLegend")}
          </legend>
          <p className="font-body text-sm text-fg-muted">{t("settingsEntryHelp")}</p>
          <CheckRow
            name="allowSeparate"
            checked={form.allowSeparate}
            onChange={(allowSeparate) => setForm((current) => ({ ...current, allowSeparate }))}
            label={t("settingsSeparateLabel")}
            help={t("settingsSeparateHelp")}
          />
          <CheckRow
            name="allowGroup"
            checked={form.allowGroup}
            onChange={(allowGroup) => setForm((current) => ({ ...current, allowGroup }))}
            label={t("settingsGroupLabel")}
            help={t("settingsGroupHelp")}
          />
          {entryError && (
            <p role="alert" className="font-body text-sm font-medium text-danger">
              {entryError}
            </p>
          )}
        </fieldset>

        <Field label={t("settingsNamesLabel")} error={errorText("recipient_names")}>
          {(control) => (
            <Select
              {...control}
              name="recipientNames"
              value={form.recipientNames}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  recipientNames: event.target.value as RecipientNamesMode,
                }))
              }
            >
              {RECIPIENT_NAMES_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`settingsNamesOptions.${mode}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <div className="border-t border-line pt-5">
          <h3 className="font-display text-base font-semibold text-fg">{t("settingsOverrideTitle")}</h3>
          <p className="mt-1 font-body text-sm text-fg-muted">{t("settingsOverrideBody")}</p>
        </div>

        <Field label={ts("bankLabel")} error={errorText("bank")}>
          {(control) => (
            <Input
              {...control}
              name="bank"
              value={form.bankDetailsOverride.bank}
              onChange={(event) => setBank("bank", event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>

        <Field label={ts("holderLabel")} error={errorText("holder")}>
          {(control) => (
            <Input
              {...control}
              name="holder"
              value={form.bankDetailsOverride.holder}
              onChange={(event) => setBank("holder", event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>

        <Field label={ts("accountLabel")} hint={ts("accountHelp")} error={errorText("account")}>
          {(control) => (
            <Input
              {...control}
              name="account"
              value={form.bankDetailsOverride.account}
              onChange={(event) => setBank("account", event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
        </Field>

        <Field label={ts("notesLabel")} hint={ts("notesHelp")} error={errorText("notes")}>
          {(control) => (
            <Textarea
              {...control}
              name="notes"
              value={form.bankDetailsOverride.notes}
              onChange={(event) => setBank("notes", event.target.value)}
              rows={4}
            />
          )}
        </Field>

        <Banner tone="info">{ts("bankWarning")}</Banner>

        {formError && (
          <Banner tone="danger" role="alert">
            {t(`settingsErrors.${formError}`, limitsFor(null))}
          </Banner>
        )}
        {saved && (
          <Banner tone="success" role="status">
            {t("settingsSaved")}
          </Banner>
        )}

        <Button type="submit" loading={pending} className="w-full sm:w-auto sm:self-start">
          {t("settingsSave")}
        </Button>
      </form>
    </Surface>
  );
}
