// Icon (UI redesign): the product's icons as inline SVG, one file, no dependency. Server
// component. Every icon is a 24 by 24 line drawing in the current text color, and decorative:
// the control it sits in carries the label.

import { cx } from "./cx";

const PATHS = {
  alert: ["M12 4l9 16H3l9-16z", "M12 10v4", "M12 17h.01"],
  "arrow-left": ["M19 12H5", "M11 6l-6 6 6 6"],
  calendar: [
    "M7 3v4",
    "M17 3v4",
    "M4 9h16",
    "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  ],
  chart: ["M4 20V10", "M10 20V4", "M16 20v-7", "M22 20H2"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  "chevron-down": ["M6 9l6 6 6-6"],
  clock: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2"],
  coins: [
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
    "M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.8 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5",
    "M12 6v2",
    "M12 16v2",
  ],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  globe: [
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
    "M3 12h18",
    "M12 3c2.5 2.7 2.5 15.3 0 18",
    "M12 3c-2.5 2.7-2.5 15.3 0 18",
  ],
  home: ["M3 11l9-8 9 8", "M5 10v10h14V10"],
  info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v5", "M12 8h.01"],
  logout: ["M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5", "M15 8l4 4-4 4", "M19 12H9"],
  minus: ["M5 12h14"],
  monitor: [
    "M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
    "M8 20h8",
    "M12 16v4",
  ],
  moon: ["M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  plus: ["M12 5v14", "M5 12h14"],
  receipt: ["M6 3h12v18l-3-2-3 2-3-2-3 2V3z", "M9 8h6", "M9 12h6"],
  settings: [
    "M4 6h10",
    "M18 6h2",
    "M4 12h2",
    "M10 12h10",
    "M4 18h10",
    "M18 18h2",
    "M16 4v4",
    "M8 10v4",
    "M16 16v4",
  ],
  shield: ["M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3z"],
  sun: [
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
    "M12 2v2",
    "M12 20v2",
    "M2 12h2",
    "M20 12h2",
    "M4.9 4.9l1.4 1.4",
    "M17.7 17.7l1.4 1.4",
    "M4.9 19.1l1.4-1.4",
    "M17.7 6.3l1.4-1.4",
  ],
  ticket: [
    "M3 9V7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a3 3 0 0 0 0 6v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a3 3 0 0 0 0-6z",
    "M14 6v2",
    "M14 11v2",
    "M14 16v2",
  ],
  users: [
    "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
    "M2 21v-1a7 7 0 0 1 14 0v1",
    "M16 3.5a4 4 0 0 1 0 7",
    "M22 21v-1a7 7 0 0 0-4-6.3",
  ],
} satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof PATHS;

export const ICON_NAMES = Object.keys(PATHS) as IconName[];

/**
 * The strokes of an icon, for the one place that cannot render `Icon`: the share preview card is
 * drawn by `next/og`, which reads inline styles and no class.
 */
export function iconPaths(name: IconName): readonly string[] {
  return PATHS[name];
}

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      // 20 px unless the caller names a size: two size classes on one element would leave the
      // winner to the order of the stylesheet.
      className={cx(!/(?:^|\s)size-/.test(className ?? "") && "size-5", "shrink-0", className)}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
