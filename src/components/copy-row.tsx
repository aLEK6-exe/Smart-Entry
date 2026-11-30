"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";

// How long the "copied" or "could not copy" line stays before it goes away by itself.
const COPY_MESSAGE_MS = 2500;

/**
 * One value with its copy button, as the checkout confirmation (2.2) and the order-status page
 * (2.4) both show it: the reference, the amount, the bank details. It moved from checkout-form.tsx
 * to src/components when the order page became its second reader — the same move event-when.ts
 * made in 1.15. The value is select-all text: the fallback that always works when the clipboard is
 * not there (no clipboard outside a secure context, a permission refused), in one press-and-hold.
 *
 * The "copied" line is a role="status" and the failure a role="alert", and both go away by
 * themselves, so a screen reader hears the outcome once. The copy-button words come from the
 * Checkout namespace everywhere on purpose: "Copiar" is the same word on every page, and a second
 * key for the same word is how the two languages drift apart.
 */
export function CopyRow({
  label,
  value,
  big = false,
  preLine = false,
  copyable = true,
  showValue = true,
}: {
  label: string;
  value: string;
  big?: boolean;
  /** Notes may have line breaks the organizer wrote; they are kept, not collapsed. */
  preLine?: boolean;
  /** Notes are read, not copied: the row shows the text and no button. */
  copyable?: boolean;
  /** The order link is a copy button only. The address stays off the page. */
  showValue?: boolean;
}) {
  const t = useTranslations("Checkout");
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | null>(null);

  // A pending timer never outlives the row.
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    let next: "copied" | "failed";
    try {
      await navigator.clipboard.writeText(value);
      next = "copied";
    } catch {
      // No clipboard (not a secure context), or the permission was refused.
      next = "failed";
    }
    setState(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), COPY_MESSAGE_MS);
  };

  const valueClass = cx(
    "min-w-0 font-display break-words",
    preLine && "whitespace-pre-line",
    big ? "text-2xl font-bold tabular-nums" : "text-lg font-semibold",
    !preLine && "tabular-nums",
  );

  if (!copyable) {
    return (
      <div className="flex flex-col gap-1.5">
        <p className="font-body text-sm text-fg-muted">{label}</p>
        <p className={valueClass}>{value}</p>
      </div>
    );
  }

  if (!showValue) {
    return (
      <div className="flex flex-col gap-1.5">
        <Button variant="secondary" onClick={copy} aria-label={t("copyAria", { field: label })} className="w-full">
          {state === "copied" ? t("copied") : label}
        </Button>
        {state === "failed" && (
          <p role="alert" className="font-body text-sm text-danger">
            {t("copyFailedRetry")}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <p className="font-body text-sm text-fg-muted">{label}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={valueClass}>{value}</p>
        <Button
          variant="secondary"
          onClick={copy}
          aria-label={t("copyAria", { field: label })}
          className="shrink-0 self-start"
        >
          {t("copy")}
        </Button>
      </div>
      {state === "copied" && (
        <p role="status" className="font-body text-sm text-fg-muted">
          {t("copied")}
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="font-body text-sm text-danger">
          {t("copyFailed")}
        </p>
      )}
    </div>
  );
}
