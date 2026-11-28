"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button, buttonClasses } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { slugify } from "@/lib/slug";
import { createOrganization, type NewOrgState } from "./actions";
import { OwnerLinkBox } from "./owner-link";

const IDLE: NewOrgState = { status: "idle" };

// A new organization (AUTH-02): only a platform admin creates one, and names its owner by email.
// It lives on the list page and not on a page of its own: any address under /admin would be
// taken from an organization that chose it as its short address ("new" is a valid one).

// The fields are controlled, like every form of this project: React empties a form after its
// action answers, and a refused name or address must not wipe what was typed.
function Fields({ action, pending, state }: { action: (data: FormData) => void; pending: boolean; state: NewOrgState }) {
  const t = useTranslations("Moderation.newOrg");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState("");

  return (
    <form action={action} className="flex flex-col gap-5">
      <Field label={t("name")} required>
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
      <Field label={t("slug")} hint={t("slugHelp")} required>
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
      <Field label={t("ownerEmail")} hint={t("ownerEmailHelp")} required>
        {(control) => (
          <Input
            {...control}
            name="ownerEmail"
            type="email"
            inputMode="email"
            value={ownerEmail}
            onChange={(event) => setOwnerEmail(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            maxLength={254}
          />
        )}
      </Field>
      {state.status === "error" && (
        <Banner tone="danger" role="alert">
          {t(`errors.${state.error}`)}
        </Banner>
      )}
      <Button type="submit" loading={pending} className="w-full sm:w-auto sm:self-start">
        {t("create")}
      </Button>
    </form>
  );
}

export function NewOrganizationForm() {
  const t = useTranslations("Moderation.newOrg");
  const [state, action, pending] = useActionState(createOrganization, IDLE);

  return (
    <div className="flex flex-col gap-5">
      {state.status === "created" && (
        <OwnerLinkBox owner={state.owner} title={t("createdTitle", { name: state.name })}>
          <Link href={`/admin/${state.slug}`} className={buttonClasses("secondary")}>
            {t("open")}
          </Link>
        </OwnerLinkBox>
      )}
      {/* A new key after a success gives empty boxes for the next organization. */}
      <Fields key={state.status === "created" ? state.owner.link : "form"} action={action} pending={pending} state={state} />
    </div>
  );
}
