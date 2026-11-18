"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type ReactNode } from "react";
import {
  BANK_DETAIL_MAX,
  orgSettingsErrorField,
  sameOrgSettings,
  type BankDetailField,
  type OrgSettings,
  type OrgSettingsErrorField,
} from "@/lib/org-settings";
import { updateOrganizationSettings } from "./actions";
import type { SettingsState } from "./types";

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

const IDLE: SettingsState = { status: "idle" };

// The limit a "too long" message names. Only the four bank fields have one; for every other
// error the number is simply not used by the message.
function limitFor(field: OrgSettingsErrorField | null): number {
  return field === "bank" || field === "holder" || field === "account" || field === "notes"
    ? BANK_DETAIL_MAX[field]
    : 0;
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

/**
 * Name, default currency and bank details of one organization, saved together with one button
 * (update_organization takes all three every time).
 *
 * The inputs are controlled on purpose: React 19 empties a form after its action finishes, and a
 * failed save must never wipe what someone just typed (least of all a bank account number).
 *
 * There is no maxLength on any input. A browser cuts pasted text to fit without saying so, and the
 * rule here is that a value that is too long is refused with a message and never cut short. Browsers
 * also count a character like an emoji as two, the database counts it as one.
 */
export function SettingsForm({
  orgId,
  slug,
  initial,
}: {
  orgId: string;
  slug: string;
  initial: OrgSettings;
}) {
  const t = useTranslations("Settings");
  const [values, setValues] = useState<OrgSettings>(initial);

  // After a save the fields show the cleaned values that were stored (extra spaces gone, currency
  // in capitals), so what is on screen is what the database holds.
  const [state, action, pending] = useActionState(
    async (previous: SettingsState, formData: FormData): Promise<SettingsState> => {
      const result = await updateOrganizationSettings(previous, formData);
      if (result.status === "saved") setValues(result.settings);
      return result;
    },
    IDLE,
  );

  const setName = (name: string) => setValues((current) => ({ ...current, name }));
  const setCurrency = (defaultCurrency: string) =>
    setValues((current) => ({ ...current, defaultCurrency }));
  const setBank = (field: BankDetailField, value: string) =>
    setValues((current) => ({ ...current, bankDetails: { ...current.bankDetails, [field]: value } }));

  const errorField = state.status === "error" ? orgSettingsErrorField(state.error) : null;
  const errorText = (field: OrgSettingsErrorField): string | null =>
    state.status === "error" && errorField === field
      ? t(`errors.${state.error}`, { max: limitFor(field) })
      : null;
  const formError = state.status === "error" && errorField === null ? state.error : null;
  // "Saved" is shown only while the form still matches what was saved: any edit hides it.
  const saved = state.status === "saved" && sameOrgSettings(values, state.settings);

  return (
    <form action={action} className="flex flex-col gap-8">
      <input type="hidden" name="orgId" value={orgId} />

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-bold">{t("orgTitle")}</h2>

        <Field label={t("nameLabel")} error={errorText("name")}>
          <input
            name="name"
            value={values.name}
            onChange={(event) => setName(event.target.value)}
            required
            autoComplete="off"
            aria-invalid={errorField === "name" ? true : undefined}
            className={input}
          />
        </Field>

        {/* Shown, never sent: the short address is fixed once the organization exists. */}
        <Field label={t("slugLabel")} help={t("slugHelp")}>
          <input readOnly value={slug} className={`${input} font-mono opacity-70`} />
        </Field>

        <Field label={t("currencyLabel")} help={t("currencyHelp")} error={errorText("currency")}>
          <input
            name="defaultCurrency"
            value={values.defaultCurrency}
            onChange={(event) => setCurrency(event.target.value)}
            required
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={errorField === "currency" ? true : undefined}
            // Capitals are only shown here. The text is upper-cased when it is saved, after its
            // shape is checked (upper-casing first would let a letter like "ß" turn into "SS").
            className={`${input} font-mono uppercase`}
          />
        </Field>
      </section>

      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-xl font-bold">{t("bankTitle")}</h2>
          <p className="mt-1 text-sm opacity-70">{t("bankBody")}</p>
        </div>

        <Field label={t("bankLabel")} error={errorText("bank")}>
          <input
            name="bank"
            value={values.bankDetails.bank}
            onChange={(event) => setBank("bank", event.target.value)}
            autoComplete="off"
            aria-invalid={errorField === "bank" ? true : undefined}
            className={input}
          />
        </Field>

        <Field label={t("holderLabel")} error={errorText("holder")}>
          <input
            name="holder"
            value={values.bankDetails.holder}
            onChange={(event) => setBank("holder", event.target.value)}
            autoComplete="off"
            aria-invalid={errorField === "holder" ? true : undefined}
            className={input}
          />
        </Field>

        <Field label={t("accountLabel")} help={t("accountHelp")} error={errorText("account")}>
          <input
            name="account"
            value={values.bankDetails.account}
            onChange={(event) => setBank("account", event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={errorField === "account" ? true : undefined}
            className={input}
          />
        </Field>

        <Field label={t("notesLabel")} help={t("notesHelp")} error={errorText("notes")}>
          <textarea
            name="notes"
            value={values.bankDetails.notes}
            onChange={(event) => setBank("notes", event.target.value)}
            rows={4}
            aria-invalid={errorField === "notes" ? true : undefined}
            className={`${input} resize-y`}
          />
        </Field>

        <p className="text-xs opacity-60">{t("bankWarning")}</p>
      </section>

      {formError && (
        <p role="alert" className="text-sm text-amber-300">
          {t(`errors.${formError}`)}
        </p>
      )}
      {saved && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm"
        >
          {t("saved")}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60"
      >
        {pending ? t("saving") : t("save")}
      </button>
    </form>
  );
}
