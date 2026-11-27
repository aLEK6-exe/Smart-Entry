# Database & RLS strategy (schema v0)

Baseline migration: `supabase/migrations/20261110120000_schema_v0.sql`
Role enforcement: `supabase/migrations/20261206120000_role_enforcement.sql`
Tests: `supabase/tests/database/rls.test.sql` (`npm run db:test`)

## The four rules

1. **Tenant isolation by organization.** Every row belongs to an organization, directly
   (`events.org_id`) or through its event. `event_id` is copied onto orders, items, proofs,
   tickets, scans, devices and alerts so a policy never needs a join, and composite foreign
   keys (`(order_id, event_id)`, `(ticket_id, event_id)`, ...) make it impossible to point a
   row at another event's order or ticket.
2. **`anon` has no direct reads of tenant tables.** The public event and checkout catalog use
   the anonymous `get_public_event` RPC and its limited projection. Buyer order and ticket pages
   verify signed bearer links before reading private rows with the secret client.
3. **`authenticated` reads by role and uses audited RPCs for sensitive mutations.**
   Team changes, event creation and lifecycle, organization settings, ticket type changes,
   payment review, comp/cash, voids and scanner sync use the signed-in client. The database
   checks the caller on each operation. Remaining direct event and alert column grants are
   legacy surfaces with their existing RLS policies.
4. **Authorization lives in two places that must agree.** RLS and RPCs enforce database access.
   Application routes and actions use `src/lib/permissions.ts` and bind the resource to the
   authenticated user's organization and event. The service role bypasses RLS and is used for
   buyer checkout and proofs, verified bearer reads, and authorized mail and delivery logging.

## Who sees what

| Table | Owner | Manager | Reviewer | Door staff | RRPP | Platform admin |
|---|---|---|---|---|---|---|
| organizations | read, edit settings | read | read | read | read | read |
| memberships | org read, audited RPCs | org read, audited RPCs except ownership | own row | own row | own row | all |
| events | CRUD | CRUD | read | **assigned events only** | read, not drafts | read, edit |
| ticket_types | CRUD | CRUD | read | none | public + RRPP-only | read, edit |
| orders, order_items | read | read | read | none | **none** (view below) | read |
| payment_proofs (+ storage) | read | read | read | none | none | read |
| tickets | read | read | none | none | none | read |
| scan_events | read | read | none | own scans on assigned events | none | read |
| over_admission_alerts | read, acknowledge | read, acknowledge | none | none | none | read |
| devices | read | read | none | own devices on assigned events | none | read |
| audit_log, email_log | read | read | none | none | none | read |
| invitations (no token column) | read | read | none | none | none | read |

- **RRPP** read their own attributed orders through the views `rrpp_orders` and
  `rrpp_order_items`: reference, buyer name, status, totals, ticket type and quantity. No
  email, phone, proof or other RRPP's data.
- **Door staff** get ticket data from the event pack the server builds, not by querying
  tables. They only read their own scans and devices directly.
- **Platform admin** (`platform_admins`) can read everything. Suspending an organization and
  unlisting events are done by the server (`suspended_at`, `unlisted_by_admin_at` have no
  browser write grant).
- **Creating an event** (the C in the events row) is done through `create_event`, not a plain
  insert (decision 7). Owners and managers can call it with their authenticated session.

## Step 4.1 authorization checks

- **Organizer actions.** Review, void and resend bind the submitted order to the event and the
  event to the caller's active organization membership. Alert actions bind the alert to its
  event. Report and CSV reads use the signed-in client and match the event and organization
  before using report RPCs. The platform administrator's current database read access is
  separate from organization membership. The administrative back office is Step 5.3.
- **Scanner.** Pack, delta, sync and undo use the signed-in session and SQL role checks. Staff
  reads additionally require a current assignment and active door-staff membership in the
  event's own organization. An event assignment or historical scan cannot grant cross-tenant
  access. Undo is limited to owners and managers.
- **Buyer checkout and proof.** Checkout reads the published catalog, checks the configured
  signing key against the verification ring, then invokes the service-only reservation RPC.
  Proof upload verifies the bearer token, binds its order to the submitted event and writes a
  private object under that order before calling `attach_payment_proof`. The RPC rechecks the
  path and the hold. An ambiguous RPC failure keeps the object for later reconciliation so a
  committed proof cannot lose its file.
- **Bearer reads and delivery.** Order links carry the order ID. Ticket links carry the
  ticket ID, event ID and original allowance. These claims constrain the privileged reads.
  Order and ticket pages set `no-referrer` and `noindex`. Emailed buyer links use the
  configured `NEXT_PUBLIC_SITE_URL`. Set it to the canonical HTTPS address in deployment.
- **RRPP.** The two definer views expose an explicit projection under a security barrier and
  independently filter on the caller's active RRPP membership of the order event's organization.
  Other roles have no RRPP-view access on the basis of their role alone. Base-table and Storage
  policies still deny an RRPP access to buyer contact details and payment proofs.
