"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { requestOrderLinks } from "./actions";
import type { ResendState } from "./types";

const IDLE: ResendState = { status: "idle" };

// The public form of DLV-03's buyer half: one field, one press, one sentence back. The sentence is
// the SAME for every outcome (actions.ts's enumeration guard), so the form has nothing to vary on
// success — only the buyer's own typo gets its own word. The e-mail field is type="text" with
// autocapitalize/autocorrect off rather than type="email": the browser's built-in validation would
// give its own answer before the server's, and this product's word for a bad address is the
// server's (the checkout's own field made the same decision).
export function ResendForm() {
  const t = useTranslations("Resend");
  const [state, action, pending] = useActionState(requestOrderLinks, IDLE);

  if (state.status === "sent") {
    return (
      <p role="status" className="font-body text-sm text-fg">
        {t("done")}
      </p>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label={t("emailLabel")} error={state.status === "error" ? t("emailInvalid") : undefined}>
        {(control) => (
          <Input
            name="email"
            type="text"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            disabled={pending}
            className="min-h-11"
            {...control}
          />
        )}
      </Field>
      <Button type="submit" loading={pending} className="self-start">
        {pending ? t("sending") : t("submitButton")}
      </Button>
    </form>
  );
}
