-- Ticket type options (step 1.12, Part 2.1): the OPTIONS side of the database.
--
-- What this migration does
--   1. set_ticket_type_options(...): the one way to change the sale window, min/max per order, visibility and
--      perk label of a ticket type (TKT-01, TKT-02, TKT-03).
--   2. create or replace create_ticket_type (same signature, same body) except that a new type takes the LAST
--      place: sort_order = coalesce(max(sort_order), 0) + 1, counted under the event lock the function holds.
--   3. Revokes the browser's direct UPDATE of the eight columns sale_starts_at, sale_ends_at, min_per_order,
--      max_per_order, visibility, perk_label, sort_order and is_active, and drops the UPDATE policy of
--      ticket_types, because no updatable column is left.
--
-- This REPLACES decisions (d) and (e) of 20261115120000_ticket_types.sql: (d) said new types get sort_order 0
-- and (e) said the browser keeps its direct UPDATE of these columns until step 1.12. The old migration file is
-- not edited. The next migration (Part 2.2, 20261116130000_ticket_type_active_move.sql) adds
-- set_ticket_type_active and move_ticket_type.
--
-- Spec: the header of src/lib/ticket-type-options.ts (messages, SQLSTATEs and order of the checks).
--
-- Decisions of the 1.12 plan that concern the database (see requirements.md §0, step 1.12)
--   (a) Scope: this STORES and EDITS; nothing is enforced at buy time (step 2.1 of the plan, Phase 2, reads the
--       columns under the ticket type row lock). Tickets already sold must keep scanning after a type is hidden
--       or its window ends, so nothing in Phase 3 may filter on these columns.
--   (b) The hole of decision (e) of the 1.11 migration is closed here. Before this, a manager could hide a type
--       or move its window on an ended event, and nothing was audit-logged. After it only functions change a
--       ticket type, each with the owner or manager check and the locked-event check. Nothing in src/ writes
--       these columns (checked with grep), so the revoke breaks no code.
--       CONSEQUENCE until Part 2.2 is applied: nothing can change is_active or sort_order (there is no function
--       for them yet). That breaks nothing: no page does before step 1.12 Part 4.2.
--   (c) set_ticket_type_options takes the whole set of six values plus the ticket type id (seven arguments);
--       null means no limit (window, max) or none (label). Compared value by value; nothing written and no audit
--       entry when nothing differs. update_ticket_type is NOT touched.
--   (d) Sale window: instants (timestamptz). Either side may be alone; when both are set the end must be after
--       the start. It does NOT have to end before the event ends, and either side may be in the past, in draft,
--       published and sales_closed alike. infinity and -infinity are refused.
--   (e) Min per order: not null, whole number 1 to 100,000 (the function does not turn a null into 1: the
--       helper sends 1 for an empty field). Max: null, or min to 100,000, also when only the min is the value
--       being changed. Neither is compared with the quantity.
--   (f) Visibility: p_visibility is TEXT, tested against public, link_only and rrpp_only and only then cast, so
--       an unknown word raises visibility_invalid (22023) and not 22P02 from the enum.
--   (g) Perk label: null, or 1 to 40 characters once cleaned with private.clean_one_line (trimmed, inner
--       whitespace collapsed); blank means null; too long is perk_label_invalid, never cut. Stored cleaned.
--   (i) A new type is always last: coalesce(max(sort_order), 0) + 1 under the event lock, also while old types
--       still tie at 0 (1.11 left every type at 0).
--
-- Rules of set_ticket_type_options (the same as 1.11)
--   security definer, called by RPC with the signed-in client; owner or manager of the EVENT'S organization
--   (platform admins keep going through the server); only draft, published and sales_closed (the statuses of
--   canChangeTicketTypes; anything else is event_locked); authority and status checked before anything else and
--   again after the locks; locks in this order: organization, event, ticket type (all `for no key update`); an
--   unknown ticket type answers `not allowed` so nobody can probe ids (ticket_type_not_found is only left for the
--   row disappearing between the first check and the lock); the audit entry holds ids and field NAMES only.
--
-- Order of the checks (the first problem is the one reported)
--   not authenticated [28000] · not allowed [42501] · event_locked [55000] ·
--   sale_window_invalid, min_per_order_invalid, max_per_order_invalid, visibility_invalid, perk_label_invalid
--   [22023] (in the order of the form: window, min, max, visibility, perk label) · ticket_type_not_found [P0002]
--   After the locks: not allowed again, event_locked again.
--
-- The table's two checks that name two columns get names here so the app can tell them apart (the mapper
-- already knows both): ticket_types_sale_window_check and ticket_types_max_per_order_check. They can only fire if
-- a function is bypassed.
--
-- Audit: ticket_type.updated with {"changed": [...field names...]}. Never values.
--
-- Grants
--   Revoked from `authenticated`: UPDATE on exactly the eight columns above. After this the browser can only
--   read ticket types; every change goes through the functions (create, update, delete, options, and in Part 2.2
--   active and move). The trigger ticket_types_updated keeps setting updated_at (the functions are definer).