- **Residual risks.** Buyer links remain valid while their signing key is trusted. Protect
  application access logs and redact bearer paths in request monitoring. Step 6.1 claims an
  order-link send before the mail goes out (`claim_order_link_sends`) and refuses a sixth
  recovery from the same address inside ten minutes (`allow_order_link_attempt`,
  `20261217120000_order_link_recovery.sql`). A claim holds the window until a later
  `failed` or `skipped` log row releases it, so a delivery whose log write never lands
  stays inside the cooldown. It also revoked the browser's direct `UPDATE` on
  `over_admission_alerts` (`20261216120000_alert_update_lock.sql`). The rotation procedure
  is `docs/ops/signing-key-rotation.md`. Ten scanners uploading together was measured in
  `sync_scans_concurrency.test.sql`: the event lock kept `entries_used` exact.

Coverage includes the permission matrix, protected action tests, and the transactional pgTAP
fixtures that switch database roles and JWT identities for tenant, assignment and proof Storage
checks. Browser smoke tests exercise public routes and offline scanning.

## Step 4.2 RRPP attribution

- The membership trigger allocates a code when an active member joins or becomes an RRPP.
  It preserves existing codes, including when an inactive RRPP rejoins in the same role.
  The unique index scopes codes to the organization. Email-bound invitations use the existing
  account email check, and the organizer can open a prefilled email draft after creating one.
- The public link carries `r=CODE`. The service-only checkout RPC resolves it against the
  event's own organization and an active RRPP membership in the reservation transaction.
  An invalid, inactive or foreign code leaves the order unattributed. Promoter codes affect
  attribution of otherwise available tickets. The visibility rules for RRPP-only types are
  Step 4.4.
- The signed-in `reassign_order_rrpp` RPC checks the active owner's or manager's role again
  after locking the organization and event. It verifies the order belongs to that event and
  accepts only an active RRPP in the same organization or null to clear it. Actual changes
  write an audit row with the old and new membership IDs. Repeating an assignment is a
  no-op. Reviewers can filter the orders they already read using a membership reference.
  Owners and managers can see active promoters' email labels through the existing team RPC.

Tests are in `supabase/tests/database/rrpp_attribution.test.sql`, with application regressions
for the checkout action and the organizer queue.

## Step 5.3 platform moderation

The dashboard links to `/admin` for signed-in accounts present in `public.platform_admins`. A database administrator provisions that membership using the existing user's ID. The signed-in client can check its own platform role through `is_platform_admin()` and reads the organization and event lists under RLS.

`moderate_event_listing` and `moderate_organization` verify the actor against the platform-admin table on every call and record one audit entry per change. The event write binds the event to its organization. An agenda override preserves the organizer's opt-in and the direct purchase link. Organization suspension uses the existing access and public-event rules. Reinstatement preserves event overrides. The moderation columns have no direct client update grant.

## Things the database enforces that the app cannot forget

- Column-level `UPDATE` grants: nobody can change an `org_id`, `event_id` or `reviewed_by`, and an owner
  cannot touch `suspended_at`. An organization's name, default currency and bank details can only be
  changed through `update_organization`, which checks them and writes the audit log; the browser keeps
  a direct `UPDATE` grant on `accent_color` only.
- Events are created only through `create_event`: the browser has no `INSERT` grant on `events`, so
  every new event is an unlisted draft made by the person calling, and is audit-logged. Nobody can
  insert an event that is already published or listed in the agenda.
- An event's status moves only through `publish_event`, `close_event_sales` and `cancel_event` (the browser
  has no `UPDATE` grant on `status`, `slug` or `currency`): the move table, the "not over yet" rule of
  publishing and the audit entry cannot be skipped. `ended` and `cancelled` are final.
- Ticket types are created, changed and deleted only through `create_ticket_type`, `update_ticket_type` and
  `delete_ticket_type` (the browser has no `INSERT` or `DELETE` on `ticket_types` and no `UPDATE` on `name`,
  `description`, `price_minor` or `quantity`; since step 1.12 Part 2.1 none on the sale window, the per-order
  limits, `visibility`, `perk_label`, `sort_order` or `is_active` either: those change only through
  `set_ticket_type_options`, and since Part 2.2 `set_ticket_type_active` and `move_ticket_type`): the limits, the unique name per event, the 30-per-event cap,
  the rule that a quantity never drops below what is sold or reserved, and the audit entry cannot be skipped.
  A ticket type that an order line or a ticket points at cannot be deleted.
- An organization always keeps at least one active owner. A manager cannot touch an owner or
  promote anyone to owner.
- A suspended organization loses all member access at once (admins keep theirs).
- Over-admission alerts cannot be acknowledged or resolved without a note, and
  `acknowledged_by`/`resolved_by` must be the caller.
- `audit_log` is append-only (a trigger blocks update, delete and truncate, even for the server).
- `memberships.active = false` removes someone from the team but keeps their history. An RRPP
  with orders cannot be deleted (`on delete restrict`), only deactivated.
- Reading `memberships` is broader than "my rows": owners and managers can read every membership in
  their organization (the team page needs it). Code that means "my organizations" must filter by
  `user_id` itself (see `loadMyMemberships`); RLS alone will not narrow it.
- Payment proofs live in the private `payment-proofs` bucket (10 MB, images and PDF),
  stored as `{event_id}/{order_id}/{file}`. Only owner, manager, reviewer and admin can read
  them, and only through signed URLs.
