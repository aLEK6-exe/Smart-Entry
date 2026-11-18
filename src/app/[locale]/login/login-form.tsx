"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { requestCode, verifyCode } from "./actions";
import type { SendState, VerifyState } from "./types";

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";
const button =
  "w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60";

const IDLE_SEND: SendState = { status: "idle" };
const IDLE_VERIFY: VerifyState = { status: "idle" };

function LoginFlow({ next, onReset }: { next: string; onReset: () => void }) {
  const t = useTranslations("Auth");
  const [sendState, sendAction, sending] = useActionState(requestCode, IDLE_SEND);
  const [verifyState, verifyAction, verifying] = useActionState(verifyCode, IDLE_VERIFY);

  if (sendState.status === "sent") {
    return (
      <form action={verifyAction} className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("codeTitle")}</h1>
          <p className="mt-2 opacity-80">{t("codeBody", { email: sendState.email })}</p>
        </div>
        <input type="hidden" name="email" value={sendState.email} />
        <input type="hidden" name="next" value={next} />
        <label className="flex flex-col gap-2 text-sm">
          <span className="opacity-70">{t("codeLabel")}</span>
          <input
            name="token"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={12}
            required
            autoFocus
            className={`${input} text-center text-2xl tracking-[0.4em]`}
          />
        </label>
        {verifyState.status === "error" && (
          <p role="alert" className="text-sm text-amber-300">
            {t(`errors.${verifyState.error}`)}
          </p>
        )}
        <button type="submit" disabled={verifying} className={button}>
          {verifying ? t("verifying") : t("verify")}
        </button>
        <button type="button" onClick={onReset} className="text-sm underline opacity-70">
          {t("useAnotherEmail")}
        </button>
      </form>
    );
  }

  return (
    <form action={sendAction} className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="mt-2 opacity-80">{t("subtitle")}</p>
      </div>
      <label className="flex flex-col gap-2 text-sm">
        <span className="opacity-70">{t("emailLabel")}</span>
        <input
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          defaultValue={sendState.status === "error" ? sendState.email : ""}
          required
          autoFocus
          className={input}
        />
      </label>
      {sendState.status === "error" && (
        <p role="alert" className="text-sm text-amber-300">
          {t(`errors.${sendState.error}`)}
        </p>
      )}
      <button type="submit" disabled={sending} className={button}>
        {sending ? t("sending") : t("send")}
      </button>
    </form>
  );
}

export function LoginForm({ next }: { next: string }) {
  // Changing the key throws away both forms' state: "use another email" starts clean.
  const [attempt, setAttempt] = useState(0);
  return <LoginFlow key={attempt} next={next} onReset={() => setAttempt((n) => n + 1)} />;
}
