# Organization-wide pages: Overview, Orders, Tickets, Analytics

Date: 2026-11-26

> **Status (2026-11-27):** Built and checked: the four pages, the moved events list, the phone "More" menu, the role redirects and the `requirements.md` changes. `npm run db:test` and `npm run check` pass. See `docs/superpowers/plans/2026-11-26-ui-redesign-where-we-left-off.md`.
Branch: `ui-redesign`
Depends on: `2026-11-26-ui-redesign-daylight-design.md` steps 1 and 2 (tokens, shared components,
dashboard shell). Built as step 3 of that rollout, after the owner approves the reference page.

## Goal

Give an organization four pages that look across all of its events, reachable from the sidebar:
an Overview, and cross-event Orders, Tickets and Analytics. Today every one of those views exists
only inside a single event.

This removes the non-goal "Cross-event and organization-level analytics" from `requirements.md`
§1.3. The owner asked for it explicitly.

## Navigation and URLs

| Sidebar item | URL | Who sees it |
|---|---|---|
| Overview | `/dashboard/[orgSlug]` | owner, manager (`view_analytics`) |
| Events | `/dashboard/[orgSlug]/events` | every active member |
| Orders | `/dashboard/[orgSlug]/orders` | owner, manager, payment reviewer (`view_orders`) |
| Tickets | `/dashboard/[orgSlug]/tickets` | owner, manager (`manage_events`) |
| Analytics | `/dashboard/[orgSlug]/analytics` | owner, manager (`view_analytics`) |
| Team, Settings | unchanged | unchanged |

- The events list moves from `/dashboard/[orgSlug]` to `/dashboard/[orgSlug]/events`. Every link
  that pointed at the organization root as "the events list" is updated.
- A member who opens the organization root without `view_analytics` is redirected: a payment
  reviewer to Orders, a promoter or door staff member to Events.
- Each new page answers 404 to anyone without its capability, the same way the existing pages do.
- No capability is added and no role gains a capability. A platform admin who is not a member
  keeps getting 404 here; the admin back office is their place.
- On phone, the bottom tab bar shows Overview, Events, Orders and "More".

## Pages

### Overview

1. Four `StatCard`s: approved revenue, entries sold, payments awaiting review (links to Orders)
   and entries admitted. Revenue shows one figure per currency.
2. Upcoming events as compact cards with their sold-against-capacity figure.
3. The newest payments awaiting review across all events (up to five), each linking to its
   event's order page.

An organization with no events shows an `EmptyState` with a "New event" action.

### Orders

- A `DataTable` of orders across all events: the columns the per-event review list shows today,
  plus the event's title.
- Filters for status and event, kept in the URL. It opens on "awaiting review".
- Each row links to the existing per-event order page, where the review happens. No approve or
  reject action is added here, so the review rules stay in one place.
- 50 orders per page, newest first, paged by a `(created_at, id)` cursor kept in the URL.

### Tickets

- Ticket types grouped by event: name, price, entries sold, capacity, stock left.
- Each group links to that event's Tickets tab. Editing stays there.
- Past and cancelled events are collapsed under a "Past events" section.

### Analytics

- A `DataTable` with one row per event: status, date, entries sold, capacity, approved revenue,
  entries admitted and check-in rate.
- A totals row per currency.
- Each row links to that event's Analytics tab.

## Data

### Rules

- **Currencies are never added together.** Currency is set per event. Revenue totals are grouped
  by currency and returned as decimal strings in minor units, the way the per-event function
  already returns them, so a large total never passes through a JavaScript number.
- **Counts are people, not QR codes** (D11): entries sold and entries admitted, as in the
  per-event analytics.
- **Comp orders count as zero revenue**, as in the per-event analytics.
- **The organization-level numbers must equal the per-event numbers.** For any event, the figures
  this spec shows are the same ones `get_event_sales_analytics` and `get_event_door_analytics`
  report for it.

### New database function

One new function in one new migration:

`public.get_org_analytics(p_org uuid) returns jsonb`

- `security definer`, `stable`, empty `search_path`, like the per-event analytics functions.
- Raises "not authenticated" without a session and "not allowed" unless
  `private.has_org_role(p_org, array['owner', 'manager'])`. Platform admins are deliberately not
  included: no page needs it, and the narrower grant is the safer one.
- `execute` is revoked from `public` and `anon` and granted to `authenticated`.
- Returns:
  - `events`: one object per event of the organization with `id`, `title`, `status`, `starts_at`,
    `timezone`, `currency`, `capacity`, `entries_sold`, `revenue_minor` (text), `awaiting_review`,
    `entries_admitted`, and `ticket_types` (each with `id`, `name`, `price_minor`, `entries_sold`,
    `capacity`, `stock_left`).
  - `totals_by_currency`: one object per currency with `currency`, `events`, `entries_sold` and
    `revenue_minor` (text).
  - `awaiting_review`: the organization-wide count of orders with status `proof_submitted`.
  - `entries_admitted`: the organization-wide count.

Overview, Tickets and Analytics all read this one function, so their numbers cannot disagree.

### Orders page data

No new function. The page reads `orders` with the signed-in client under the existing row-level
security, filtered to the organization's event ids, exactly as `loadAwaitingCounts` and
`loadReviewOrders` do today. This is what lets a payment reviewer use the page without being
given the analytics function.

### Loaders

Each page has a small server-only loader next to it that calls the function or query, validates
the shape of the result, and returns `null` on failure. A page that receives `null` shows a
`Banner` saying the data could not be loaded, never zeros.

## Testing

- **Database tests** (`supabase/tests/database/org_analytics.test.sql`):
  - an owner and a manager get the result; a payment reviewer, door staff member, promoter,
    member of another organization and anonymous caller are refused;
  - events of another organization never appear;
  - for a seeded event, the organization-level figures equal those of
    `get_event_sales_analytics` and `get_event_door_analytics`;
  - two events in different currencies produce two totals, not one;
  - a group pass counts its entries, and a comp order counts zero revenue.
- **Unit tests** for each loader's shape validation and for the redirect rule at the
  organization root.
- **Permission test**: the table in `permissions.test.ts` is unchanged, which the test confirms.
- `npm run check` and `npm run db:test` pass. The database tests need the local Supabase stack
  running.
- Visual check of the four pages in both themes at 360 px and 1280 px wide, as each role.

## Text

Navigation labels, page titles, column names, filters and empty states are added to both the
Spanish and English message files in the same change.

## Requirements changes

- §1.3: the non-goal "Cross-event and organization-level analytics" is removed.
- §5.10: new requirements RPT-11 to RPT-14 describe the four pages.
- §3.1: a row "View organization overview and cross-event analytics" for Owner and Manager, and a
  note that the cross-event order list follows "View all orders & payment proofs".

## Out of scope

- Charts over time across events, comparisons between date ranges, and exports from the
  organization-level pages.
- Approving, rejecting or editing anything from these pages.
- Organization-level views for promoters or door staff.