- Event covers live in the PUBLIC `event-covers` bucket (5 MiB, JPEG, PNG and WebP), stored as
  `{event_id}/{uuid}.{jpg|png|webp}` and never overwritten. Only owner and manager of the event's
  organization can upload and delete (admins go through the server); anyone can load a cover by its
  public URL. See decision 9.

## Decisions to confirm (change them here before Phase 1 builds on them)

1. **Door staff are assigned to events** (`event_assignments`). They see only those events.
2. **Reviewers cannot see tickets or scans**, only orders and proofs (matrix: "only reviews").
3. **RRPP can see non-draft events** of their organization, and public/RRPP-only ticket types.
4. **Invitations** (`20261111120000_invitations.sql`, step 1.3). Owners and managers read the list
   (without `token_hash`; `select *` is refused, name the columns). Creating and cancelling go through
   `create_invitation` and `cancel_invitation`, which check the caller's role and write the audit log.
   The token is returned once and only its SHA-256 hash is stored, so a manager can never read an
   owner invitation's link. Consequence for the team page: the link can be copied right after creating
   it, not later; to share it again, cancel and create a new one. Only an owner can invite an owner.
   Platform admins read but cannot invite. A live invitation per email per organization; at most 100
   live invitations per organization.
   **Accepting** goes through `accept_invitation(p_token)`, the only way to join a team (the browser has no
   insert grant on `memberships`). It hashes the token and locks the row (`for update`), so two people or two
   tabs racing on one link are serialized and exactly one wins. Unknown, cancelled and already-accepted tokens
   all answer `invitation_not_found`, so a guesser learns nothing. If the invitation has an email, only an
   account with that email (compared case-insensitively) can accept it, so a forwarded link is useless.
   Every refusal raises and rolls back, so a refused attempt never uses up the invitation. Refusals:
   `not authenticated`, `invitation_not_found`, `invitation_expired`, `email_mismatch`,
   `organization_suspended`, `already_member`. An active member cannot use an invitation to change their
   own role. Someone removed earlier (`active = false`) comes back on their existing membership row with
   the invited role, so orders and scans keep their attribution. Their `rrpp_code` survives only if the
   invited role is still `rrpp`; any other role clears it (check constraint). Step 4.2 allocates codes for new
   active RRPP memberships. Accepting is audited (`invitation.accepted`, with `reactivated`); the
   audit entry never contains the token or its hash. Tests: `supabase/tests/database/invitations.test.sql`.
5. **Team members** (`20261111130000_members.sql`, step 1.6). The team page reads the list through
   `list_team_members(p_org)`, because the browser cannot read emails from `auth.users`. Owners, managers and
   platform admins can call it; it returns active members only, owners first. Changing the team goes through
   `change_member_role(p_member, p_role)` and `remove_member(p_member)`: they check the caller's role, write the
   audit log (`member.role_changed`, `member.removed`; the membership id and the person's user id, never an email,
   because the log is append-only and could not be erased) and raise the messages `mapMemberError` knows:
   `not authenticated`, `not allowed`, `member_not_found`, `role_invalid`, `last_owner`, `already_removed`.
   Rules: an owner can change or remove anyone and give any role; a manager can change or remove anyone except
   owners and cannot give the owner role; nobody else can, and platform admins read but cannot change the team.
   Yourself counts like anyone else; the last-owner rule is what stops the only owner from demoting or removing
   themselves. Authority is checked before the lock and the owner rules after it. Removing sets `active = false`
   and never deletes (orders and scans point at memberships). The `rrpp_code` is kept on removal, so an RRPP who is
   invited back keeps the same code (decision 4), and cleared when someone is moved to a different role (check
   constraint). Giving someone the role they already have is a quiet no-op: no write, no audit entry. A removed
   person loses access at once, because every access helper requires `memberships.active`. Both functions lock the
   organization row (`for no key update`) before looking at the owners; without it two owners demoting each other at
   the same instant could both pass `keep_one_owner` and leave none. Tests: `supabase/tests/database/members.test.sql`
   (that race needs two connections and is not in it).
   (a) Step 4.1 revoked the browser's legacy membership update and delete grants. Team
   writes now go through the audited RPCs.
   (b) Door-staff `event_assignments` stay when someone is removed or moved away from door staff. They do nothing
   (every check also requires the `door_staff` role and an active membership) but would apply again if the person
   later returns as door staff.
   (c) Step 4.2 checks active RRPP membership at checkout, so a link whose code survives removal cannot
   attribute new orders while the membership is inactive.
