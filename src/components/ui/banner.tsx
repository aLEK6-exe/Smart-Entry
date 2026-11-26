// Banner (UI redesign): a notice across the top of a section, in one of four tones. Each tone is
// its own status color on its own tinted fill, and the tones never swap: warning is the
// freshness and "could not load" color, danger is the over-admission color (RPT-09, RPT-10).
// Server component. The caller decides the role: "alert" for something to act on now.
// With an href the whole banner is a link (a plain anchor, so it stays pure markup).

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";

export type BannerTone = "info" | "success" | "warning" | "danger";

const TONES: Record<BannerTone, { look: string; icon: IconName }> = {
  info: { look: "border-info bg-info-soft text-info", icon: "info" },
  success: { look: "border-success bg-success-soft text-success", icon: "check" },
  warning: { look: "border-warning bg-warning-soft text-warning", icon: "alert" },
  danger: { look: "border-danger bg-danger-soft text-danger", icon: "alert" },
};

export type BannerProps = {
  tone?: BannerTone;
  role?: "alert" | "status";
  href?: string;
  className?: string;
  children: React.ReactNode;
};

export function Banner({ tone = "info", role, href, className, children }: BannerProps) {
  const { look, icon } = TONES[tone];
  const classes = cx("flex items-start gap-3 rounded-ui-md border p-4 font-body text-sm font-medium", look, className);
  const content = (
    <>
      <Icon name={icon} className="mt-0.5" />
      <span className="min-w-0">{children}</span>
    </>
  );
  if (href !== undefined) {
    return (
      <a
        href={href}
        role={role}
        className={cx(classes, "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text")}
      >
        {content}
      </a>
    );
  }
  return (
    <div role={role} className={classes}>
      {content}
    </div>
  );
}
