-- Smart Entry: schema v0 + row-level security (roadmap Phase 0, requirements §3.1, §4, §9).
--
-- Strategy in one paragraph (details in docs/rls-strategy.md):
--   * Tenant isolation is by organization. Every row hangs off an event or an organization.
--   * `anon` has NO access to any table. Public pages (event page, agenda, checkout, buyer
--     order pages) are rendered by the Next.js server with the secret (service_role) key.
--   * `authenticated` users read through RLS according to their role in the organization.
--   * Direct writes from the browser are limited to plain CRUD (organization settings,
--     events, ticket types, team, alert acknowledgements). Everything that changes order,
--     ticket or scan state, or needs the signing key, is written by the server.
--   * Money is integer minor units (PYG has no decimals, so price_minor = whole guaranies).

-- ---------------------------------------------------------------------------
-- Helper schema (not exposed through the API: config.toml exposes only `public`)
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.org_role as enum ('owner', 'manager', 'payment_reviewer', 'door_staff', 'rrpp');
create type public.event_status as enum ('draft', 'published', 'sales_closed', 'ended', 'cancelled');
create type public.ticket_visibility as enum ('public', 'link_only', 'rrpp_only');
create type public.order_status as enum
  ('pending_payment', 'proof_submitted', 'approved', 'rejected', 'expired', 'voided');
create type public.order_source as enum ('buyer', 'comp', 'cash');
create type public.delivery_mode as enum ('separate', 'group');
create type public.recipient_names_mode as enum ('off', 'optional', 'required');
create type public.ticket_status as enum ('issued', 'voided');
create type public.scan_result as enum ('admitted', 'rejected', 'cancelled', 'manual_admitted');
create type public.scan_reject_reason as enum ('invalid', 'forged', 'wrong_event', 'voided', 'all_used');
create type public.alert_status as enum ('open', 'acknowledged', 'resolved');
create type public.key_status as enum ('active', 'retired', 'revoked');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 60),
  -- Shown to buyers at checkout by design (EVT-06). Not a secret.
  bank_details jsonb not null default '{}'::jsonb,
  default_currency char(3) not null default 'PYG' check (default_currency = upper(default_currency)),
  accent_color text check (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  suspended_at timestamptz,            -- AUTH-07, set by the platform admin through the server
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.org_role not null,
  -- false = removed from the team but kept, so orders and scans keep their attribution
  active boolean not null default true,
  rrpp_code text check (rrpp_code = upper(rrpp_code) and rrpp_code ~ '^[A-Z0-9]{4,16}$'),
  commission_rule jsonb,
  created_at timestamptz not null default now(),
  unique (org_id, user_id),
  check (rrpp_code is null or role = 'rrpp')
);
create unique index memberships_rrpp_code_key on public.memberships (org_id, rrpp_code)
  where rrpp_code is not null;
create index memberships_user_idx on public.memberships (user_id);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 80),
  title text not null check (length(title) between 2 and 140),
  description text,
  cover_image_path text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null default 'America/Asuncion',
  venue_name text,
  address text,
  map_url text,
  category text,
  city text,
  status public.event_status not null default 'draft',
  -- Agenda (AGD): organizer opt-in, platform admin can override
  listed_publicly boolean not null default false,
  unlisted_by_admin_at timestamptz,
  currency char(3) not null default 'PYG' check (currency = upper(currency)),
  -- Event settings (EVT-05, EVT-06, EVT-08, EVT-10)
  hold_minutes integer not null default 1440 check (hold_minutes > 0),
  proof_required boolean not null default true,
  max_entries_per_order integer not null default 10 check (max_entries_per_order > 0),
  allow_separate boolean not null default true,
  allow_group boolean not null default true,
  recipient_names public.recipient_names_mode not null default 'optional',
  bank_details_override jsonb,
  capacity integer check (capacity is null or capacity > 0),
  door_manual_admit boolean not null default false,   -- matrix footnote: manual admit for Door Staff
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (allow_separate or allow_group)
);
create index events_org_idx on public.events (org_id);
create index events_agenda_idx on public.events (starts_at)
  where listed_publicly and status = 'published';

-- Door staff are assigned to specific events (and optionally a default gate).
create table public.event_assignments (
  event_id uuid not null references public.events (id) on delete cascade,
  membership_id uuid not null references public.memberships (id) on delete cascade,
  gate text,
  primary key (event_id, membership_id)
);
create index event_assignments_membership_idx on public.event_assignments (membership_id);

