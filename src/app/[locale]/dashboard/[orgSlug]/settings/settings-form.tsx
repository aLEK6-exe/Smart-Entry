"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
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

const IDLE: SettingsState = { status: "idle" };

// The limit a "too long" message names. Only the four bank fields have one; for every other
// error the number is simply not used by the message.
function limitFor(field: OrgSettingsErrorField | null): number {
  return field === "bank" || field === "holder" || field === "account" || field === "notes"
    ? BANK_DETAIL_MAX[field]
    : 0;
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
  const orgHeadingId = useId();
  const bankHeadingId = useId();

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
  const errorText = (field: OrgSettingsErrorField): string | undefined =>
    state.status === "error" && errorField === field
      ? t(`errors.${state.error}`, { max: limitFor(field) })
      : undefined;
  const formError = state.status === "error" && errorField === null ? state.error : null;
  // "Saved" is shown only while the form still matches what was saved: any edit hides it.
  const saved = state.status === "saved" && sameOrgSettings(values, state.settings);

  return (
    <form action={action} className="flex w-full max-w-2xl flex-col gap-6">
      <input type="hidden" name="orgId" value={orgId} />

      <Surface as="section" aria-labelledby={orgHeadingId} className="flex flex-col gap-5">
        <h2 id={orgHeadingId} className="font-display text-lg font-semibold text-fg">
          {t("orgTitle")}
        </h2>

        <Field label={t("nameLabel")} error={errorText("name")} required>
          {(control) => (
            <Input
              {...control}
              name="name"
              value={values.name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>

        {/* Shown, never sent: the short address is fixed once the organization exists. */}
        <Field label={t("slugLabel")} hint={t("slugHelp")}>
          {(control) => <Input {...control} readOnly value={slug} className="font-mono text-fg-muted" />}
        </Field>

        <Field label={t("currencyLabel")} hint={t("currencyHelp")} error={errorText("currency")} required>
          {(control) => (
            <Input
              {...control}
              name="defaultCurrency"
              value={values.defaultCurrency}
              onChange={(event) => setCurrency(event.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              // Capitals are only shown here. The text is upper-cased when it is saved, after its
              // shape is checked (upper-casing first would let a letter like "ß" turn into "SS").
              className="font-mono uppercase sm:max-w-40"
            />
          )}
        </Field>
      </Surface>

      <Surface as="section" aria-labelledby={bankHeadingId} className="flex flex-col gap-5">
        <div>
          <h2 id={bankHeadingId} className="font-display text-lg font-semibold text-fg">
            {t("bankTitle")}
          </h2>
          <p className="mt-1 font-body text-sm text-fg-muted">{t("bankBody")}</p>
        </div>

        <Field label={t("bankLabel")} error={errorText("bank")}>
          {(control) => (
            <Input
              {...control}
              name="bank"
              value={values.bankDetails.bank}
              onChange={(event) => setBank("bank", event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>

        <Field label={t("holderLabel")} error={errorText("holder")}>
          {(control) => (
            <Input
              {...control}
              name="holder"
              value={values.bankDetails.holder}
              onChange={(event) => setBank("holder", event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>

        <Field label={t("accountLabel")} hint={t("accountHelp")} error={errorText("account")}>
          {(control) => (
            <Input
              {...control}
              name="account"
              value={values.bankDetails.account}
              onChange={(event) => setBank("account", event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
        </Field>

        <Field label={t("notesLabel")} hint={t("notesHelp")} error={errorText("notes")}>
          {(control) => (
            <Textarea
              {...control}
              name="notes"
              value={values.bankDetails.notes}
              onChange={(event) => setBank("notes", event.target.value)}
              rows={4}
            />
          )}
        </Field>

        <Banner tone="info">{t("bankWarning")}</Banner>
      </Surface>

      {formError && (
        <Banner tone="danger" role="alert">
          {t(`errors.${formError}`)}
        </Banner>
      )}
      {saved && (
        <Banner tone="success" role="status">
          {t("saved")}
        </Banner>
      )}

      <Button type="submit" loading={pending} className="w-full sm:w-auto sm:self-start">
        {t("save")}
      </Button>
    </form>
  );
}
