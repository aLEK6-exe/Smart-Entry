// Skeleton (UX-03), step 1.13 Part 2: a placeholder block that pulses in OPACITY only (no
// transform, no layout change). The caller gives it the size of what it stands in for through
// className (h-4 w-40, aspect-video w-full...), so nothing shifts when the content arrives.
// aria-hidden: put aria-busy="true" on the region that is loading. Under prefers-reduced-motion
// it is a still block (motion-safe:). The pulse is a loading indicator, not an ambient loop,
// so it uses Tailwind's 2 s pulse and not the 9 s ambient token.

import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type SkeletonProps = Omit<ComponentPropsWithRef<"div">, "children">;

export function Skeleton({ className, ...rest }: SkeletonProps) {
  return (
    <div
      {...rest}
      aria-hidden="true"
      className={cx("rounded-ui-sm bg-fg/10 motion-safe:animate-pulse", className)}
    />
  );
}
