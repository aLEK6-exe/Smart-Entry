-- Smart Entry: ticket types (requirements TKT-01, TKT-04, tracker step 1.11 Part 2).
--
-- What this adds
--   * create_ticket_type, update_ticket_type and delete_ticket_type: the checked, audited way to add, change
--     and remove a ticket type. Same pattern as update_event (1.9a), update_event_settings (1.10 Part 1.1) and
--     the lifecycle functions (1.10 Part 2.1): each checks the caller's role itself, takes the locks and
--     writes the audit log. They cover FOUR fields only: name, description, price_minor and quantity. The
--     other columns (sale window, min/max per order, visibility, perk label: step 1.12; sort_order and
--     is_active) are not touched: a new ticket type gets the table's defaults for all of them.
--   * private.ticket_type_committed(p_ticket_type): the entries SOLD + RESERVED of a type (TKT-04), written
--     once here for the quantity rule below and for step 2.1 (stock reservation) to reuse and refine.
--   * private.clean_one_line(p_text): the SQL twin of cleanOneLine in src/lib/org-settings.ts, kept on its own
--     because three fields will need it (name and description now, the perk label in step 1.12).
--   * The unique index ticket_types_event_name_key on (event_id, lower(name)).
--   * The browser loses its direct INSERT and DELETE on ticket_types, and its direct UPDATE on the four
--     columns above (see "Grants" below). Without that a manager could still insert a ticket type with a
--     negative-looking price, a 40th type, or lower a quantity below what is sold, and skip every check here:
--     the same reason the INSERT grant on events went in step 1.8.
--
-- The rules (docs/rls-strategy.md decision 12; src/lib/ticket-types.ts mirrors them and its header is the spec)
--   * Only an owner or a manager of THE EVENT'S organization can call them, as in the permission matrix.
--     Reviewers, door staff, RRPP, strangers, removed members and owners of a suspended organization are
--     refused. Platform admins are refused too: they go through the server with the secret key (1.7 to 1.10).
--   * Authority is checked before anything else. The event (create) or the ticket type and its event
--     (update, delete) are read through these definer functions, so an UNKNOWN id answers "not allowed" just
--     like a foreign one and nobody can probe which ids exist. The two *_not_found messages are only left for
--     the row disappearing between that first check and the locks.
--   * Status: draft, published and sales_closed can be changed; ended, cancelled and any status this file
--     does not know are event_locked (the same set update_event and update_event_settings refuse; it fails
--     closed). event_locked outranks bad values, and it is checked again after the locks.
--   * name: stored trimmed with every run of whitespace and control characters collapsed to one space
--     (private.clean_one_line), 1 to 80 characters (the table's own check says the same), counted in
--     characters. Unique per event ignoring capital letters (name_taken). A null name is name_invalid.
--   * description: the same cleaning (one line), blank means null, at most 300 characters when set
--     (description_invalid; the column itself has no limit).
--   * price_minor: not null, 0 to 10,000,000,000 minor units, PER ENTRY and in the EVENT'S currency (there is
--     no currency column on a ticket type; the event's currency has been locked since 1.10 Part 2.1, so a
--     price can never change currency under its orders). 0 is a free ticket (price_invalid otherwise).
--   * quantity: not null, 0 to 100,000 entries (people, not QR codes: D11; quantity_invalid otherwise).
--   * Count: at most 30 ticket types per event, counted under the event lock, create only
--     (too_many_ticket_types).
--   * TKT-04: the quantity may never drop below committed (quantity_below_sold). Only when the quantity
--     CHANGES: saving the quantity a type already has never raises, even if committed is somehow higher.
--     Equal is fine: lowering to exactly committed is how an organizer stops selling a type that has orders.
--     A price change never alters an existing order, because order_items.unit_price_minor is copied when the
--     order is made (nothing to do here; Phase 2 must keep copying it).
--   * Deleting: only a type that no order line and no ticket points at (ticket_type_in_use). The foreign keys
--     order_items_ticket_type_id_event_id_fkey and tickets_ticket_type_id_event_id_fkey are ON DELETE
--     RESTRICT and say the same; they are the real referee under concurrency (see "Concurrency").
--   * The checks run in this order and the first problem is the one reported:
--       create  not authenticated, not allowed, event_locked, name, description, price, quantity,
--               [locks, authority and status again,] too_many_ticket_types, name_taken
--       update  not authenticated, not allowed, event_locked, name, description, price, quantity,
--               [locks, authority and status again,] quantity_below_sold, name_taken
--       delete  not authenticated, not allowed, event_locked, [locks, authority and status again,]
--               ticket_type_in_use
--     Authority outranks the status, and the status outranks the values.
--
-- What changed, and the audit entries (entity 'ticket_type')
--   * Saving a ticket type with exactly the values it already has is NOT an error: nothing is written (no
--     UPDATE, so the trigger ticket_types_updated does not run either) and there is no audit entry. Compared
--     value by value AFTER cleaning, so a form that only differs in spacing counts as unchanged.
--   * ticket_type.created: event_id = the event, entity_id = the new id, metadata {"event_id", "ticket_type_id"}.
--   * ticket_type.updated: event_id, entity_id = the ticket type, metadata {"changed": [...]} with the names of
--     the fields that differ, in the order name, description, price_minor, quantity. Never values.
--   * ticket_type.deleted: event_id, entity_id = the deleted id, metadata {"event_id", "ticket_type_id"}: the
--     row is gone, so the id is all that is left to find it by. Never the name, the price or the quantity.
--   The log is append-only, so nothing written here can be erased: ids and field names only. Every entry also
--   carries actor_id (the caller) and org_id (the event's organization).
--
-- Concurrency: every function locks the organization row (FOR NO KEY UPDATE, the lock create_event and the
-- team, settings, edit and lifecycle functions take), then the EVENT row (FOR NO KEY UPDATE), and update and
-- delete then lock the TICKET TYPE row (FOR NO KEY UPDATE), in that order. After the locks they check
-- authority and status AGAIN (a removal, a suspension or a status change may have committed meanwhile) and
-- decide from what they read after the locks. So:
--   * two creates in one event cannot both take the 30th place or the same name (the event lock serialises
--     them); the unique index is the real referee for the name and a unique violation of
--     ticket_types_event_name_key becomes name_taken, any other unique violation is raised again untouched;
--   * a quantity is never lowered while an order is being placed IF step 2.1 takes the ticket type row lock
--     (FOR UPDATE or FOR NO KEY UPDATE; decision 12 of rls-strategy.md already says it will) while it reserves
--     stock: committed is counted after our lock, so it is the number step 2.1 left behind. A plain
--     FOR KEY SHARE (what a foreign key check takes) does NOT conflict with FOR NO KEY UPDATE, which is why
--     step 2.1 must lock explicitly and not rely on the foreign key;
--   * a delete racing an order that is just being placed is stopped by the foreign key (RESTRICT): the
--     function turns that foreign_key_violation into ticket_type_in_use as well.
--
-- Decisions written down here (step 1.11 Part 2 asked for them)
--   (a) Parameter types. p_price_minor and p_quantity are bigint (the app sends whole numbers; the column
--       quantity is integer and is written as p_quantity::integer only after the range check). A quantity
--       above 2,147,483,647 would otherwise fail in the call itself with an out-of-range error before the
--       function could say quantity_invalid.
--   (b) not allowed answers an unknown ticket type, so deleting a type that is already gone (a second click,
--       a second tab) says "not allowed" (42501) and not ticket_type_not_found: the first authority check
--       cannot tell "gone" from "foreign" and must not. The page (Part 4) should treat a not_allowed after a
--       delete or an edit as "this page may be stale" and offer Refresh, as the team page does.
--   (c) committed (TKT-04), as proposed in the header of ticket-types.ts: the sum of order_items.quantity of
--       the type over orders in pending_payment, proof_submitted, approved or rejected. A rejected order can
--       still be paid again until its hold elapses, so it still holds its stock; expired and voided orders
--       release theirs. It does not look at orders.expires_at: a rejected order past its hold counts until the
--       expiry job (step 2.8) moves it to expired. Step 2.1 may refine this; the function is the one place.
--       There are no orders before Phase 2, so until then it is 0 and quantity_below_sold cannot fire.
--   (d) new types get sort_order = 0 (the column default), so the page's order (sort_order, then created_at)
--       is creation order until step 1.12 adds reordering.
--   (e) The browser keeps its direct UPDATE grant on sale_starts_at, sale_ends_at, min_per_order,
--       max_per_order, visibility, perk_label, sort_order and is_active (and the RLS policies that go with
--       it) until step 1.12 builds their function. 1.12 owns them. Until then a direct UPDATE of those
--       columns skips any status check (an owner can still hide a type on an ended event); that is the
--       same position the settings columns were in before 1.10 and is closed by 1.12.
--   (f) Deleting an event (its direct DELETE grant stays, drafts only, see decision (d) of 1.10 Part 2.1)
--       still removes its ticket types: ticket_types.event_id is ON DELETE CASCADE, and a cascade runs as the
--       table owner, not as the caller, so the revoked DELETE grant does not matter. Such a delete is not
--       audit-logged (as before).
--   (g) The unique index can only be created if the table holds no two types with the same lower(name) in one
--       event. Nothing in the app could create a ticket type before this step, so a development database
--       should be clean; if `supabase db reset` ever fails here on an old hand-made database, rename the
--       duplicates first.
--   (h) The functions are security definer, so the revokes do not affect them. A platform admin or the secret
--       key (service role) can still write ticket_types directly: they are not subject to column grants of
--       `authenticated` and go through the server.
--
-- Not covered (and why): orders and tickets that point at a ticket type (Phase 2); EVT-08, the capacity of
-- the whole event across types; sale window, limits per order, visibility and perk label (1.12); showing types
-- on the public page (1.14); whether publish_event should refuse an event with no ticket type on sale (an open
-- question in requirements.md §0, its own small change before 1.14, not this migration).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapTicketTypeError):
--   not authenticated [28000] · not allowed [42501] · event_locked, quantity_below_sold [55000]
--   name_invalid, description_invalid, price_invalid, quantity_invalid [22023]
--   too_many_ticket_types [54000] · name_taken [23505] · ticket_type_in_use [23503]
--   event_not_found, ticket_type_not_found [P0002]
-- The two *_not_found messages cannot normally be reached (see "The rules"): they are only left for a row
-- disappearing between the first authority check and the locks.
--
-- Grants
--   Revoked from `authenticated`: INSERT and DELETE on the table (the INSERT revoke also removes the column-level
--   INSERT grants of schema v0, as it did for events in step 1.8) and UPDATE on exactly name, description,
--   price_minor and quantity. SELECT is untouched. See (e) for the columns that keep their UPDATE.

