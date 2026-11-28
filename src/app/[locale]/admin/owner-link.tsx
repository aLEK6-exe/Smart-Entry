"use client";

// The owner link, shown once (AUTH-02): the box that follows a new organization or a new owner
// invitation. The link exists only in the action's answer (the database keeps a hash of the
// token), so this is the one moment it can be copied. Copying can fail (no clipboard outside a
// secure context, a permission refused), so the link is also select-all text.

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { OWNER_INVITE_EXPIRY_DAYS } from "@/lib/platform-organizations";
import type { OwnerLink } from "./actions";

export function OwnerLinkBox({ owner, title, children }: { owner: OwnerLink; title?: string; children?: React.ReactNode }) {
  const t = useTranslations("Moderation.owner");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(owner.link);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      fieldRef.current?.select();
      setCopied(false);
      setCopyFailed(true);
    }
  }

  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-3 rounded-ui-md border border-success bg-success-soft p-4 text-fg"
    >
      <div>
        <h3 className="font-display text-base font-semibold">{title ?? t("linkTitle")}</h3>
        <p className="mt-1 font-body text-sm break-words">{t("linkFor", { email: owner.email })}</p>
      </div>
      <Input
        ref={fieldRef}
        readOnly
        value={owner.link}
        onFocus={(event) => event.currentTarget.select()}
        aria-label={t("linkLabel")}
        className="font-mono text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={copy}>
          {copied ? t("copied") : t("copyLink")}
        </Button>
        {children}
      </div>
      {copyFailed && (
        <p role="alert" className="font-body text-sm font-medium text-danger">
          {t("copyFailed")}
        </p>
      )}
      <p className="font-body text-sm text-fg-muted">{t("linkOnce", { days: OWNER_INVITE_EXPIRY_DAYS })}</p>
    </section>
  );
}
