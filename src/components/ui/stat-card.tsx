// StatCard (UI redesign): one labeled number on a card, with an optional icon, a line of
// context under the number and one action. Server component. The value is a node so a page can
// pass an AnimatedNumber.

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";
import { Surface } from "./surface";

export type StatCardTone = "accent" | "success" | "warning" | "info";

const TONES: Record<StatCardTone, string> = {
  accent: "bg-accent-soft text-accent-text",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
};

export type StatCardProps = {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: IconName;
  /** The color of the icon's disc. Default accent. */
  tone?: StatCardTone;
  /** One link or button under the number. */
  action?: React.ReactNode;
};

export function StatCard({ label, value, hint, icon, tone = "accent", action }: StatCardProps) {
  return (
    <Surface className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-3">
        {icon ? (
          <span className={cx("inline-flex size-10 shrink-0 items-center justify-center rounded-full", TONES[tone])}>
            <Icon name={icon} />
          </span>
        ) : null}
        <p className="min-w-0 font-body text-sm font-medium text-fg-muted">{label}</p>
      </div>
      <p className="font-display text-2xl font-bold tabular-nums wrap-anywhere text-fg">{value}</p>
      {hint ? <p className="font-body text-sm text-fg-muted">{hint}</p> : null}
      {action}
    </Surface>
  );
}