-- ---------------------------------------------------------------------------
-- private.clean_one_line: one line of text. Every run of whitespace or control characters becomes a single
-- space, then the ends are trimmed. The SQL twin of cleanOneLine (src/lib/org-settings.ts): control characters
-- U+0001 to U+001F and U+007F to U+009F, and the whitespace JavaScript's \s knows (including no-break space,
-- the Unicode spaces and the byte order mark), because Postgres's own [[:space:]] depends on the locale and
-- would leave a no-break space alone. Pure; null stays null (the caller decides what null means).
-- ---------------------------------------------------------------------------
create function private.clean_one_line(p_text text) returns text
language sql immutable set search_path = '' as $$
  select btrim(
    regexp_replace(
      p_text,
      E'[\\s\\x01-\\x1f\\x7f-\\x9f\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+',
      ' ',
      'g'
    ),
    ' '
  )
$$;

-- ---------------------------------------------------------------------------
-- private.ticket_type_committed: entries sold + reserved for a ticket type (TKT-04). See decision (c).
-- ---------------------------------------------------------------------------
create function private.ticket_type_committed(p_ticket_type uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(oi.quantity), 0)::bigint
  from public.order_items oi
  join public.orders o on o.id = oi.order_id and o.event_id = oi.event_id
  where oi.ticket_type_id = p_ticket_type
    and o.status in ('pending_payment', 'proof_submitted', 'approved', 'rejected')