6. **Organization settings** (`20261111140000_organizations.sql`, step 1.7). The settings page changes the name,
   default currency and bank details through `update_organization(p_org, p_name, p_default_currency,
   p_bank_details)` and nothing else: the browser's `UPDATE` grant on those three columns is revoked
   (`accent_color` keeps its grant, no page edits it yet; `suspended_at` never had one). Without that, "every
   change is audited" would only hold for people who use the function. Only an **owner** can call it, as in the
   permission matrix; managers, reviewers, door staff, RRPP and removed owners are refused, an owner of a
   suspended organization is refused (access helpers require `suspended_at is null`), and platform admins
   read but do not change settings through the browser (they go through the server with the secret key).
   Authority is checked before anything else, so an unknown organization answers `not allowed` just like a
   foreign one and nobody can probe which ids exist. All three values are sent every time. Checks, each
   raising the message `mapOrgSettingsError` knows: `name_invalid` (2-100 characters after trimming; the trimmed
   value is stored), `currency_invalid` (exactly `^[A-Z]{3}$`, not normalised, because `char(3)` pads short values),
   `bank_details_invalid` (a jsonb object with only the keys `bank`, `holder`, `account`, `notes`, every value a
   non-blank string of at most 100 characters, notes 500; `{}` means not set yet; lengths count characters, like
   Postgres `length()` and `org-settings.ts`). The shape rule lives in `private.bank_details_shape_ok(jsonb)` so
   step 1.10 can reuse it for `events.bank_details_override`. Other refusals: `not authenticated`, `not allowed`,
   `organization_not_found` (only reachable if the row disappears between the authority check and the lock).
   A save where nothing differs writes nothing and is not audited. Every real change writes
   `organization.updated` with `{"changed": [...], "bank_fields": [...]}`: which of `name`, `default_currency`,
   `bank_details` changed, and for bank details which of the four keys differ. **Key names only, never values**,
   because the log is append-only and a bank account number written there could never be erased. The function
   locks the organization row (`for no key update`, the same lock the team functions take) and checks authority
   again after taking it, so two owners saving at once are serialized and an owner removed in the meantime is
   refused. Tests: `supabase/tests/database/organizations.test.sql` (that race needs two connections and is not
   in it).
7. **Creating events** (`20261111150000_events.sql`, step 1.8). New events are made through
   `create_event(p_org, p_title, p_slug, p_starts_at, p_ends_at, p_timezone, p_currency)`, which returns the
   new event's id, and nothing else: the browser's `INSERT` grant on `events` is revoked (a table-level
   revoke, which also removes schema v0's column-level insert grants). Without that, a manager could insert
   an event that is already `published` or listed in the agenda and skip step 1.10, and "every event starts
   as an audited draft" would only hold for people who use the function. `UPDATE` and `DELETE` keep their
   grants for now; steps 1.9 and 1.10 decide what to do about them. The "events: owner, manager, admin
   create" policy is still in schema v0, but nothing can reach it without the grant. Only an **owner or a
   manager** can call it, as in the permission matrix; reviewers, door staff, RRPP, strangers, removed
   members and members of a suspended organization are refused, and so are platform admins: the matrix lets
   them create events, but they do it through the server with the secret key (as with `update_organization`),
   which does not use this function. Authority is checked before anything else, so an unknown organization
   answers `not allowed` just like a foreign one and nobody can probe which ids exist, and again after taking
   the lock on the organization row (`for no key update`, the same lock as decisions 5 and 6), so someone
   removed while waiting for it is refused. `status = 'draft'`, `listed_publicly = false` and
   `created_by = auth.uid()` are forced; they are not parameters. The currency is always passed in, because
   the column's own default is `PYG`, not the organization's. Checks, in this order, each raising the message
   `mapEventError` knows: `title_invalid` (2-140 characters after trimming; the trimmed value is stored),
   `slug_invalid` (`^[a-z0-9]+(-[a-z0-9]+)*$` and 3-60 characters; the table would allow 80, the 60 is a
   choice because the link gets pasted into WhatsApp; not normalised), `timezone_invalid` (an exact name in
   `pg_timezone_names`, through `private.timezone_ok(text)`, which step 1.9 reuses; this list is a little
   wider than the app's, for example `EST` is in it), `dates_invalid` (both present and finite, the end after
   the start; there is no year range and no "in the future" rule: a draft may start in the past, and step
   1.10 refuses to publish an event that has already ended) and `currency_invalid` (exactly `^[A-Z]{3}$`, not
   normalised, because `char(3)` pads short values). The slug is unique across ALL organizations, because
   the public address is `/e/{slug}`, so the unique index is the referee: its violation (SQLSTATE `23505`,
   constraint `events_slug_key`) becomes `slug_taken`, and any other unique violation is raised again
   untouched. Other refusals: `not authenticated`, `not allowed`, `organization_not_found` (only reachable if
   the row disappears between the authority check and the lock). Every creation writes one `event.created`
   entry (entity `event`, with `event_id` and `entity_id` set to the new event) whose metadata is
   `{"event_id": ..., "slug": ...}` and nothing else: no title, dates or currency, because the log is
   append-only. Tests: `supabase/tests/database/events.test.sql` (two calls at the same instant, and two
   people taking the same address at the same instant, need two connections and are not in it).
8. **Editing events** (`20261112120000_events_update.sql`, step 1.9a). The fields of the edit form are changed
   through `update_event(p_event, p_title, p_description, p_starts_at, p_ends_at, p_timezone, p_venue_name,
   p_address, p_map_url, p_category, p_city)`, which returns nothing; everything is sent every time. The
   browser's `UPDATE` grant is revoked on exactly those ten columns (a column-level revoke, as for
   `update_organization`): `title`, `description`, `starts_at`, `ends_at`, `timezone`, `venue_name`, `address`,
   `map_url`, `category` and `city`. When this was written `slug`, `status`, `listed_publicly`, `currency` and
   the settings kept their grants until step 1.10; since then `cover_image_path` lost its grant in step 1.9c,
   Part 1.3 (decision 9), the seven settings in step 1.10 Part 1.1 (decision 10), and `status`, `slug` and
   `currency` in step 1.10 Part 2.1 (decision 11). Only an **owner or a manager of the event's
   organization** can call it, as in the permission matrix; reviewers, door staff, RRPP, strangers, removed
   members and members of a suspended organization are refused, and so are platform admins (they go through
   the server with the secret key). Authority is checked first, and the event is read through the definer
   function, so an unknown event answers `not allowed` just like a foreign one and nobody can probe which ids
   exist. Next comes `event_locked` (SQLSTATE `55000`): only `draft`, `published` and `sales_closed` events can
   be edited, and any other status, known or not, is refused (it fails closed). Authority outranks the status,
   and the status outranks bad values. Then, in this order, each raising the message `mapEventUpdateError`
   knows (all `22023`): `title_invalid` (2-140 characters after trimming), `description_too_long` (5000),
   `timezone_invalid` (an exact name through `private.timezone_ok(text)`; EMPTY is refused here, because on
   edit it would silently move a published event), `dates_invalid` (both present and finite, the end after
   the start; no year range and no future rule), `venue_name_too_long` (120), `address_too_long` (200),
   `map_url_too_long` (500, checked first so a huge value never reaches the pattern), `map_url_invalid`
   (`^https://` and a host, no `user@`, no spaces; lower-case scheme only, the app lower-cases it and the
   database refuses `Https://`), `category_too_long` (60) and `city_too_long` (80). Text is trimmed with
   `btrim(x, E' \t\r\n')` as in `create_event`, and a value that is empty after trimming is stored as null (the
   title is the exception: empty is `title_invalid`). The database does not re-clean lines, so a CRLF sent
   straight to it counts as two characters; one-line-ness is the app's job. Every SENT value is checked, even
   when it equals the stored one, so something stored before a rule existed is noticed the next time the form
   is saved. The function then takes the organization lock (`for no key update`, as in decisions 5, 6 and 7)
   and the event row's own lock, so a direct update of the status, which the browser could still make until step 1.10 Part 2.1
   (decision 11), cannot slip in between the check and the write, and checks authority and status AGAIN: someone removed, a
   suspension or a status change that committed while the call waited is honoured. `event_not_found`
   (`P0002`) is only reachable if the event disappears between the first check and the locks. Changes are
   compared value by value with `is distinct from` on the cleaned values; when nothing differs nothing is
   written (no `UPDATE`, no audit entry), so padding alone is never a change. Otherwise all ten columns are
   written (the trigger `events_updated` sets `updated_at`) and ONE `event.updated` entry is logged (entity
   `event`, with `event_id` and `entity_id` set to the event and `org_id` to its organization) whose metadata
   is `{"changed": [column names, in the order of the parameters]}` and nothing else: names, never values,
   because the log is append-only. Tests: `supabase/tests/database/events_update.test.sql` (two calls at the
   same instant, and a person removed or an event closed while a call waits for the locks, need two
   connections and are not in it).
