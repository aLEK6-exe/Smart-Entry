// EmptyState (UI redesign, UX-10): what a list shows when it has nothing: a title, an optional
// sentence and an optional action. Server component, no text of its own.

import { cx } from "./cx";
import { Surface } from "./surface";

export type EmptyStateProps = {
  title: string;
  body?: string;
  action?: React.ReactNode;
  /** The heading level of the title, to fit the page's outline. Default 2. */
  headingLevel?: 2 | 3;
  className?: string;
};

export function EmptyState({ title, body, action, headingLevel = 2, className }: EmptyStateProps) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <Surface as="section" className={cx("flex flex-col items-center gap-2 text-center", className)}>
      <Heading className="font-display text-lg font-semibold text-fg">{title}</Heading>
      {body ? <p className="max-w-prose font-body text-sm text-fg-muted">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </Surface>
  );
}