create table public.ticket_types (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  description text,
  price_minor bigint not null check (price_minor >= 0),      -- per entry (person), TKT-01
  quantity integer not null check (quantity >= 0),           -- entries, not QR codes (D11)
  sale_starts_at timestamptz,
  sale_ends_at timestamptz,
  min_per_order integer not null default 1 check (min_per_order >= 1),
  max_per_order integer check (max_per_order is null or max_per_order >= min_per_order),
  visibility public.ticket_visibility not null default 'public',
  perk_label text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, event_id),
  check (sale_ends_at is null or sale_starts_at is null or sale_ends_at > sale_starts_at)
);
create index ticket_types_event_idx on public.ticket_types (event_id);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete restrict,
  reference text not null check (length(reference) between 4 and 16 and reference = upper(reference)),
  buyer_name text not null,
  buyer_email text not null check (buyer_email = lower(buyer_email)),
  buyer_phone text not null,
  buyer_id_number text,
  status public.order_status not null default 'pending_payment',
  source public.order_source not null default 'buyer',
  total_minor bigint not null check (total_minor >= 0),
  currency char(3) not null check (currency = upper(currency)),
  -- restrict: an RRPP with orders is deactivated (memberships.active), never deleted
  rrpp_membership_id uuid references public.memberships (id) on delete restrict,
  expires_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, reference),
  unique (id, event_id)
);
create index orders_event_status_idx on public.orders (event_id, status);
create index orders_expiry_idx on public.orders (expires_at)
  where status in ('pending_payment', 'rejected');
create index orders_rrpp_idx on public.orders (rrpp_membership_id) where rrpp_membership_id is not null;
create index orders_buyer_email_idx on public.orders (event_id, buyer_email);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  event_id uuid not null,
  ticket_type_id uuid not null,
  quantity integer not null check (quantity > 0),            -- entries (people)
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  delivery_mode public.delivery_mode not null default 'separate',
  holder_names text[] not null default '{}',
  unique (id, event_id),
  foreign key (order_id, event_id) references public.orders (id, event_id) on delete cascade,
  foreign key (ticket_type_id, event_id) references public.ticket_types (id, event_id) on delete restrict,
  check (cardinality(holder_names) <= case when delivery_mode = 'group' then 1 else quantity end)
);
create index order_items_order_idx on public.order_items (order_id);
create index order_items_type_idx on public.order_items (ticket_type_id);

create table public.payment_proofs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  event_id uuid not null,
  storage_path text not null,
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),   -- sha-256, duplicate warning (ORD-15)
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  uploaded_at timestamptz not null default now(),
  foreign key (order_id, event_id) references public.orders (id, event_id) on delete cascade
);
create index payment_proofs_order_idx on public.payment_proofs (order_id);
create index payment_proofs_hash_idx on public.payment_proofs (file_hash);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  order_item_id uuid not null,
  event_id uuid not null,
  ticket_type_id uuid not null,
  holder_name text not null,
  entries integer not null default 1 check (entries between 1 and 10000),  -- allowance, signed into the QR
  entries_used integer not null default 0 check (entries_used >= 0),       -- maintained on sync; may exceed entries (over-limit)
  over_limit boolean not null default false,
  status public.ticket_status not null default 'issued',
  kid smallint not null check (kid between 1 and 255),                    -- key that signed this ticket
  issued_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text,
  unique (id, event_id),
  foreign key (order_id, event_id) references public.orders (id, event_id) on delete restrict,
  foreign key (order_item_id, event_id) references public.order_items (id, event_id) on delete restrict,
  foreign key (ticket_type_id, event_id) references public.ticket_types (id, event_id) on delete restrict,
  check ((status = 'voided') = (voided_at is not null))
);
-- Display states: issued + entries_used = 0 -> "issued"; 0 < used < entries -> "partially used";
-- used >= entries -> "used". They are derived, never stored (requirements §4.3).
create index tickets_order_idx on public.tickets (order_id);
create index tickets_event_idx on public.tickets (event_id);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  label text,
  gate text,
  last_sync_at timestamptz,
  pending_scans integer not null default 0 check (pending_scans >= 0),   -- as last reported by the device
  created_at timestamptz not null default now(),
  unique (id, event_id)
);
create index devices_event_idx on public.devices (event_id);

