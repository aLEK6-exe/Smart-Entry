// Badge (UX-02): a small non-interactive label (a chip, small radius). Server component, text
// comes in as children. Tones use only the tokens: none uses the scanner colors (those mean
// "admitted / denied / warning" at the door and nowhere else).
//   neutral: quiet. accent: the solid accent fill (follows an overridden --accent). soft: the
//   tinted accent. success, warning, danger, info: status text on its own tinted fill.
//   cyan: the retired look only (no page uses it since the buyer pages moved to Daylight); it
//   is deleted with the rest of that look once the agenda, the last page wearing it, is migrated.
//
// outlined: a line in the badge's own color. For a badge that sits on a fill of its own tint
// (a highlighted table row, an alert card), where the fill alone would not set it apart.

import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type BadgeTone = "neutral" | "accent" | "soft" | "success" | "warning" | "danger" | "info" | "cyan";

// The fill and text, the border at rest, and the border when outlined. Kept apart so exactly one
// border color is ever on the element (two would be decided by the order of the stylesheet).
const TONES: Record<BadgeTone, { fill: string; border: string; outline: string }> = {
  neutral: { fill: "bg-surface-2 text-fg", border: "border-line", outline: "border-line-strong" },
  accent: { fill: "bg-accent text-white", border: "border-transparent", outline: "border-accent" },
  soft: { fill: "bg-accent-soft text-accent-text", border: "border-transparent", outline: "border-accent-text" },
  // Solid tinted fills, so the text contrast never depends on what is behind the badge.
  success: { fill: "bg-success-soft text-success", border: "border-transparent", outline: "border-success" },
  warning: { fill: "bg-warning-soft text-warning", border: "border-transparent", outline: "border-warning" },
  danger: { fill: "bg-danger-soft text-danger", border: "border-transparent", outline: "border-danger" },
  info: { fill: "bg-info-soft text-info", border: "border-transparent", outline: "border-info" },
  cyan: { fill: "bg-surface-1 text-neon-cyan", border: "border-neon-cyan", outline: "border-neon-cyan" },
};

export type BadgeProps = Omit<ComponentPropsWithRef<"span">, "children"> & {
  tone?: BadgeTone;
  outlined?: boolean;
  children: React.ReactNode;
};

export function Badge({ tone = "neutral", outlined = false, className, children, ...rest }: BadgeProps) {
  const { fill, border, outline } = TONES[tone];
  return (
    <span
      {...rest}
      className={cx(
        "inline-flex items-center gap-1 rounded-ui-sm border px-2.5 py-0.5 font-body text-xs font-semibold whitespace-nowrap",
        outlined ? outline : border,
        fill,
        className,
      )}
    >
      {children}
    </span>
  );
}