-- ---------------------------------------------------------------------------
-- Names for the table's two multi-column checks (Postgres named them itself; see the header).
-- ---------------------------------------------------------------------------
do $$
declare
  v_name text;
begin
  -- The window check: mentions both sale_ends_at and sale_starts_at.
  select c.conname into v_name
    from pg_constraint c
   where c.conrelid = 'public.ticket_types'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%sale_ends_at%' and pg_get_constraintdef(c.oid) like '%sale_starts_at%';
  if v_name is not null and v_name <> 'ticket_types_sale_window_check' then
    execute format('alter table public.ticket_types rename constraint %I to ticket_types_sale_window_check', v_name);
  end if;

  -- Max against min.
  select c.conname into v_name
    from pg_constraint c
   where c.conrelid = 'public.ticket_types'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%max_per_order%' and pg_get_constraintdef(c.oid) like '%min_per_order%';
  if v_name is not null and v_name <> 'ticket_types_max_per_order_check' then
    execute format('alter table public.ticket_types rename constraint %I to ticket_types_max_per_order_check', v_name);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- create_ticket_type: unchanged except the last place for sort_order (decision (i)).
-- ---------------------------------------------------------------------------
create or replace function public.create_ticket_type(
  p_event uuid,
  p_name text,
  p_description text,
  p_price_minor bigint,
  p_quantity bigint
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_name text := private.clean_one_line(p_name);
  v_description text := nullif(private.clean_one_line(p_description), '');
  v_org uuid;
  v_status public.event_status;
  v_locked public.events%rowtype;
  v_id uuid;
  v_constraint text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock. The event is read here, through
  -- this definer function, so an unknown event and a foreign one both answer "not allowed".
  select e.org_id, e.status into v_org, v_status from public.events e where e.id = p_event;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- An event that cannot be changed at all outranks bad values. Fails closed on an unknown status.
  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  if v_name is null or length(v_name) not between 1 and 80 then
    raise exception 'name_invalid' using errcode = '22023';
  end if;
  if length(v_description) > 300 then
    raise exception 'description_invalid' using errcode = '22023';
  end if;
  if p_price_minor is null or p_price_minor not between 0 and 10000000000 then
    raise exception 'price_invalid' using errcode = '22023';
  end if;
  if p_quantity is null or p_quantity not between 0 and 100000 then
    raise exception 'quantity_invalid' using errcode = '22023';
  end if;

  -- One team, settings or event change at a time per organization, then the event row itself.
  perform 1 from public.organizations o where o.id = v_org for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  select * into v_locked from public.events e where e.id = p_event for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  -- Authority and status again, now that the locks are ours (a removal, a suspension or a status change
  -- may have committed meanwhile). An event that changed organization fails closed as well.
  if v_locked.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_locked.status is null or v_locked.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- Counted under the event lock, so two creates cannot both take the last place. 30 = TICKET_TYPES_MAX_PER_EVENT.
  if (select count(*) from public.ticket_types tt where tt.event_id = p_event) >= 30 then
    raise exception 'too_many_ticket_types' using errcode = '54000';
  end if;

  -- The friendly check; the unique index is the referee if it is ever bypassed.
  if exists (
    select 1 from public.ticket_types tt where tt.event_id = p_event and lower(tt.name) = lower(v_name)
  ) then
    raise exception 'name_taken' using errcode = '23505';
  end if;

  begin
    -- Only these columns: every other one gets the table's default (public, minimum 1 per order, no maximum,
    -- no window, no label, active). sort_order is the last place: also while old types still tie at 0, because
    -- the maximum is taken, not the count. Counted under the event lock held above.
    insert into public.ticket_types (event_id, name, description, price_minor, quantity, sort_order)
    values (
      p_event, v_name, v_description, p_price_minor, p_quantity::integer,
      (select coalesce(max(tt.sort_order), 0) + 1 from public.ticket_types tt where tt.event_id = p_event)
    )
    returning id into v_id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'ticket_types_event_name_key' then
      raise exception 'name_taken' using errcode = '23505';
    end if;
    raise;                                -- any other unique index is not the name: do not mislabel it
  end;

  -- Ids only: the log is append-only, so nothing else goes in it.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, p_event, 'ticket_type.created', 'ticket_type', v_id,
          jsonb_build_object('event_id', p_event, 'ticket_type_id', v_id));

  return v_id;
end $$;

