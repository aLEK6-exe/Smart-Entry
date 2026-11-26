// Button (UX-02, UX-03, NFR-11), step 1.13 Part 2. Server component: no state, no handlers of
// its own. Only the tokens of globals.css; text comes in as children, so it holds no message.
//
// - Press feedback is CSS only and on transform (active:scale), 150 ms through --motion-press.
//   Colors change on hover without a transition (only transform and opacity may move).
// - The focus ring is an outline in the accent text color, never ring-*.
// - min-h-11 and min-w-11 are 44 px (NFR-11, UX-09).
// - loading: native disabled (no double submit) and aria-busy. The label stays in the DOM and
//   in the layout (opacity 0) and a spinner sits on top of it, so the button never changes size.

import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BASE =
  "relative inline-flex min-h-11 min-w-11 select-none items-center justify-center gap-2 rounded-ui-md px-5 py-2.5 font-body text-base font-semibold transition-transform duration-(--motion-press) ease-ui active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text disabled:cursor-not-allowed disabled:opacity-50";

const VARIANTS: Record<ButtonVariant, string> = {
  // A solid accent fill (UI redesign): white on the accent, and on its hover mix, is checked in
  // ui.test.ts for the light, dark and legacy scopes.
  primary: "bg-accent text-white enabled:hover:bg-accent/90",
  secondary: "border border-line-strong text-fg enabled:hover:bg-surface-2",
  ghost: "text-fg enabled:hover:bg-surface-2",
  // surface-1 text on the danger fill passes AA in every scope (white on red in light, dark on
  // light red in dark).
  danger: "bg-danger text-surface-1 enabled:hover:bg-danger/90",
};

/** The classes of a button, for a link that must look like one (<a> or next-intl Link). */
export function buttonClasses(variant: ButtonVariant = "primary", className?: string): string {
  return cx(BASE, VARIANTS[variant], className);
}

export type ButtonProps = Omit<ComponentPropsWithRef<"button">, "children"> & {
  variant?: ButtonVariant;
  loading?: boolean;
  children: React.ReactNode;
};

export function Button({
  variant = "primary",
  loading = false,
  disabled,
  type = "button",
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading ? true : undefined}
      className={buttonClasses(variant, className)}
    >
      <span className={cx("inline-flex items-center justify-center gap-2", loading && "opacity-0")}>
        {children}
      </span>
      {loading ? (
        <span
          aria-hidden="true"
          className="absolute size-5 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin"
        />
      ) : null}
    </button>
  );
}