$$;

-- Not callable by the browser: only the definer functions below (same owner) and step 2.1's reach them.
revoke execute on function private.clean_one_line(text) from public, anon, authenticated;
revoke execute on function private.ticket_type_committed(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The unique name per event, ignoring capital letters. The real referee for name_taken.
-- ---------------------------------------------------------------------------
create unique index ticket_types_event_name_key on public.ticket_types (event_id, lower(name));

-- ---------------------------------------------------------------------------
-- create_ticket_type
-- ---------------------------------------------------------------------------
create function public.create_ticket_type(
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

  -- The friendly check; the unique index below is the referee if it is ever bypassed.
  if exists (
    select 1 from public.ticket_types tt where tt.event_id = p_event and lower(tt.name) = lower(v_name)
  ) then
    raise exception 'name_taken' using errcode = '23505';
  end if;

  begin
    -- Only these five columns: every other one gets the table's default (public, minimum 1 per order, no
    -- maximum, no window, no label, sort_order 0, active).
    insert into public.ticket_types (event_id, name, description, price_minor, quantity)
    values (p_event, v_name, v_description, p_price_minor, p_quantity::integer)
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
-- update_ticket_type
-- ---------------------------------------------------------------------------
create function public.update_ticket_type(
  p_ticket_type uuid,
  p_name text,
  p_description text,
  p_price_minor bigint,
  p_quantity bigint
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_name text := private.clean_one_line(p_name);
  v_description text := nullif(private.clean_one_line(p_description), '');
  v_event uuid;
  v_org uuid;
  v_status public.event_status;
  v_locked public.events%rowtype;
  v_old public.ticket_types%rowtype;
  v_committed bigint;
  v_changed text[] := '{}';
  v_constraint text;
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

  -- One team, settings or event change at a time per organization, then the event row, then the ticket
  -- type row (the lock step 2.1 must also take while it reserves stock).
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

  -- Authority and status again, now that the locks are ours. A ticket type that changed event, or an
  -- event that changed organization, fails closed as well.
  if v_old.event_id is distinct from v_event
     or v_locked.org_id is distinct from v_org
     or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_locked.status is null or v_locked.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- TKT-04: the quantity never drops below sold + reserved, counted AFTER our row lock. Only when the
  -- quantity changes: saving the number a type already has is never refused. Equal to committed is fine.
  if p_quantity is distinct from v_old.quantity::bigint then
    v_committed := private.ticket_type_committed(p_ticket_type);
    if p_quantity < v_committed then
      raise exception 'quantity_below_sold' using errcode = '55000';
    end if;
  end if;

  -- The friendly check, only when the name changes beyond capitals of its own; the unique index is the
  -- referee if it is ever bypassed. The type's own row is excluded, so "vip" to "VIP" is not a clash.
  if lower(v_name) <> lower(v_old.name) and exists (
    select 1 from public.ticket_types tt
     where tt.event_id = v_event and lower(tt.name) = lower(v_name) and tt.id <> p_ticket_type
  ) then
    raise exception 'name_taken' using errcode = '23505';
  end if;

  -- What changed, in the order of the parameters.
  if v_name is distinct from v_old.name then
    v_changed := array_append(v_changed, 'name');
  end if;
  if v_description is distinct from v_old.description then
    v_changed := array_append(v_changed, 'description');
  end if;
  if p_price_minor is distinct from v_old.price_minor then
    v_changed := array_append(v_changed, 'price_minor');
  end if;
  if p_quantity is distinct from v_old.quantity::bigint then
    v_changed := array_append(v_changed, 'quantity');
  end if;

  -- Nothing differs: no write, no audit entry.
  if cardinality(v_changed) = 0 then
    return;
  end if;

  begin
    update public.ticket_types tt
       set name = v_name,
           description = v_description,
           price_minor = p_price_minor,
           quantity = p_quantity::integer
     where tt.id = p_ticket_type;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'ticket_types_event_name_key' then
      raise exception 'name_taken' using errcode = '23505';
    end if;
    raise;
  end;

  -- Field names only, never values: the log is append-only, so nothing written here can be erased.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'ticket_type.updated', 'ticket_type', p_ticket_type,
          jsonb_build_object('changed', to_jsonb(v_changed)));
end $$;

revoke execute on function public.update_ticket_type(uuid, text, text, bigint, bigint) from public, anon;
grant execute on function public.update_ticket_type(uuid, text, text, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- delete_ticket_type
-- ---------------------------------------------------------------------------
create function public.delete_ticket_type(p_ticket_type uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.event_status;
  v_locked public.events%rowtype;
  v_old public.ticket_types%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, through this definer function: an unknown ticket type answers "not allowed" (see
  -- decision (b): a type that is already gone says the same).
  select tt.event_id, e.org_id, e.status into v_event, v_org, v_status
    from public.ticket_types tt
    join public.events e on e.id = tt.event_id
   where tt.id = p_ticket_type;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- Same lock order as update_ticket_type: organization, event, ticket type.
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

  if v_old.event_id is distinct from v_event
     or v_locked.org_id is distinct from v_org
     or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_locked.status is null or v_locked.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- A type that has orders or tickets is stopped by lowering its quantity (TKT-04), not by deleting it.
  if exists (select 1 from public.order_items oi where oi.ticket_type_id = p_ticket_type)
     or exists (select 1 from public.tickets t where t.ticket_type_id = p_ticket_type) then
    raise exception 'ticket_type_in_use' using errcode = '23503';
  end if;

  begin
    delete from public.ticket_types tt where tt.id = p_ticket_type;
  exception when foreign_key_violation then
    -- An order line or a ticket that committed after the check above: the foreign key (RESTRICT) is the referee.
    raise exception 'ticket_type_in_use' using errcode = '23503';
  end;

  -- Ids only: the row is gone, so the id is all that is left to find it by.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'ticket_type.deleted', 'ticket_type', p_ticket_type,
          jsonb_build_object('event_id', v_event, 'ticket_type_id', p_ticket_type));
end $$;

revoke execute on function public.delete_ticket_type(uuid) from public, anon;
grant execute on function public.delete_ticket_type(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Close the plain-table path for the four fields of this step. From now on the browser can read ticket
-- types but can only create, delete and change these four through the three functions above. The
-- functions are security definer, so the lock does not affect them, and the trigger ticket_types_updated
-- keeps setting updated_at. The columns of step 1.12, sort_order and is_active keep their direct UPDATE
-- grant (and the policy that goes with it): see (e) in the header.
-- ---------------------------------------------------------------------------
revoke insert, delete on public.ticket_types from authenticated;
revoke update (name, description, price_minor, quantity) on public.ticket_types from authenticated;