-- id is the client-generated UUID, which makes sync idempotent (SCN-08).
-- No unique-per-ticket constraint: entries are summed per ticket (requirements §6.4).
create table public.scan_events (
  id uuid primary key,
  event_id uuid not null references public.events (id) on delete restrict,
  ticket_id uuid,                                    -- null for reads that match no ticket (forged, malformed)
  device_id uuid,
  staff_user_id uuid references auth.users (id) on delete set null,
  gate text,
  scanned_at timestamptz not null,                   -- device clock
  received_at timestamptz not null default now(),    -- server clock
  result public.scan_result not null,
  reject_reason public.scan_reject_reason,
  entries integer not null default 0 check (entries >= 0),
  synced_offline boolean not null default false,
  over_limit boolean not null default false,
  foreign key (ticket_id, event_id) references public.tickets (id, event_id) on delete restrict,
  foreign key (device_id, event_id) references public.devices (id, event_id) on delete set null (device_id),
  check ((result = 'rejected') = (reject_reason is not null)),
  check (entries = 0 or result in ('admitted', 'manual_admitted'))
);
create index scan_events_ticket_idx on public.scan_events (ticket_id) where ticket_id is not null;
create index scan_events_event_time_idx on public.scan_events (event_id, scanned_at desc);
create index scan_events_staff_idx on public.scan_events (staff_user_id);

create table public.over_admission_alerts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  ticket_id uuid not null,
  entries integer not null check (entries >= 1),             -- allowance
  entries_admitted integer not null,
  excess integer generated always as (entries_admitted - entries) stored,
  status public.alert_status not null default 'open',
  first_detected_at timestamptz not null default now(),
  acknowledged_by uuid references auth.users (id) on delete set null,
  acknowledged_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  note text,
  foreign key (ticket_id, event_id) references public.tickets (id, event_id) on delete restrict,
  check (status = 'open' or note is not null)                -- never closed without a note (RPT-09)
);
-- One live alert per ticket; later syncs update it instead of creating another.
create unique index over_admission_alerts_live_key on public.over_admission_alerts (ticket_id)
  where status in ('open', 'acknowledged');
create index over_admission_alerts_event_idx on public.over_admission_alerts (event_id, status);

-- Public keys only. The private key never enters the database.
create table public.signing_keys (
  kid smallint primary key check (kid between 1 and 255),
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{43}$'),   -- 32 bytes, base64url
  status public.key_status not null default 'active',
  created_at timestamptz not null default now(),
  retired_at timestamptz
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,                                      -- null = system / job
  org_id uuid,
  event_id uuid,
  action text not null,
  entity text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_org_idx on public.audit_log (org_id, created_at desc);
create index audit_log_event_idx on public.audit_log (event_id, created_at desc);

create table public.email_log (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.events (id) on delete set null,
  order_id uuid references public.orders (id) on delete set null,
  type text not null,
  provider_id text,
  status text not null,
  error text,
  created_at timestamptz not null default now()
);
create index email_log_order_idx on public.email_log (order_id);
create index email_log_event_idx on public.email_log (event_id);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger organizations_updated before update on public.organizations
  for each row execute function private.set_updated_at();
create trigger events_updated before update on public.events
  for each row execute function private.set_updated_at();
create trigger ticket_types_updated before update on public.ticket_types
  for each row execute function private.set_updated_at();
create trigger orders_updated before update on public.orders
  for each row execute function private.set_updated_at();

-- An organization can never be left without an owner (unless the organization itself is deleted).
create function private.keep_one_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_loses_owner boolean := false;
begin
  if old.role = 'owner' then
    if tg_op = 'DELETE' then
      v_loses_owner := true;
    else
      v_loses_owner := (new.role <> 'owner' or not new.active);
    end if;
  end if;

  if v_loses_owner
     and not exists (
       select 1 from public.memberships
       where org_id = old.org_id and role = 'owner' and active and id <> old.id
     )
     and exists (select 1 from public.organizations where id = old.org_id)
  then
    raise exception 'organization must keep at least one owner';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

create trigger memberships_keep_one_owner before update or delete on public.memberships
  for each row execute function private.keep_one_owner();

-- The audit log is append-only, even for the server.
create function private.forbid_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;

create trigger audit_log_no_change before update or delete on public.audit_log
  for each row execute function private.forbid_change();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function private.forbid_change();

-- ---------------------------------------------------------------------------
-- Authorization helpers. security definer so they can read memberships without
-- re-entering memberships' own policies. All read auth.uid() from the request JWT.
-- A suspended organization loses all member access (AUTH-07); platform admins keep theirs.
-- ---------------------------------------------------------------------------
create function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = (select auth.uid()))
$$;

