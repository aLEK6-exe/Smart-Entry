"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { slugify } from "@/lib/slug";
import { createOrganization } from "./actions";
import type { CreateOrgState } from "./types";

const IDLE: CreateOrgState = { status: "idle" };

export function CreateOrgForm() {
  const t = useTranslations("Dashboard");
  const [state, action, pending] = useActionState(createOrganization, IDLE);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);

  return (
    <form action={action} className="flex flex-col gap-5">
      <Field label={t("orgName")} required>
        {(control) => (
          <Input
            {...control}
            name="name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (!slugEdited) setSlug(slugify(event.target.value));
            }}
            maxLength={100}
          />
        )}
      </Field>
      <Field label={t("orgSlug")} hint={t("orgSlugHelp")} required>
        {(control) => (
          <Input
            {...control}
            name="slug"
            value={slug}
            onChange={(event) => {
              setSlug(event.target.value.toLowerCase());
              setSlugEdited(true);
            }}
            maxLength={60}
            autoCapitalize="none"
            autoCorrect="off"
            className="font-mono"
          />
        )}
      </Field>
      {state.status === "error" && (
        <Banner tone="danger" role="alert">
          {t(`errors.${state.error}`)}
        </Banner>
      )}
      <Button type="submit" loading={pending} className="w-full sm:w-auto sm:self-start">
        {t("createOrg")}
      </Button>
    </form>
  );
}
