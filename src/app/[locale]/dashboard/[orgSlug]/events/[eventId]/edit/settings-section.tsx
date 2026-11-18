"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type ReactNode } from "react";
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

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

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

function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-2 text-sm">
      <span className="opacity-70">{label}</span>
      {children}
      {help && <span className="text-xs opacity-60">{help}</span>}
      {error && (
        <span role="alert" className="text-sm text-amber-300">
          {error}
        </span>
      )}
    </label>
  );
}

// A controlled checkbox. It has no name on purpose: an unchecked checkbox sends nothing, and a
// missing value is refused, so the value travels in a hidden input as "true" or "false".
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
    <label className="flex items-start gap-3 text-sm">
      <input type="hidden" name={name} value={String(checked)} />
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-5 w-5 shrink-0 accent-violet-600"
      />
      <span className="flex flex-col gap-1">
        <span>{label}</span>
        <span className="text-xs opacity-60">{help}</span>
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

  const setBank = (field: BankDetailField, value: string) =>
    setForm((current) => ({
      ...current,
      bankDetailsOverride: { ...current.bankDetailsOverride, [field]: value },
    }));

  const errorField = state.status === "error" ? eventSettingsErrorField(state.error) : null;
  const errorText = (field: EventSettingsErrorField): string | null =>
    state.status === "error" && errorField === field
      ? t(`settingsErrors.${state.error}`, limitsFor(field))
      : null;
  const formError = state.status === "error" && errorField === null ? state.error : null;
  const saved = state.status === "saved" && savedForm !== null && sameForm(form, savedForm);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />

      <div>
        <h2 className="text-xl font-bold">{t("settingsTitle")}</h2>
        <p className="mt-1 text-sm opacity-70">{t("settingsBody")}</p>
      </div>

      <Field
        label={t("settingsHoldLabel")}
        help={t("settingsHoldHelp", limitsFor("hold_minutes"))}
        error={errorText("hold_minutes")}
      >
        <input
          name="holdMinutes"
          value={form.holdMinutes}
          onChange={(event) => setForm((current) => ({ ...current, holdMinutes: event.target.value }))}
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={errorField === "hold_minutes" ? true : undefined}
          className={input}
        />
      </Field>

      <div className="flex flex-col gap-2">
        <CheckRow
          name="proofRequired"
          checked={form.proofRequired}
          onChange={(proofRequired) => setForm((current) => ({ ...current, proofRequired }))}
          label={t("settingsProofLabel")}
          help={t("settingsProofHelp")}
        />
        {errorText("proof_required") && (
          <p role="alert" className="text-sm text-amber-300">
            {errorText("proof_required")}
          </p>
        )}
      </div>

      <Field
        label={t("settingsMaxLabel")}
        help={t("settingsMaxHelp", limitsFor("max_entries"))}
        error={errorText("max_entries")}
      >
        <input
          name="maxEntriesPerOrder"
          value={form.maxEntriesPerOrder}
          onChange={(event) =>
            setForm((current) => ({ ...current, maxEntriesPerOrder: event.target.value }))
          }
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={errorField === "max_entries" ? true : undefined}
          className={input}
        />
      </Field>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm opacity-70">{t("settingsEntryLegend")}</legend>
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
        <p className="text-xs opacity-60">{t("settingsEntryHelp")}</p>
        {errorText("entry_options") && (
          <p role="alert" className="text-sm text-amber-300">
            {errorText("entry_options")}
          </p>
        )}
      </fieldset>

      <Field label={t("settingsNamesLabel")} error={errorText("recipient_names")}>
        <select
          name="recipientNames"
          value={form.recipientNames}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              recipientNames: event.target.value as RecipientNamesMode,
            }))
          }
          aria-invalid={errorField === "recipient_names" ? true : undefined}
          className={input}
        >
          {RECIPIENT_NAMES_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`settingsNamesOptions.${mode}`)}
            </option>
          ))}
        </select>
      </Field>

      <div className="mt-2">
        <h3 className="text-lg font-bold">{t("settingsOverrideTitle")}</h3>
        <p className="mt-1 text-sm opacity-70">{t("settingsOverrideBody")}</p>
      </div>

      <Field label={ts("bankLabel")} error={errorText("bank")}>
        <input
          name="bank"
          value={form.bankDetailsOverride.bank}
          onChange={(event) => setBank("bank", event.target.value)}
          autoComplete="off"
          aria-invalid={errorField === "bank" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={ts("holderLabel")} error={errorText("holder")}>
        <input
          name="holder"
          value={form.bankDetailsOverride.holder}
          onChange={(event) => setBank("holder", event.target.value)}
          autoComplete="off"
          aria-invalid={errorField === "holder" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={ts("accountLabel")} help={ts("accountHelp")} error={errorText("account")}>
        <input
          name="account"
          value={form.bankDetailsOverride.account}
          onChange={(event) => setBank("account", event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={errorField === "account" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={ts("notesLabel")} help={ts("notesHelp")} error={errorText("notes")}>
        <textarea
          name="notes"
          value={form.bankDetailsOverride.notes}
          onChange={(event) => setBank("notes", event.target.value)}
          rows={4}
          aria-invalid={errorField === "notes" ? true : undefined}
          className={`${input} resize-y`}
        />
      </Field>

      <p className="text-xs opacity-60">{ts("bankWarning")}</p>

      {formError && (
        <p role="alert" className="text-sm text-amber-300">
          {t(`settingsErrors.${formError}`, limitsFor(null))}
        </p>
      )}
      {saved && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm"
        >
          {t("settingsSaved")}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60"
      >
        {pending ? t("saving") : t("settingsSave")}
      </button>
    </form>
  );
}
