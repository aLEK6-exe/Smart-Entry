// Badge (UX-02): a small non-interactive label (a chip, small radius). Server component, text
// comes in as children. Tones use only the tokens: none uses the scanner colors (those mean
// "admitted / denied / warning" at the door and nowhere else).
//   neutral: quiet. accent: the solid accent fill (follows an overridden --accent). soft: the
//   tinted accent. success, warning, danger, info: status text on its own tinted fill.
//   cyan: unmigrated pages only; it is removed with the buyer pages.

import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type BadgeTone = "neutral" | "accent" | "soft" | "success" | "warning" | "danger" | "info" | "cyan";

const TONES: Record<BadgeTone, string> = {
  neutral: "border-line bg-surface-2 text-fg",
  accent: "border-transparent bg-accent text-white",
  soft: "border-transparent bg-accent-soft text-accent-text",
  // Solid tinted fills, so the text contrast never depends on what is behind the badge.
  success: "border-transparent bg-success-soft text-success",
  warning: "border-transparent bg-warning-soft text-warning",
  danger: "border-transparent bg-danger-soft text-danger",
  info: "border-transparent bg-info-soft text-info",
  cyan: "border-neon-cyan bg-surface-1 text-neon-cyan",
};

export type BadgeProps = Omit<ComponentPropsWithRef<"span">, "children"> & {
  tone?: BadgeTone;
  children: React.ReactNode;
};

export function Badge({ tone = "neutral", className, children, ...rest }: BadgeProps) {
  return (
    <span
      {...rest}
      className={cx(
        "inline-flex items-center gap-1 rounded-ui-sm border px-2.5 py-0.5 font-body text-xs font-semibold whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