create function private.has_org_role(p_org uuid, p_roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.org_id
    where m.org_id = p_org
      and m.user_id = (select auth.uid())
      and m.active
      and o.suspended_at is null
      and m.role::text = any (p_roles)
  )
$$;

create function private.has_event_role(p_event uuid, p_roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.events e
    join public.memberships m on m.org_id = e.org_id
    join public.organizations o on o.id = e.org_id
    where e.id = p_event
      and m.user_id = (select auth.uid())
      and m.active
      and o.suspended_at is null
      and m.role::text = any (p_roles)
  )
$$;

create function private.is_assigned_to_event(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.event_assignments ea
    join public.memberships m on m.id = ea.membership_id
    join public.organizations o on o.id = m.org_id
    where ea.event_id = p_event
      and m.user_id = (select auth.uid())
      and m.role = 'door_staff'
      and m.active
      and o.suspended_at is null
  )
$$;

create function private.owns_membership(p_membership uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_membership is not null and exists (
    select 1 from public.memberships
    where id = p_membership and user_id = (select auth.uid()) and active
  )
$$;

-- Used to make sure a door-staff assignment points at a door-staff member of the event's own org.
create function private.is_door_staff_of_event_org(p_event uuid, p_membership uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.events e
    join public.memberships m on m.org_id = e.org_id
    where e.id = p_event and m.id = p_membership and m.role = 'door_staff' and m.active
  )
$$;

-- ---------------------------------------------------------------------------
-- Privileges. Deny by default, then grant only what the browser may do.
-- Column-level UPDATE grants stop an owner from, for example, un-suspending their organization.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

alter table public.platform_admins enable row level security;
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.events enable row level security;
alter table public.event_assignments enable row level security;
alter table public.ticket_types enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payment_proofs enable row level security;
alter table public.tickets enable row level security;
alter table public.devices enable row level security;
alter table public.scan_events enable row level security;
alter table public.over_admission_alerts enable row level security;
alter table public.signing_keys enable row level security;
alter table public.audit_log enable row level security;
alter table public.email_log enable row level security;

-- platform_admins: no grants, no policies. Only the server (service_role) touches it.

grant select on public.organizations to authenticated;
grant update (name, bank_details, default_currency, accent_color) on public.organizations to authenticated;

grant select, delete on public.memberships to authenticated;
grant update (role, active, rrpp_code, commission_rule) on public.memberships to authenticated;

grant select, insert, delete on public.event_assignments to authenticated;
grant update (gate) on public.event_assignments to authenticated;

grant select, delete on public.events to authenticated;
grant insert (
  org_id, slug, title, description, cover_image_path, starts_at, ends_at, timezone, venue_name, address,
  map_url, category, city, status, listed_publicly, currency, hold_minutes, proof_required,
  max_entries_per_order, allow_separate, allow_group, recipient_names, bank_details_override, capacity,
  door_manual_admit
) on public.events to authenticated;
grant update (
  slug, title, description, cover_image_path, starts_at, ends_at, timezone, venue_name, address,
  map_url, category, city, status, listed_publicly, currency, hold_minutes, proof_required,
  max_entries_per_order, allow_separate, allow_group, recipient_names, bank_details_override, capacity,
  door_manual_admit
) on public.events to authenticated;

grant select, delete on public.ticket_types to authenticated;
grant insert (
  event_id, name, description, price_minor, quantity, sale_starts_at, sale_ends_at, min_per_order,
  max_per_order, visibility, perk_label, sort_order, is_active
) on public.ticket_types to authenticated;
grant update (
  name, description, price_minor, quantity, sale_starts_at, sale_ends_at, min_per_order,
  max_per_order, visibility, perk_label, sort_order, is_active
) on public.ticket_types to authenticated;

-- Read-only from the browser: every state change is made by the server.
grant select on public.orders, public.order_items, public.payment_proofs, public.tickets,
  public.devices, public.scan_events, public.signing_keys, public.audit_log, public.email_log
  to authenticated;

grant select on public.over_admission_alerts to authenticated;
grant update (status, acknowledged_by, acknowledged_at, resolved_by, resolved_at, note)
  on public.over_admission_alerts to authenticated;

-- ---------------------------------------------------------------------------
-- Policies (all `to authenticated`; anon has no grants at all)
-- Role sets: manage = owner+manager; review = owner+manager+payment_reviewer.
-- ---------------------------------------------------------------------------

-- organizations
create policy "organizations: members and admins read" on public.organizations
  for select to authenticated
  using (private.is_platform_admin() or private.has_org_role(id, array['owner','manager','payment_reviewer','door_staff','rrpp']));
create policy "organizations: owner and admin update" on public.organizations
  for update to authenticated
  using (private.is_platform_admin() or private.has_org_role(id, array['owner']))
  with check (private.is_platform_admin() or private.has_org_role(id, array['owner']));

-- memberships (inserts come from the server: invite flow, Phase 1)
create policy "memberships: own row, team managers, admins read" on public.memberships
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.is_platform_admin()
    or private.has_org_role(org_id, array['owner','manager'])
  );