9. **Event cover images** (step 1.9c) live in the PUBLIC `event-covers` bucket (5 MiB; JPEG, PNG and WebP
   only, no SVG or GIF), so the public page `/e/{slug}` and the WhatsApp preview load them without signing
   in: a public object is served by the Storage public route and does not use RLS. The policies are only
   about who may write. Objects are named `{event_id}/{file}` with `{file}` a random UUID
   (`gen_random_uuid()` as text) plus `.jpg`, `.png` or `.webp`: every upload gets a NEW name and an object
   is never overwritten, so a replaced cover cannot be served from a stale cache. Who may upload and
   delete: an active owner or manager of the event's organization, through
   `private.can_manage_cover_object(name)` (security definer, empty search path, same shape as
   `private.can_read_proof_object`): exactly two path segments, a UUID folder, a UUID file name with one of
   the three extensions, and `private.has_event_role(event, ['owner','manager'])`, so a removed member and
   a member of a suspended organization fail by themselves. Platform admins are not included; they go
   through the server with the secret key (as in 1.7 to 1.9a). Policies on `storage.objects`, all
   `to authenticated` (anon has none): INSERT, DELETE and SELECT on that same rule and nothing wider, and no
   UPDATE policy, so nobody can overwrite or rename an object. The SELECT policy is there because the
   Storage API's `remove` runs a DELETE with a WHERE on `bucket_id` and `name`, and PostgreSQL applies the
   SELECT policy to rows that a WHERE or RETURNING clause reads; without it `remove` would delete nothing
   and report no error. It is not a listing right: a member sees only files of events they manage. (From
   the Storage and PostgreSQL docs; the Storage API itself has not been run against it yet.) Known gaps: an
   upload whose `set_event_cover` never ran leaves an unused file in the bucket (cleanup job later), and
   deleting an event (1.10) does not delete its files. Tests: `supabase/tests/database/event_covers.test.sql`
   (it sets `storage.allow_delete_query` for its own transaction, because this Storage version has a
   trigger, `storage.protect_delete()`, that rejects every direct DELETE on `storage.objects` without it;
   the Storage API itself is not testable in pgTAP).
   `set_event_cover(p_event, p_path)` (`20261113130000_event_cover_set.sql`, Part 1.2) is the checked way to set,
   replace or remove the cover, and returns the PREVIOUS path (or null). Same pattern as `update_event`: only an
   owner or manager of the event's organization (platform admins go through the server), authority first so an
   unknown event answers `not allowed`, then `event_locked` for anything but draft, published and sales_closed,
   then the path must be null or `{event_id}/{uuid}.jpg|png|webp` (`cover_invalid`) and the object must exist in
   `event-covers` (`cover_missing`), then the organization and event row locks and a second check. The old path
   is returned only when the cover was replaced or removed; the same path again writes nothing, logs nothing
   and returns null, so the app can never delete the live file. One audit entry `event.cover_changed` with
   `{"change": "added" | "replaced" | "removed"}` and never a path. EXECUTE only for `authenticated`.
   The column lock (`20261113140000_event_cover_lock.sql`, Part 1.3): `UPDATE` on `cover_image_path` is
   revoked from `authenticated` (a column-level revoke, the same pattern as decision 8), so
   `set_event_cover` is the only way to change it; without the lock a manager could point an event at any
   file. `set_event_cover` is security definer, so the lock does not affect it. A direct `UPDATE` of that
   column from the browser fails with 42501 for owners and managers alike, before the row policy is looked
   at. `listed_publicly`, `capacity` and `door_manual_admit` keep their grants (the seven settings lost theirs in step 1.10 Part 1.1, decision 10; `status`, `slug` and `currency` lost theirs in step 1.10 Part 2.1, decision 11).
   Tests: `supabase/tests/database/event_cover_set.test.sql` and
   `supabase/tests/database/event_cover_lock.test.sql`.
