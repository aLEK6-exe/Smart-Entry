// Surface (UX-02), step 1.13 Part 2: the three elevation steps as ONE component with a level
// prop. 1 is the lowest (page panels), 2 cards, 3 raised (fields, menus). Server component.
// Class names are written out in full in the maps below so Tailwind can see them.

import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type SurfaceLevel = 1 | 2 | 3;
export type SurfaceRadius = "sm" | "md" | "lg";
export type SurfaceTag = "div" | "section" | "article" | "aside" | "li";

const LEVELS: Record<SurfaceLevel, string> = {
  1: "bg-surface-1",
  2: "bg-surface-2",
  3: "bg-surface-3",
};

const RADII: Record<SurfaceRadius, string> = {
  sm: "rounded-ui-sm",
  md: "rounded-ui-md",
  lg: "rounded-ui-lg",
};

export type SurfaceProps = Omit<ComponentPropsWithRef<"div">, "children"> & {
  level?: SurfaceLevel;
  radius?: SurfaceRadius;
  /** The element to render. Default div. */
  as?: SurfaceTag;
  /** p-4, p-6 from the sm breakpoint. Default true; pass false to lay out the inside yourself. */
  padded?: boolean;
  children?: React.ReactNode;
};

export function Surface({
  level = 1,
  radius = "md",
  as = "div",
  padded = true,
  className,
  children,
  ...rest
}: SurfaceProps) {
  // Typed loosely on purpose: a union of tag names makes TypeScript compare the ref and event
  // types of every element. The public props above are what callers are held to. It must be an
  // assertion, not an annotation: "const Tag: React.ElementType = as" is narrowed right back to
  // the union of tag names by the assignment, which is the error this replaces.
  const Tag = as as React.ElementType;
  return (
    <Tag
      {...rest}
      className={cx(
        "border border-line text-fg elevation-card",
        LEVELS[level],
        RADII[radius],
        padded && "p-4 sm:p-6",
        className,
      )}
    >
      {children}
    </Tag>
  );
}
