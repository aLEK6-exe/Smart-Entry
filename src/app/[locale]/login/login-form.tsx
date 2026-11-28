"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { requestCode, verifyCode } from "./actions";
import type { SendState, VerifyState } from "./types";

const IDLE_SEND: SendState = { status: "idle" };
const IDLE_VERIFY: VerifyState = { status: "idle" };

function LoginFlow({ next, onReset }: { next: string; onReset: () => void }) {
  const t = useTranslations("Auth");
  const [sendState, sendAction, sending] = useActionState(requestCode, IDLE_SEND);
  const [verifyState, verifyAction, verifying] = useActionState(verifyCode, IDLE_VERIFY);

  if (sendState.status === "sent") {
    return (
      <form action={verifyAction} className="flex flex-col gap-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-balance text-fg">{t("codeTitle")}</h1>
          <p className="mt-2 font-body text-sm text-fg-muted">{t("codeBody", { email: sendState.email })}</p>
        </div>
        <input type="hidden" name="email" value={sendState.email} />
        <input type="hidden" name="next" value={next} />
        <Field label={t("codeLabel")} required>
          {(control) => (
            <Input
              {...control}
              name="token"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={12}
              autoFocus
              className="text-center text-2xl tracking-[0.4em] tabular-nums"
            />
          )}
        </Field>
        {verifyState.status === "error" && (
          <Banner tone="danger" role="alert">
            {t(`errors.${verifyState.error}`)}
          </Banner>
        )}
        <Button type="submit" loading={verifying} className="w-full">
          {t("verify")}
        </Button>
        <Button variant="ghost" onClick={onReset} className="w-full">
          {t("useAnotherEmail")}
        </Button>
      </form>
    );
  }

  return (
    <form action={sendAction} className="flex flex-col gap-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-balance text-fg">{t("title")}</h1>
        <p className="mt-2 font-body text-sm text-fg-muted">{t("subtitle")}</p>
      </div>
      <Field label={t("emailLabel")} required>
        {(control) => (
          <Input
            {...control}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            defaultValue={sendState.status === "error" ? sendState.email : ""}
            autoFocus
          />
        )}
      </Field>
      {sendState.status === "error" && (
        <Banner tone="danger" role="alert">
          {t(`errors.${sendState.error}`)}
        </Banner>
      )}
      <Button type="submit" loading={sending} className="w-full">
        {t("send")}
      </Button>
    </form>
  );
}

export function LoginForm({ next }: { next: string }) {
  // Changing the key throws away both forms' state: "use another email" starts clean.
  const [attempt, setAttempt] = useState(0);
  return <LoginFlow key={attempt} next={next} onReset={() => setAttempt((n) => n + 1)} />;
}
