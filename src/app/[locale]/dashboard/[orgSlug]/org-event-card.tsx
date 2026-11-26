import { Badge, type BadgeTone } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Surface } from "@/components/ui/surface";
import { Link } from "@/i18n/navigation";

// One event of the organization's list (UI redesign), as a card: the cover (or a placeholder),
// the title, the status, when it is, how many payments wait, and the links this person may use.
// Pure markup: the page decides every link from the permission matrix and passes the finished
// words, so the card holds no rule.

export type OrgEventCardAction = { href: string; label: string; prefetch?: boolean };

export type OrgEventCardProps = {
  title: string;
  /** The event's own page, or null when this person may not open it: the title is then text. */
  href: string | null;
  /** The cover's public address, or null: a placeholder is drawn. */
  coverUrl: string | null;
  status: { label: string; tone: BadgeTone };
  when: string;
  timeZone: string;
  /** "3 to review", already worded, or null when nothing waits (or the count is unknown). */
  awaiting: string | null;
  actions: readonly OrgEventCardAction[];
  /** The promoter's own link, under the actions. */
  children?: React.ReactNode;
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";
const TITLE = "min-w-0 font-display text-lg font-bold break-words text-fg";

export function OrgEventCard({
  title,
  href,
  coverUrl,
  status,
  when,
  timeZone,
  awaiting,
  actions,
  children,
}: OrgEventCardProps) {
  return (
    <Surface as="li" padded={false} className="flex min-w-0 flex-col overflow-hidden">
      {coverUrl !== null ? (
        // eslint-disable-next-line @next/next/no-img-element -- the Supabase host differs between local and hosted, and there is no image optimizer
        <img src={coverUrl} alt="" loading="lazy" className="aspect-video w-full object-cover" />
      ) : (
        <div
          aria-hidden="true"
          className="flex aspect-video w-full items-center justify-center bg-accent-soft text-accent-text"
        >
          <Icon name="calendar" className="size-10" />
        </div>
      )}
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          {href !== null ? (
            <Link href={href} className={cx(TITLE, "rounded-ui-sm hover:underline", FOCUS)}>
              {title}
            </Link>
          ) : (
            <p className={TITLE}>{title}</p>
          )}
          <Badge tone={status.tone} className="shrink-0">
            {status.label}
          </Badge>
        </div>
        <div>
          <p className="font-body text-sm text-fg">{when}</p>
          <p className="font-body text-xs text-fg-muted">{timeZone}</p>
        </div>
        {awaiting !== null ? (
          <Badge tone="warning" className="self-start">
            {awaiting}
          </Badge>
        ) : null}
        {actions.length > 0 ? (
          <div className="mt-auto flex flex-wrap gap-x-4">
            {actions.map((action) => (
              <Link
                key={action.href}
                href={action.href}
                prefetch={action.prefetch}
                className={cx(
                  "inline-flex min-h-11 items-center rounded-ui-sm font-body text-sm font-semibold text-accent-text underline-offset-4 hover:underline",
                  FOCUS,
                )}
              >
                {action.label}
              </Link>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </Surface>
  );
}
