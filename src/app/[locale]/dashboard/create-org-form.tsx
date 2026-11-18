"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { slugify } from "@/lib/slug";
import { createOrganization } from "./actions";
import type { CreateOrgState } from "./types";

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

const IDLE: CreateOrgState = { status: "idle" };

export function CreateOrgForm() {
  const t = useTranslations("Dashboard");
  const [state, action, pending] = useActionState(createOrganization, IDLE);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);

  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-2 text-sm">
        <span className="opacity-70">{t("orgName")}</span>
        <input
          name="name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (!slugEdited) setSlug(slugify(event.target.value));
          }}
          maxLength={100}
          required
          className={input}
        />
      </label>
      <label className="flex flex-col gap-2 text-sm">
        <span className="opacity-70">{t("orgSlug")}</span>
        <input
          name="slug"
          value={slug}
          onChange={(event) => {
            setSlug(event.target.value.toLowerCase());
            setSlugEdited(true);
          }}
          maxLength={60}
          required
          autoCapitalize="none"
          autoCorrect="off"
          className={`${input} font-mono`}
        />
        <span className="text-xs opacity-60">{t("orgSlugHelp")}</span>
      </label>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-amber-300">
          {t(`errors.${state.error}`)}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60"
      >
        {pending ? t("creating") : t("createOrg")}
      </button>
    </form>
  );
}
