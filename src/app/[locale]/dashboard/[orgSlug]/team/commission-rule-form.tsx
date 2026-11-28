"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { formatPriceMinor, priceInputText } from "@/lib/ticket-types";
import { saveCommissionRule } from "./actions";
import type { CommissionRule } from "./commission-rule";

type Props = {
  orgId: string;
  memberId: string;
  email: string;
  defaultCurrency: string;
  rule: CommissionRule | null;
};

export function CommissionRuleForm({ orgId, memberId, email, defaultCurrency, rule }: Props) {
  const t = useTranslations("Team.commission");
  const format = useFormatter();
  const locale = useLocale();
  const [state, action, pending] = useActionState(saveCommissionRule, { status: "idle" });
  // The kind select would not survive React's form reset by itself, and the fields under it
  // follow the kind in the state.
  const keepChoices = useKeepChoicesOnReset();
  const [kind, setKind] = useState<CommissionRule["kind"] | "none">(rule?.kind ?? "none");
  const [currency, setCurrency] = useState(rule?.kind === "fixed" ? rule.currency : defaultCurrency);
  const [amounts, setAmounts] = useState({
    fixed: rule?.kind === "fixed" ? priceInputText(rule.value, rule.currency) : "",
    percentage: rule?.kind === "percentage" ? String(rule.value / 100) : "",
  });

  let current = t("none");
  if (rule?.kind === "fixed") {
    const amount = formatPriceMinor(rule.value, rule.currency, locale === "es" ? DEFAULT_FORMAT_LOCALE : locale)
      ?? `${priceInputText(rule.value, rule.currency)} ${rule.currency}`;
    current = t("fixedSummary", { amount });
  } else if (rule?.kind === "percentage") {
    current = format.number(rule.value / 10_000, { style: "percent", maximumFractionDigits: 2 });
  }

  return (
    <details className="rounded-ui-sm border border-line bg-surface-2 px-3">
      <summary className="min-h-11 cursor-pointer content-center rounded-ui-sm font-body text-sm font-medium break-words text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text">
        {t("current", { rule: current })}
      </summary>
      <form ref={keepChoices} action={action} className="mt-1 flex flex-col gap-3 pb-3">
        <input name="orgId" value={orgId} type="hidden" />
        <input name="memberId" value={memberId} type="hidden" />
        <Field label={t("kindLabel")}>
          {(control) => (
            <Select
              {...control}
              name="kind"
              aria-label={t("kindFor", { email })}
              value={kind}
              onChange={(event) => setKind(event.target.value as typeof kind)}
            >
              <option value="none">{t("none")}</option>
              <option value="fixed">{t("fixed")}</option>
              <option value="percentage">{t("percentage")}</option>
            </Select>
          )}
        </Field>
        {kind === "fixed" && (
          <Field label={t("currencyLabel")} hint={t("currencyHint")} required>
            {(control) => (
              <Input
                {...control}
                name="currency"
                value={currency}
                maxLength={3}
                pattern="[A-Za-z]{3}"
                autoCapitalize="characters"
                spellCheck={false}
                onChange={(event) => setCurrency(event.target.value)}
              />
            )}
          </Field>
        )}
        {kind !== "none" && (
          <Field label={t(kind === "fixed" ? "amountLabel" : "percentageLabel")} required>
            {(control) => (
              <Input
                {...control}
                name="amount"
                inputMode="decimal"
                value={amounts[kind]}
                onChange={(event) => setAmounts({ ...amounts, [kind]: event.target.value })}
              />
            )}
          </Field>
        )}
        <p className="font-body text-sm text-fg-muted">{t("approvalHint")}</p>
        <Button type="submit" variant="secondary" loading={pending} className="self-start">
          {t("save")}
        </Button>
        {state.status === "error" && (
          <p role="alert" className="font-body text-sm font-medium text-danger">
            {t(`errors.${state.error}`)}
          </p>
        )}
        {state.status === "saved" && (
          <p role="status" className="font-body text-sm font-medium text-success">
            {t("saved")}
          </p>
        )}
      </form>
    </details>
  );
}