revoke execute on function public.create_ticket_type(uuid, text, text, bigint, bigint) from public, anon;
grant execute on function public.create_ticket_type(uuid, text, text, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- set_ticket_type_options: the sale window, min/max per order, visibility and perk label, all at once.
-- ---------------------------------------------------------------------------
create function public.set_ticket_type_options(
  p_ticket_type uuid,
  p_sale_starts_at timestamptz,
  p_sale_ends_at timestamptz,
  p_min_per_order bigint,
  p_max_per_order bigint,
  p_visibility text,
  p_perk_label text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_label text := nullif(private.clean_one_line(p_perk_label), '');
  v_event uuid;
  v_org uuid;
  v_status public.event_status;
  v_locked public.events%rowtype;
  v_old public.ticket_types%rowtype;
  v_visibility public.ticket_visibility;
  v_changed text[] := '{}';
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock. The ticket type and its event are
  -- read here, through this definer function, so an unknown ticket type and a foreign one both answer
  -- "not allowed".
  select tt.event_id, e.org_id, e.status into v_event, v_org, v_status
    from public.ticket_types tt
    join public.events e on e.id = tt.event_id
   where tt.id = p_ticket_type;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- An event that cannot be changed at all outranks bad values. Fails closed on an unknown status.
  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- The values, in the order of the form: window, min, max, visibility, perk label.
  if (p_sale_starts_at is not null and not isfinite(p_sale_starts_at))
     or (p_sale_ends_at is not null and not isfinite(p_sale_ends_at))
     or (p_sale_starts_at is not null and p_sale_ends_at is not null and p_sale_ends_at <= p_sale_starts_at) then
    raise exception 'sale_window_invalid' using errcode = '22023';
  end if;
  if p_min_per_order is null or p_min_per_order not between 1 and 100000 then
    raise exception 'min_per_order_invalid' using errcode = '22023';
  end if;
  if p_max_per_order is not null and p_max_per_order not between p_min_per_order and 100000 then
    raise exception 'max_per_order_invalid' using errcode = '22023';
  end if;
  if p_visibility is null or p_visibility not in ('public', 'link_only', 'rrpp_only') then
    raise exception 'visibility_invalid' using errcode = '22023';
  end if;
  if length(v_label) > 40 then
    raise exception 'perk_label_invalid' using errcode = '22023';
  end if;
  v_visibility := p_visibility::public.ticket_visibility;

  -- One team, settings or event change at a time per organization, then the event, then the ticket type.
  perform 1 from public.organizations o where o.id = v_org for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;
  select * into v_locked from public.events e where e.id = v_event for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;
  select * into v_old from public.ticket_types tt where tt.id = p_ticket_type for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;

  -- Authority and status again, now that the locks are ours (a removal, a suspension or a status change
  -- may have committed meanwhile). An event that changed organization fails closed as well.
  if v_locked.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_locked.status is null or v_locked.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- What really changes, value by value (instants as instants, the label after cleaning).
  if p_sale_starts_at is distinct from v_old.sale_starts_at then
    v_changed := array_append(v_changed, 'sale_starts_at');
  end if;
  if p_sale_ends_at is distinct from v_old.sale_ends_at then
    v_changed := array_append(v_changed, 'sale_ends_at');
  end if;
  if p_min_per_order is distinct from v_old.min_per_order::bigint then
    v_changed := array_append(v_changed, 'min_per_order');
  end if;
  if p_max_per_order is distinct from v_old.max_per_order::bigint then
    v_changed := array_append(v_changed, 'max_per_order');
  end if;
  if v_visibility is distinct from v_old.visibility then
    v_changed := array_append(v_changed, 'visibility');
  end if;
  if v_label is distinct from v_old.perk_label then
    v_changed := array_append(v_changed, 'perk_label');
  end if;

  -- Nothing differs: no write, no audit entry.
  if cardinality(v_changed) = 0 then
    return;
  end if;

  update public.ticket_types tt
     set sale_starts_at = p_sale_starts_at,
         sale_ends_at = p_sale_ends_at,
         min_per_order = p_min_per_order::integer,
         max_per_order = p_max_per_order::integer,
         visibility = v_visibility,
         perk_label = v_label
   where tt.id = p_ticket_type;

  -- Field names only, never values: the log is append-only, so nothing written here can be erased.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'ticket_type.updated', 'ticket_type', p_ticket_type,
          jsonb_build_object('changed', to_jsonb(v_changed)));
end $$;

revoke execute on function public.set_ticket_type_options(uuid, timestamptz, timestamptz, bigint, bigint, text, text) from public, anon;
grant execute on function public.set_ticket_type_options(uuid, timestamptz, timestamptz, bigint, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Close the plain-table path for the eight remaining columns (decision (b)). No updatable column is left,
-- so the UPDATE policy goes too: nothing is left for it to guard. A platform admin or the secret key
-- (service role) are not subject to these grants and still go through the server.
-- ---------------------------------------------------------------------------
revoke update (sale_starts_at, sale_ends_at, min_per_order, max_per_order, visibility, perk_label, sort_order, is_active)
  on public.ticket_types from authenticated;

drop policy if exists "ticket_types: owner, manager, admin update" on public.ticket_types;