10. **Event settings** (`20261114120000_event_settings.sql`, step 1.10 Part 1.1). The seven settings of an event are
   changed through `update_event_settings(p_event, p_hold_minutes, p_proof_required, p_max_entries_per_order,
   p_allow_separate, p_allow_group, p_recipient_names, p_bank_details_override)`, which returns nothing;
   everything is sent every time. The browser's `UPDATE` grant is revoked on exactly those seven columns (a
   column-level revoke, as for `update_event`): `hold_minutes`, `proof_required`, `max_entries_per_order`,
   `allow_separate`, `allow_group`, `recipient_names` and `bank_details_override`. `slug`, `status`,
   `listed_publicly`, `currency`, `capacity` and `door_manual_admit` kept theirs when this was written (Part 2.1
   then locked `status`, `slug` and `currency`, decision 11; `listed_publicly` belongs to the agenda and
   `capacity` to EVT-08). Only an **owner or a manager of
   the event's organization** can call it; reviewers, door staff, RRPP, strangers, removed members, members of a
   suspended organization and platform admins (they go through the server) are refused. Authority is checked
   first through the definer function, so an unknown event answers `not allowed` and nobody can probe ids. Next
   comes `event_locked` (`55000`): only `draft`, `published` and `sales_closed` events can be changed, the same
   statuses as `update_event`, and anything else, known or not, is refused. Then, in this order, each raising the
   message `mapEventSettingsError` knows (all `22023`): `hold_minutes_invalid` (1 to 10080 minutes, i.e. up to
   7 days; the table only says > 0, the upper limit is the app's decision and the function enforces it too),
   `proof_required_invalid` (null), `max_entries_invalid` (1 to 100, counting people, not QR codes),
   `entry_options_invalid` (a null, or both `allow_separate` and `allow_group` off, which the table forbids
   too), `recipient_names_invalid` (the TEXT `off`, `optional` or `required`; the parameter is text so a wrong
   word is this message and not an enum cast error) and `bank_details_invalid` (the override must pass
   `private.bank_details_shape_ok` from decision 6). SQL null, JSON null and `{}` all mean "no override: use the
   organization's" and are stored as null, so there is one way to say it. Authority is checked again after the
   organization lock and then the event lock, the same order as `update_event`. Nothing is written, and nothing
   audited, when no value differs. One audit entry `event.settings_updated` with
   `{"changed": [...], "bank_fields": [...]}`: the changed setting names (and, when the override changed, the
   bank keys that differ), never values, because the log is append-only. EXECUTE only for `authenticated`.
   Orders arrive in Phase 2: what a later change of the hold time or of the entry options means for orders
   already made is decided there. Tests: `supabase/tests/database/event_settings.test.sql`; `rls.test.sql` now
   uses `capacity` (which no part of 1.10 locks) as the witness for "a manager can edit events".
11. **Event lifecycle** (`20261114130000_event_lifecycle.sql`, step 1.10 Part 2.1). An event's status moves only
   through three functions, each taking just the event id and returning nothing: `publish_event(p_event)`,
   `close_event_sales(p_event)` and `cancel_event(p_event)`. They are thin wrappers around one private
   function, `private.move_event_status(p_event, p_target)`, so the rules live in one place; the private
   function and the pure move table it asks, `private.event_move_outcome(p_from, p_target)`, are not
   executable by the browser. The browser's `UPDATE` grant is revoked on `status`, `slug` and `currency`
   (a column-level revoke, as for decisions 8 to 10): without the status lock a manager could publish with a
   plain `UPDATE` and skip every check, the same reason the `INSERT` grant went in decision 7; nothing in the
   app changes the slug (the link may already be shared) or the currency (the money of every ticket price and
   order) after creation. Only an **owner or a manager of the event's organization** can call them;
   reviewers, door staff, RRPP, strangers, removed members, members of a suspended organization and platform
   admins (they go through the server) are refused. Authority is checked first, through the definer function,
   so an unknown event answers `not allowed` and nobody can probe ids. The move table: draft to published,
   published to sales closed, and draft, published or sales closed to cancelled are the only moves;
   `event_locked` (`55000`) when the status is `ended`, `cancelled` or any status the function does not know
   (the same set `update_event` refuses; it fails closed); `transition_invalid` (`55000`) when the event is
   alive but the move does not lead from there (no way back to draft, no reopening of closed sales);
   a move into the status the event already has (publishing a published event, cancelling a cancelled one)
   is not an error: nothing is written and nothing is audited, so a second click is harmless. Publishing an
   event whose end is already over is refused with `ends_in_past` (`22023`, `ends_at <= now()`), as decided
   in step 1.8 (b); closing sales and cancelling have no date rule. The order of the checks is: not
   authenticated, not allowed, `event_locked`, `transition_invalid`, `ends_in_past`. The functions take the
   organization lock and then the event row lock (`for no key update`, as in decisions 8 to 10), check
   authority again, and decide from the status they read AFTER the locks, so two clicks cannot both win. One
   audit entry per real move: `event.published`, `event.sales_closed` or `event.cancelled`, with
   `{"from": ..., "to": ...}` and nothing else. EXECUTE only for `authenticated`. Decisions: (a) cancel only
   changes the status; voiding tickets and e-mailing buyers is EVT-09 and waits for orders (Phase 2); (b) no
   function sets `ended` and nothing sets it yet; `ended` is final everywhere; (c) no reopen and no
   unpublish; (d) the direct `DELETE` grant and its policy (drafts only) stay: after the status lock a draft
   can only stop being a draft through these functions, nothing in the app deletes events, and a direct delete
   is not audit-logged and leaves the cover files behind, so whoever adds a delete button should add a
   `delete_event` function and then revoke the grant; (e) `listed_publicly` (the agenda, step 5.1), `capacity`
   (EVT-08) and `door_manual_admit` (the door scanner, step 3.5) keep their direct `UPDATE` grant until the
   step that owns them. Ticket types come in step 1.11: publishing cannot require one yet, and that rule goes
   into `publish_event` then. Tests: `supabase/tests/database/event_lifecycle.test.sql` (two clicks at the same
   instant need two connections and are not in it); `events_update.test.sql` and `event_cover_lock.test.sql`
   no longer use a direct update of `status` or `slug` as a witness, and `rls.test.sql` is unchanged (it uses
   `capacity`).
12. **Ticket types** (`20261115120000_ticket_types.sql`, step 1.11 Part 2). A ticket type is added, changed and
   deleted only through three functions: `create_ticket_type(p_event, p_name, p_description, p_price_minor,
   p_quantity)` (returns the new id), `update_ticket_type(p_ticket_type, ...)` and `delete_ticket_type(p_ticket_type)`.
   They cover four fields: name, description, price and quantity (TKT-01, TKT-04); the sale window, the per-order
   limits, the visibility and the perk label are step 1.12's, and `sort_order` and `is_active` are not touched (a new
   type gets the table's defaults for all of them). The browser's `INSERT` and `DELETE` grants on `ticket_types`
   are revoked (the `INSERT` revoke also removes the column-level grants of schema v0, as for events in decision 7)
   and so is its `UPDATE` on exactly `name`, `description`, `price_minor` and `quantity`: without that a manager
   could skip every check below with a plain write. Only an **owner or a manager of the event's organization**
   can call them; reviewers, door staff, RRPP, strangers, removed members, members of a suspended organization and
   platform admins (they go through the server) are refused. Authority is checked first, through the definer
   function, so an unknown event or ticket type answers `not allowed` and nobody can probe ids (which also means
   deleting a type that is already gone says `not allowed`: the page should read that as a stale page). Draft,
   published and sales-closed events can be changed; `ended`, `cancelled` and any status the function does not know
   are `event_locked` (`55000`, the same set as decisions 8 and 10; it fails closed), checked right after
   authority and again after the locks. Values: name 1 to 80 characters, stored trimmed with whitespace and control
   characters collapsed (`private.clean_one_line`, the SQL twin of `cleanOneLine`), unique per event ignoring
   capitals (the unique index `ticket_types_event_name_key` on `(event_id, lower(name))`; `name_taken`, `23505`);
   description null or at most 300 characters (a blank one is null); price 0 to 10,000,000,000 minor units, per
   entry and in the event's currency (0 is a free ticket); quantity 0 to 100,000 entries; at most 30 types per event
   (`too_many_ticket_types`, `54000`, counted under the event lock); each failure has its own message
   (`name_invalid`, `description_invalid`, `price_invalid`, `quantity_invalid`, `22023`). TKT-04: the quantity can
   never drop below **committed** = the entries (`order_items.quantity`) of the type in orders `pending_payment`,
   `proof_submitted`, `approved` or `rejected` (`expired` and `voided` release theirs), written once as
   `private.ticket_type_committed(p_ticket_type)` (not executable by the browser) for step 2.1 to reuse and refine;
   `quantity_below_sold` (`55000`) is raised only when the quantity CHANGES, equal to committed is fine (that is how a
   type with orders is stopped), and committed is counted after the type's row lock. A type that an order line or a
   ticket points at cannot be deleted (`ticket_type_in_use`, `23503`; the `RESTRICT` foreign keys are the referee
   under concurrency and their violation is turned into the same message). The order of the checks is: not
   authenticated, not allowed, `event_locked`, name, description, price, quantity, then (create) the count and the
   name, (update) `quantity_below_sold` and the name, (delete) in use. The functions take the organization lock, the
   event row lock and (update, delete) the ticket type row lock, all `for no key update` and in that order, check
   authority and status again, and decide from what they read after the locks. Step 2.1 must lock the ticket type
   row too (`for update` or `for no key update`) while it reserves stock: a foreign key check alone takes only
   `for key share`, which does not conflict. Saving the values a type already has writes nothing and logs nothing
   (compared after cleaning). One audit entry per real change, entity `ticket_type`: `ticket_type.created` and
   `ticket_type.deleted` with `{"event_id", "ticket_type_id"}`, `ticket_type.updated` with `{"changed": [...]}` (the
   names among `name`, `description`, `price_minor`, `quantity`); ids and field names only, never values, because
   the log is append-only. EXECUTE only for `authenticated`. Decisions: (a) `p_price_minor` and `p_quantity` are
   `bigint`, so a huge quantity reaches the function and is refused with `quantity_invalid`; (b) the committed rule
   does not look at `orders.expires_at`: a rejected order past its hold counts until the expiry job (step 2.8) moves
   it to `expired`; (c) the `UPDATE` grant on `sale_starts_at`, `sale_ends_at`, `min_per_order`, `max_per_order`,
   `visibility`, `perk_label`, `sort_order` and `is_active` stayed until step 1.12 Part 2.1
   (`20261116120000_ticket_type_options.sql`), which revoked it and dropped the `UPDATE` policy: those columns now
   change only through `set_ticket_type_options` (Part 2.1) and `set_ticket_type_active` and `move_ticket_type`
   (Part 2.2, `20261116130000_ticket_type_active_move.sql`), and `create_ticket_type` gives a new type the last `sort_order`; (d) deleting a draft event
   directly still removes its ticket types (the cascade runs as the table owner, not as the caller). Whether
   `publish_event` should refuse an event with no ticket type on sale is an open question (requirements.md §0), its
   own small change before step 1.14. Tests: `supabase/tests/database/ticket_types.test.sql` (two calls at the same
   instant need two connections and are not in it); `rls.test.sql` inserts its ticket types as the postgres role and
   only reads them, so it is unchanged.
13. **Order state machine and stock reservation** are not in this migration. They arrive in
    Phase 2 as a server transaction that locks the ticket type row
    (`select ... for update`) and counts entries held by orders in
    `pending_payment`, `proof_submitted`, `rejected` (while the hold is active) and `approved`.
14. **The e-mail delivery log and the organizer address list** (`20261123120000_log_email.sql`, step 2.7).
    Schema v0 already created `public.email_log` (event_id, order_id, type, provider_id, status,
    error; read policy: owner, manager, admin) but gave it no writer; this migration gives it the
    only one the app uses: `public.log_email(p_event, p_order, p_type, p_status, p_provider_id,
    p_error)`, EXECUTE for `service_role` ONLY (revoked from public, anon and authenticated),
    security definer like `attach_payment_proof` — the caller is the app's secret-key client, there
    is no auth.uid() to check. The same door grants the log nothing else: no update, no delete,
    because the table becomes APPEND-ONLY (the same `private.forbid_change()` triggers the audit
    log has had since schema v0, row/statement for update/delete/truncate) — a delivery that never
    happened is a lie nobody can erase, and the future bounce webhook (DLV-04) will write its own
    rows, never rewrite one. The words it accepts are pinned: type in `tickets`, `order_links`,
    `rejection`, `proof_notice` (one word per door, the words `email-log.ts` knows) and status in
    `sent`, `failed`, `skipped` — `bounced`/`complained` wait for the webhook; provider id null or
    1..200 trimmed, error null or 1..500 trimmed (NEVER the buyer's address: the log is
    append-only and could never erase it); a given order must exist, and a given event must be the
    order's own (a log row cannot point at another event's team). Returns `{id}`; no audit entry,
    because the e-mail log IS the e-mail trail, the way audit_log is for people and money.
    `public.list_organizer_emails(p_event)` reads the e-mail addresses of the event's
    organization's ACTIVE owners and managers from `auth.users` (PostgREST cannot expose that
    table; `list_team_members` is the authenticated door when a page needs the list — this one is
    the server's), owners first then alphabetical, at most 10, EXECUTE for `service_role` only,
    and an unknown event answers an empty list, not an error. Its one caller is ORD-14's
    proof-notice e-mail. Tests: `supabase/tests/database/log_email.test.sql` (28 checks) and the
    drift pinner `src/lib/email-log-sql.test.ts`.
