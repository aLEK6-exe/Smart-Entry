// The look of a text link (UI redesign), for an <a> or a next-intl Link: the accent text color,
// the focus ring every control has, and nothing of its own to say. For a link that must look
// like a button, use buttonClasses.
//
//   "standalone" (default): a link on its own line or in a row of actions. It is a 44 px target
//     (NFR-11) and underlines on hover.
//   "inline": a link inside a sentence. It keeps the line's height, so it is underlined always:
//     color alone must not be the only thing that marks a link in running text.

import { cx } from "./cx";

export type TextLinkKind = "standalone" | "inline";

const BASE =
  "rounded-ui-sm font-semibold text-accent-text underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

const KINDS: Record<TextLinkKind, string> = {
  standalone: "inline-flex min-h-11 items-center gap-1.5 font-body text-sm hover:underline",
  inline: "underline",
};

export function textLinkClasses(kind: TextLinkKind = "standalone", className?: string): string {
  return cx(BASE, KINDS[kind], className);
}