create policy "memberships: owner manages all, manager manages non-owners" on public.memberships
  for update to authenticated
  using (
    private.has_org_role(org_id, array['owner'])
    or (private.has_org_role(org_id, array['manager']) and role <> 'owner')
  )
  with check (
    private.has_org_role(org_id, array['owner'])
    or (private.has_org_role(org_id, array['manager']) and role <> 'owner')
  );
create policy "memberships: owner deletes all, manager deletes non-owners" on public.memberships
  for delete to authenticated
  using (
    private.has_org_role(org_id, array['owner'])
    or (private.has_org_role(org_id, array['manager']) and role <> 'owner')
  );

-- event_assignments
create policy "event_assignments: team managers, admins and the member read" on public.event_assignments
  for select to authenticated
  using (
    private.is_platform_admin()
    or private.has_event_role(event_id, array['owner','manager'])
    or private.owns_membership(membership_id)
  );
create policy "event_assignments: team managers assign door staff" on public.event_assignments
  for insert to authenticated
  with check (
    private.has_event_role(event_id, array['owner','manager'])
    and private.is_door_staff_of_event_org(event_id, membership_id)
  );
create policy "event_assignments: team managers change gate" on public.event_assignments
  for update to authenticated
  using (private.has_event_role(event_id, array['owner','manager']))
  with check (private.has_event_role(event_id, array['owner','manager']));
create policy "event_assignments: team managers unassign" on public.event_assignments
  for delete to authenticated
  using (private.has_event_role(event_id, array['owner','manager']));

-- events
create policy "events: read" on public.events
  for select to authenticated
  using (
    private.is_platform_admin()
    or private.has_org_role(org_id, array['owner','manager','payment_reviewer'])
    or private.is_assigned_to_event(id)
    or (status <> 'draft' and private.has_org_role(org_id, array['rrpp']))
  );
create policy "events: owner, manager, admin create" on public.events
  for insert to authenticated
  with check (private.is_platform_admin() or private.has_org_role(org_id, array['owner','manager']));
create policy "events: owner, manager, admin update" on public.events
  for update to authenticated
  using (private.is_platform_admin() or private.has_org_role(org_id, array['owner','manager']))
  with check (private.is_platform_admin() or private.has_org_role(org_id, array['owner','manager']));
create policy "events: owner, manager delete drafts" on public.events
  for delete to authenticated
  using (status = 'draft' and private.has_org_role(org_id, array['owner','manager']));

-- ticket_types
create policy "ticket_types: read" on public.ticket_types
  for select to authenticated
  using (
    private.is_platform_admin()
    or private.has_event_role(event_id, array['owner','manager','payment_reviewer'])
    or (visibility in ('public','rrpp_only') and private.has_event_role(event_id, array['rrpp']))
  );
