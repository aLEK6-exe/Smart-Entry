// PageHeader (UI redesign): the top of a page, one layout everywhere: the title (the page's
// h1), an optional line under it, an optional badge beside it and the page's actions on the
// right. Server component, no text of its own.

import { cx } from "./cx";

export type PageHeaderProps = {
  title: string;
  subtitle?: string;
  /** Sits beside the title: a status Badge, usually. */
  badge?: React.ReactNode;
  /** Buttons or links, on the right on desktop and under the title on phone. */
  actions?: React.ReactNode;
  className?: string;
};

export function PageHeader({ title, subtitle, badge, actions, className }: PageHeaderProps) {
  return (
    <header className={cx("flex flex-wrap items-start justify-between gap-x-4 gap-y-3", className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="min-w-0 font-display text-2xl font-bold tracking-tight break-words text-fg sm:text-3xl">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle ? <p className="mt-1 font-body text-sm text-fg-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
