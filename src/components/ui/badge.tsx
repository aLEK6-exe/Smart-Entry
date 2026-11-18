// Badge (UX-02), step 1.13 Part 2: a small non-interactive label (a chip, small radius).
// Server component, text comes in as children. Tones use only the tokens: none uses the scanner
// colors (those mean "admitted / denied / warning" at the door and nowhere else).
//   neutral: quiet (a 10 % tint of the text color). accent: the accent fill (follows an
//   overridden --accent). cyan: the secondary accent, used sparingly. danger: errors, problems.

import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type BadgeTone = "neutral" | "accent" | "cyan" | "danger";

const TONES: Record<BadgeTone, string> = {
  neutral: "border-line-strong bg-fg/10 text-fg",
  accent: "border-transparent bg-accent text-white",
  // A solid surface-1 fill, not a see-through tint: a tint measured 4.39 : 1 for the danger text
  // over the centre of the atmosphere (below AA). On a solid fill the text contrast does not
  // depend on what is behind the badge (cyan 13.3 and danger 7.1 on surface-1).
  cyan: "border-neon-cyan bg-surface-1 text-neon-cyan",
  danger: "border-danger bg-surface-1 text-danger",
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