create policy "ticket_types: owner, manager, admin create" on public.ticket_types
  for insert to authenticated
  with check (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']));
create policy "ticket_types: owner, manager, admin update" on public.ticket_types
  for update to authenticated
  using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']))
  with check (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']));
create policy "ticket_types: owner, manager, admin delete" on public.ticket_types
  for delete to authenticated
  using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']));

-- orders, items, proofs: reviewers and up. RRPP use the limited views below, never these tables.
create policy "orders: review roles read" on public.orders
  for select to authenticated
  using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager','payment_reviewer']));
create policy "order_items: review roles read" on public.order_items
  for select to authenticated
  using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager','payment_reviewer']));
create policy "payment_proofs: review roles read" on public.payment_proofs
  for select to authenticated
  using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager','payment_reviewer']));

-- tickets, scans, devices, alerts: owner and manager (admin read-only)
create policy "tickets: owner, manager, admin read" on public.tickets
  for select to authenticated
  using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']));
create policy "scan_events: owner, manager, admin read; staff read own" on public.scan_events
  for select to authenticated
  using (
    private.is_platform_admin()
    or private.has_event_role(event_id, array['owner','manager'])
    or staff_user_id = (select auth.uid())
  );
create policy "devices: owner, manager, admin read; owner of device reads" on public.devices
  for select to authenticated
  using (
    private.is_platform_admin()
    or private.has_event_role(event_id, array['owner','manager'])
    or user_id = (select auth.uid())
  );
create policy "alerts: owner, manager, admin read" on public.over_admission_alerts
  for select to authenticated
  using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']));
create policy "alerts: owner, manager acknowledge or resolve" on public.over_admission_alerts
  for update to authenticated
  using (private.has_event_role(event_id, array['owner','manager']))
  with check (
    private.has_event_role(event_id, array['owner','manager'])
    and (acknowledged_by is null or acknowledged_by = (select auth.uid()))
    and (resolved_by is null or resolved_by = (select auth.uid()))
  );

-- signing_keys: public keys, safe to read once signed in
create policy "signing_keys: signed-in users read" on public.signing_keys
  for select to authenticated using (true);

-- audit_log, email_log
create policy "audit_log: owner, manager, admin read" on public.audit_log
  for select to authenticated
  using (private.is_platform_admin() or (org_id is not null and private.has_org_role(org_id, array['owner','manager'])));
create policy "email_log: owner, manager, admin read" on public.email_log
  for select to authenticated
  using (private.is_platform_admin() or (event_id is not null and private.has_event_role(event_id, array['owner','manager'])));

-- ---------------------------------------------------------------------------
-- RRPP views: an RRPP sees their own attributed orders and nothing more (RRPP-03).
-- Deliberately security definer (the default for views): they filter by the caller's own
-- membership and expose no contact details, proofs or other RRPPs' data.
-- ---------------------------------------------------------------------------
create view public.rrpp_orders with (security_invoker = false) as
  select o.id, o.event_id, o.reference, o.buyer_name, o.status, o.total_minor, o.currency, o.created_at
  from public.orders o
  where private.owns_membership(o.rrpp_membership_id);

create view public.rrpp_order_items with (security_invoker = false) as
  select oi.id, oi.order_id, oi.event_id, tt.name as ticket_type, oi.quantity, oi.delivery_mode
  from public.order_items oi
  join public.orders o on o.id = oi.order_id and o.event_id = oi.event_id
  join public.ticket_types tt on tt.id = oi.ticket_type_id and tt.event_id = oi.event_id
  where private.owns_membership(o.rrpp_membership_id);

grant select on public.rrpp_orders, public.rrpp_order_items to authenticated;

-- ---------------------------------------------------------------------------
-- Creating an organization: the caller becomes its owner. There is no insert policy on
-- organizations or memberships, so this is the only way a user can start one.
-- ---------------------------------------------------------------------------
create function public.create_organization(p_name text, p_slug text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  insert into public.organizations (name, slug) values (p_name, p_slug) returning id into v_org;
  insert into public.memberships (org_id, user_id, role) values (v_org, v_user, 'owner');
  return v_org;
end $$;

revoke execute on function public.create_organization(text, text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Payment proof storage (NFR-07): private bucket, objects stored as
-- {event_id}/{order_id}/{file}. Buyers upload through the server; the team reads through
-- short-lived signed URLs, which the same rule authorizes.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create function private.can_read_proof_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_platform_admin()
        or private.has_event_role(split_part(p_name, '/', 1)::uuid, array['owner','manager','payment_reviewer'])
    else false
  end
$$;

create policy "payment-proofs: review roles read" on storage.objects
  for select to authenticated
  using (bucket_id = 'payment-proofs' and private.can_read_proof_object(name));
