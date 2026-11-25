-- SCN-14: immutable admission reversal ledger.
-- The original scan remains intact; restored entries are derived from it.

create table public.scan_reversals (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null unique references public.scan_events (id) on delete restrict,
  actor_user_id uuid references auth.users (id) on delete set null,
  reversed_at timestamptz not null default clock_timestamp(),
  check (id <> scan_id)
);

alter table public.scan_reversals enable row level security;

-- No direct browser access. Authorized server functions will expose only
-- event-scoped reversal facts and perform transactional undo operations.
revoke all on table public.scan_reversals from public, anon, authenticated;

comment on table public.scan_reversals is
  'SCN-14: append-only reversal records referencing original admissions. Entry counts are derived from scan_events.';

-- Shared event lock: synchronization and undo must acquire this before
-- changing the admission ledger. Released automatically at transaction end.
create function private.lock_scan_event(p_event uuid)
returns void
language sql volatile set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('smartentry:scan:' || p_event::text, 0));
$$;

revoke all on function private.lock_scan_event(uuid) from public, anon, authenticated;

-- One authoritative calculation for synchronization and undo.
-- Callers must already hold the event transaction lock.
create function private.recompute_scan_ledger(p_event uuid, p_ticket uuid)
returns integer
language plpgsql volatile set search_path = '' as $$
declare
  v_allowance integer;
  v_admitted integer;
begin
  select t.entries into v_allowance
    from public.tickets t
   where t.id = p_ticket and t.event_id = p_event
   for no key update;
  if not found then
    raise exception 'ticket_not_found' using errcode = 'P0002';
  end if;

  select coalesce(sum(s.entries), 0) into v_admitted
    from public.scan_events s
   where s.event_id = p_event and s.ticket_id = p_ticket
     and s.result in ('admitted', 'manual_admitted')
     and not exists (select 1 from public.scan_reversals r where r.scan_id = s.id);

  update public.tickets t
     set entries_used = v_admitted,
         over_limit = (v_admitted > v_allowance)
   where t.id = p_ticket and t.event_id = p_event;

  with running as (
    select s.id, r.id is not null as reversed,
           sum(case when r.id is null then s.entries else 0 end)
             over (order by s.received_at, s.id rows between unbounded preceding and current row) as total
      from public.scan_events s
      left join public.scan_reversals r on r.scan_id = s.id
     where s.event_id = p_event and s.ticket_id = p_ticket
       and s.result in ('admitted', 'manual_admitted')
  )
  update public.scan_events s
     set over_limit = (not running.reversed and running.total > v_allowance)
    from running
   where s.id = running.id;

  return v_admitted;
end $$;

revoke all on function private.recompute_scan_ledger(uuid, uuid) from public, anon, authenticated;

-- SCN-14: sync and undo share the event lock and active admission ledger.
create or replace function public.sync_scans(p_event uuid, p_device uuid, p_gate text, p_scans jsonb,
                                             p_pending integer default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_elem jsonb;
  v_count integer;
  v_scan_id uuid;
  v_ticket uuid;
  v_staff uuid;
  v_gate text;
  v_outcome text;
  v_result text;
  v_reason text;
  v_entries integer;
  v_not_in_pack boolean;
  v_stored boolean;
  v_scanned_at timestamptz;
  v_rows jsonb := '[]'::jsonb;
  v_touched uuid[] := array[]::uuid[];
  v_allowance integer;
  v_admitted integer;
  v_alerts jsonb := '[]'::jsonb;
  v_undo_id uuid;
  v_undo_at timestamptz;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not (private.is_platform_admin()
          or private.has_event_role(p_event, array['owner','manager'])
          or private.is_assigned_to_event(p_event)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform private.lock_scan_event(p_event);

  -- Recheck access after waiting for the transaction lock.
  if not (private.is_platform_admin()
          or private.has_event_role(p_event, array['owner','manager'])
          or private.is_assigned_to_event(p_event)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_device is null then
    raise exception 'device_invalid' using errcode = '22023';
  end if;
  if p_pending is not null and (p_pending < 0 or p_pending > 99999) then
    raise exception 'pending_invalid' using errcode = '22023';
  end if;

  insert into public.devices as dev (id, event_id, user_id, gate, last_sync_at, pending_scans)
  values (p_device, p_event, v_user, nullif(btrim(coalesce(p_gate, '')), ''), now(), coalesce(p_pending, 0))
  on conflict (id, event_id) do update
    set user_id = excluded.user_id,
        gate = excluded.gate,
        last_sync_at = excluded.last_sync_at,
        pending_scans = coalesce(p_pending, dev.pending_scans);

  if p_scans is null or jsonb_typeof(p_scans) is distinct from 'array' then
    raise exception 'scans_invalid' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_scans);
  if v_count > 500 then
    raise exception 'scans_invalid' using errcode = '22023';
  end if;

  for v_elem in select e.value from jsonb_array_elements(p_scans) as e(value) loop
    if jsonb_typeof(v_elem) is distinct from 'object'
       or not (v_elem ? 'id' and v_elem ? 'scannedAt' and v_elem ? 'outcome'
               and v_elem ? 'entries' and v_elem ? 'notInPack') then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if jsonb_typeof(v_elem -> 'id') is distinct from 'string'
       or jsonb_typeof(v_elem -> 'scannedAt') is distinct from 'number'
       or jsonb_typeof(v_elem -> 'outcome') is distinct from 'string'
       or jsonb_typeof(v_elem -> 'entries') is distinct from 'number'
       or jsonb_typeof(v_elem -> 'notInPack') is distinct from 'boolean' then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if v_elem ? 'eventId' and (v_elem ->> 'eventId') is distinct from p_event::text then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if v_elem ? 'ticketId' and jsonb_typeof(v_elem -> 'ticketId') is distinct from 'string' then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if v_elem ? 'gate' and jsonb_typeof(v_elem -> 'gate') is distinct from 'string' then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if v_elem ? 'staff' and jsonb_typeof(v_elem -> 'staff') is distinct from 'string' then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;

    if (v_elem ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or (v_elem ->> 'scannedAt') !~ '^[0-9]{1,13}$'
       or (v_elem ->> 'entries') !~ '^[0-9]{1,5}$' then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if v_elem -> 'ticketId' is not null
       and (v_elem ->> 'ticketId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;

    v_scan_id := (v_elem ->> 'id')::uuid;
    v_outcome := v_elem ->> 'outcome';
    v_not_in_pack := (v_elem ->> 'notInPack')::boolean;

    case v_outcome
      when 'admitted' then v_result := 'admitted'; v_reason := null;
      when 'manual_admitted' then v_result := 'manual_admitted'; v_reason := null;
      when 'cancelled' then v_result := 'cancelled'; v_reason := null;
      when 'all_used' then v_result := 'rejected'; v_reason := 'all_used';
      when 'voided' then v_result := 'rejected'; v_reason := 'voided';
      when 'wrong_event' then v_result := 'rejected'; v_reason := 'wrong_event';
      when 'forged' then v_result := 'rejected'; v_reason := 'forged';
      when 'invalid' then v_result := 'rejected'; v_reason := 'invalid';
      else raise exception 'outcome_invalid' using errcode = '22023';
    end case;

    v_entries := (v_elem ->> 'entries')::integer;
    if v_outcome in ('admitted', 'manual_admitted') and v_entries < 1 then
      raise exception 'entries_invalid' using errcode = '22023';
    end if;
    if v_outcome not in ('admitted', 'manual_admitted') and v_entries <> 0 then
      raise exception 'entries_invalid' using errcode = '22023';
    end if;

    v_ticket := null;
    if v_elem -> 'ticketId' is not null then
      select tk.id into v_ticket from public.tickets tk
       where tk.id = (v_elem ->> 'ticketId')::uuid and tk.event_id = p_event;
    end if;

    v_staff := null;
    if nullif(btrim(coalesce(v_elem ->> 'staff', '')), '') is not null then
      select u.id into v_staff from auth.users u
       where lower(u.email::text) = lower(btrim(v_elem ->> 'staff'));
    end if;

    v_gate := nullif(btrim(coalesce(v_elem ->> 'gate', '')), '');
    v_scanned_at := to_timestamp((v_elem ->> 'scannedAt')::numeric / 1000);

    insert into public.scan_events
      (id, event_id, ticket_id, device_id, staff_user_id, gate, scanned_at, received_at,
       result, reject_reason, entries, synced_offline, not_in_pack)
    values
      (v_scan_id, p_event, v_ticket, p_device, v_staff, v_gate, v_scanned_at, clock_timestamp(),
       v_result::public.scan_result, v_reason::public.scan_reject_reason, v_entries, true, v_not_in_pack)
    on conflict (id) do nothing;
    v_stored := found;

    -- An id from another event must never be acknowledged as a valid replay.
    if not v_stored and not exists (
      select 1 from public.scan_events s where s.id = v_scan_id and s.event_id = p_event
    ) then
      raise exception 'scan_id_conflict' using errcode = '22023';
    end if;

    -- Offline reversal and original admission commit together. Existing active
    -- admissions cannot be retroactively reversed through this upload path.
    if v_elem ? 'localUndo' then
      if not coalesce(private.has_event_role(p_event, array['owner','manager']), false) or v_staff is distinct from v_user then
        raise exception 'not allowed' using errcode = '42501';
      end if;
      if jsonb_typeof(v_elem -> 'localUndo') is distinct from 'object'
         or jsonb_typeof(v_elem -> 'localUndo' -> 'id') is distinct from 'string'
         or jsonb_typeof(v_elem -> 'localUndo' -> 'at') is distinct from 'number'
         or (v_elem -> 'localUndo' ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or (v_elem -> 'localUndo' ->> 'at') !~ '^[0-9]{1,13}$'
         or v_ticket is null or v_entries < 1 or v_not_in_pack
         or v_result not in ('admitted','manual_admitted') then
        raise exception 'offline_undo_invalid' using errcode = '22023';
      end if;
      v_undo_id := (v_elem -> 'localUndo' ->> 'id')::uuid;
      v_undo_at := to_timestamp((v_elem -> 'localUndo' ->> 'at')::numeric / 1000);
      if v_undo_id = v_scan_id or v_undo_at < v_scanned_at or v_undo_at >= v_scanned_at + interval '60 seconds' or v_undo_at > clock_timestamp() then
        raise exception 'offline_undo_invalid' using errcode = '22023';
      end if;
      if v_stored then
        insert into public.scan_reversals (id, scan_id, actor_user_id, reversed_at)
        values (v_undo_id, v_scan_id, v_user, clock_timestamp());
        insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
        select v_user, e.org_id, p_event, 'scan.undone', 'scan_event', v_scan_id,
          jsonb_build_object('reversal_id', v_undo_id, 'device_id', p_device, 'ticket_id', v_ticket, 'entries_restored', v_entries, 'offline', true, 'client_reversed_at', v_undo_at)
        from public.events e where e.id = p_event;
      elsif not exists (
        select 1 from public.scan_reversals r join public.scan_events s on s.id = r.scan_id
        where r.id = v_undo_id and r.scan_id = v_scan_id and r.actor_user_id = v_user
          and s.event_id = p_event and s.device_id = p_device and s.ticket_id = v_ticket
          and s.staff_user_id = v_user and s.entries = v_entries and s.scanned_at = v_scanned_at
          and s.result = v_result::public.scan_result and s.gate is not distinct from v_gate
      ) then
        raise exception 'offline_undo_conflict' using errcode = '22023';
      end if;
    end if;

    v_rows := v_rows || jsonb_build_object('id', v_scan_id, 'stored', v_stored);
    if v_ticket is not null and not (v_touched @> array[v_ticket]) then
      v_touched := v_touched || array[v_ticket];
    end if;
  end loop;

  foreach v_ticket in array v_touched loop
    v_admitted := private.recompute_scan_ledger(p_event, v_ticket);
    select tk.entries into v_allowance from public.tickets tk where tk.id = v_ticket;

    -- Existing alerts remain open until a human resolves them.
    if v_admitted > v_allowance then
      if not exists (select 1 from public.over_admission_alerts a
                     where a.ticket_id = v_ticket and a.status in ('open', 'acknowledged')) then
        v_alerts := v_alerts || jsonb_build_object('ticket', v_ticket, 'entries', v_allowance, 'entries_admitted', v_admitted);
      end if;
      insert into public.over_admission_alerts (event_id, ticket_id, entries, entries_admitted, status)
      values (p_event, v_ticket, v_allowance, v_admitted, 'open')
      on conflict (ticket_id) where status in ('open', 'acknowledged')
      do update set entries_admitted = excluded.entries_admitted;
    end if;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', (r.value ->> 'id')::uuid,
    'stored', (r.value ->> 'stored')::boolean,
    'over_limit', coalesce(s.over_limit, false)) order by r.ord), '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(v_rows) with ordinality as r(value, ord)
    left join public.scan_events s on s.id = (r.value ->> 'id')::uuid and s.event_id = p_event;

  return jsonb_build_object('next', clock_timestamp(), 'scans', v_rows, 'alerts', v_alerts);
end $$;

revoke execute on function public.sync_scans(uuid, uuid, text, jsonb, integer) from public, anon;
grant execute on function public.sync_scans(uuid, uuid, text, jsonb, integer) to authenticated;

-- SCN-14: only a current organization supervisor can reverse the latest
-- admission on the specified device. The server owns the final decision.
create function public.undo_admission(p_event uuid, p_device uuid, p_scan uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_scan public.scan_events%rowtype;
  v_reversal public.scan_reversals%rowtype;
  v_now timestamptz;
  v_admitted integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_event is null or p_device is null or p_scan is null then
    raise exception 'undo_request_invalid' using errcode = '22023';
  end if;

  select e.org_id into v_org from public.events e where e.id = p_event;
  if v_org is null or not coalesce(private.has_org_role(v_org, array['owner','manager']), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform private.lock_scan_event(p_event);

  if not coalesce(private.has_org_role(v_org, array['owner','manager']), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if not exists (select 1 from public.devices d
                 where d.id = p_device and d.event_id = p_event and d.user_id = v_user) then
    raise exception 'device_not_allowed' using errcode = '42501';
  end if;

  select s.* into v_scan from public.scan_events s
   where s.id = p_scan and s.event_id = p_event and s.device_id = p_device
     and s.ticket_id is not null and s.entries > 0
     and s.result in ('admitted', 'manual_admitted');
  if not found then
    raise exception 'admission_not_found' using errcode = 'P0002';
  end if;

  -- An already committed reversal may be returned on a network retry.
  -- It never creates another reversal or restores entries twice.
  select r.* into v_reversal from public.scan_reversals r where r.scan_id = p_scan;
  if found then
    return jsonb_build_object('id', v_reversal.id, 'scan_id', p_scan,
      'at', v_reversal.reversed_at, 'entries_restored', v_scan.entries, 'replayed', true);
  end if;

  -- Newest timestamp wins; simultaneous admissions use ascending UUID order,
  -- matching the scanner's deterministic SCN-26 batch tie-breaker.
  -- Previously reversed admissions still participate in latest-scan selection.
  if exists (select 1 from public.scan_events s
             where s.event_id = p_event and s.device_id = p_device and s.id <> p_scan
               and s.ticket_id is not null and s.entries > 0
               and s.result in ('admitted', 'manual_admitted')
               and (s.scanned_at > v_scan.scanned_at
                    or (s.scanned_at = v_scan.scanned_at and s.id < v_scan.id))) then
    raise exception 'not_latest_admission' using errcode = 'P0001';
  end if;

  v_now := clock_timestamp();
  if v_scan.scanned_at > v_now or v_scan.received_at > v_now
     or v_scan.scanned_at <= v_now - interval '60 seconds'
     or v_scan.received_at <= v_now - interval '60 seconds' then
    raise exception 'undo_window_expired' using errcode = 'P0001';
  end if;

  insert into public.scan_reversals (scan_id, actor_user_id, reversed_at)
  values (p_scan, v_user, v_now)
  returning * into v_reversal;

  v_admitted := private.recompute_scan_ledger(p_event, v_scan.ticket_id);

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, p_event, 'scan.undone', 'scan_event', p_scan,
    jsonb_build_object('reversal_id', v_reversal.id, 'device_id', p_device,
      'ticket_id', v_scan.ticket_id, 'entries_restored', v_scan.entries,
      'entries_used_after', v_admitted));

  return jsonb_build_object('id', v_reversal.id, 'scan_id', p_scan,
    'at', v_reversal.reversed_at, 'entries_restored', v_scan.entries, 'replayed', false);
end $$;

revoke execute on function public.undo_admission(uuid, uuid, uuid) from public, anon;
grant execute on function public.undo_admission(uuid, uuid, uuid) to authenticated;

-- SCN-14: complete version 2 admission ledger with immutable scan IDs.
create or replace function public.get_event_pack(p_event uuid)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event record;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select e.id, e.org_id, e.title, e.starts_at, e.ends_at, e.timezone, o.name as org_name
    into v_event
    from public.events e
    join public.organizations o on o.id = e.org_id
   where e.id = p_event;

  if v_event.id is null
     or not (private.is_platform_admin()
             or private.has_event_role(p_event, array['owner','manager'])
             or private.is_assigned_to_event(p_event)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform private.lock_scan_event(p_event);

  if not (private.is_platform_admin()
          or private.has_event_role(p_event, array['owner','manager'])
          or private.is_assigned_to_event(p_event)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'version', 2,
    'created_at', clock_timestamp(),
    'event', jsonb_build_object(
      'id', v_event.id,
      'org', v_event.org_id,
      'org_name', v_event.org_name,
      'title', v_event.title,
      'starts_at', v_event.starts_at,
      'ends_at', v_event.ends_at,
      'timezone', v_event.timezone),
    'keys', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kid', k.kid,
        'public_key', k.public_key,
        'status', k.status) order by k.kid)
      from public.signing_keys k), '[]'::jsonb),
    'types', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'perk', t.perk_label) order by t.sort_order, t.created_at, t.id)
      from public.ticket_types t
      where t.event_id = p_event), '[]'::jsonb),
    'tickets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', tk.id,
        'order', tk.order_id,
        'order_ref', ord.reference,
        'type', tk.ticket_type_id,
        'holder', tk.holder_name,
        'entries', tk.entries,
        'used', 0,
        'voided', (tk.status = 'voided')) order by tk.issued_at, tk.id)
      from public.tickets tk
      join public.orders ord on ord.id = tk.order_id
      where tk.event_id = p_event), '[]'::jsonb),
    'scans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'ticket', s.ticket_id,
        'entries', s.entries,
        'at', s.scanned_at,
        'gate', s.gate,
        'staff', u.email::text) order by s.scanned_at, s.id)
      from public.scan_events s
      left join auth.users u on u.id = s.staff_user_id
      where s.event_id = p_event and s.entries > 0), '[]'::jsonb),
    'reversals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'scan_id', r.scan_id,
        'at', r.reversed_at) order by r.reversed_at, r.id)
      from public.scan_reversals r
      join public.scan_events s on s.id = r.scan_id
      where s.event_id = p_event), '[]'::jsonb)
  );
end $$;

revoke execute on function public.get_event_pack(uuid) from public, anon;
grant execute on function public.get_event_pack(uuid) to authenticated;

-- SCN-14: version 2 delta uses complete ledger reconciliation.
-- Keep p_since for API compatibility. Until incremental cursors can account
-- for every concurrent ticket mutation, replay the authoritative snapshot.
-- Clients merge admissions and reversals idempotently by their UUIDs.
create or replace function public.get_scan_delta(p_event uuid, p_since timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_pack jsonb;
  v_voided jsonb;
begin
  -- The pack function performs authentication, event authorization and
  -- transaction locking. Reuse its exact wire representation.
  v_pack := public.get_event_pack(p_event);

  select coalesce(jsonb_agg(t.value -> 'id' order by t.ord), '[]'::jsonb)
    into v_voided
    from jsonb_array_elements(v_pack -> 'tickets') with ordinality as t(value, ord)
   where t.value -> 'voided' = 'true'::jsonb;

  return jsonb_build_object(
    'pack_version', 2,
    'next', v_pack -> 'created_at',
    'tickets', v_pack -> 'tickets',
    'voided', v_voided,
    'scans', v_pack -> 'scans',
    'reversals', v_pack -> 'reversals'
  );
end $$;

revoke execute on function public.get_scan_delta(uuid, timestamptz) from public, anon;
grant execute on function public.get_scan_delta(uuid, timestamptz) to authenticated;

-- SCN-14: historical scan counts remain intact; entry totals are net of reversals.
create or replace function public.get_scan_report(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not (private.is_platform_admin() or private.has_event_role(p_event, array['owner','manager'])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return (
    with ledger as (
      select se.*, r.id is not null as reversed,
             case when r.id is null and se.result in ('admitted','manual_admitted')
                  then se.entries else 0 end as active_entries
        from public.scan_events se
        left join public.scan_reversals r on r.scan_id = se.id
       where se.event_id = p_event
    )
    select jsonb_build_object(
      'totals', jsonb_build_object(
        'scans', (select count(*) from ledger),
        'entries_admitted', (select coalesce(sum(active_entries), 0) from ledger),
        'unique_tickets', (select count(distinct ticket_id) from ledger where ticket_id is not null),
        'admitted', (select count(*) from ledger where result = 'admitted'),
        'manual_admitted', (select count(*) from ledger where result = 'manual_admitted'),
        'cancelled', (select count(*) from ledger where result = 'cancelled'),
        'rejected', (select count(*) from ledger where result = 'rejected'),
        'reversed_admissions', (select count(*) from ledger where reversed),
        'entries_restored', (select coalesce(sum(entries), 0) from ledger where reversed),
        'by_reject_reason', (
          select jsonb_build_object(
            'invalid', count(*) filter (where reject_reason = 'invalid'),
            'forged', count(*) filter (where reject_reason = 'forged'),
            'wrong_event', count(*) filter (where reject_reason = 'wrong_event'),
            'voided', count(*) filter (where reject_reason = 'voided'),
            'all_used', count(*) filter (where reject_reason = 'all_used'))
            from ledger where result = 'rejected'),
        'not_in_pack', (select count(*) from ledger where not_in_pack),
        'repeat_reads', (
          select jsonb_build_object('reads', coalesce(sum(t.c - 1), 0),
                                    'tickets', count(*) filter (where t.c > 1))
            from (select count(*) as c from ledger where ticket_id is not null group by ticket_id) t)),
      'by_gate', coalesce((
        select jsonb_agg(jsonb_build_object('gate', g.gate, 'scans', g.scans, 'entries', g.entries)
                         order by g.gate nulls last)
          from (select gate, count(*) as scans, coalesce(sum(active_entries), 0) as entries
                  from ledger group by gate) g), '[]'::jsonb),
      'by_device', coalesce((
        select jsonb_agg(jsonb_build_object('device', d.device, 'scans', d.scans, 'entries', d.entries)
                         order by d.scans desc, d.device)
          from (select device_id as device, count(*) as scans, coalesce(sum(active_entries), 0) as entries
                  from ledger group by device_id) d), '[]'::jsonb),
      'by_staff', coalesce((
        select jsonb_agg(jsonb_build_object(
          'staff', st.staff, 'email', st.email, 'scans', st.scans, 'entries', st.entries,
          'rejected', st.rejected, 'first_scan', st.first_scan, 'last_scan', st.last_scan,
          'gates', st.gates, 'devices', st.devices) order by st.email nulls last, st.staff)
          from (select l.staff_user_id as staff, u.email::text as email,
                       count(*) as scans,
                       coalesce(sum(l.active_entries), 0) as entries,
                       count(*) filter (where l.result = 'rejected') as rejected,
                       min(l.scanned_at) as first_scan, max(l.scanned_at) as last_scan,
                       coalesce(array_agg(distinct l.gate) filter (where l.gate is not null), array[]::text[]) as gates,
                       coalesce(array_agg(distinct l.device_id) filter (where l.device_id is not null), array[]::uuid[]) as devices
                  from ledger l left join auth.users u on u.id = l.staff_user_id
                 where l.staff_user_id is not null
                 group by l.staff_user_id, u.email) st), '[]'::jsonb),
      'alerts', (
        select jsonb_build_object(
          'open', count(*) filter (where a.status = 'open'),
          'acknowledged', count(*) filter (where a.status = 'acknowledged'),
          'resolved', count(*) filter (where a.status = 'resolved'),
          'live_excess', coalesce(sum(a.excess) filter (where a.status in ('open','acknowledged')), 0))
          from public.over_admission_alerts a where a.event_id = p_event)
    )
  );
end $$;

revoke execute on function public.get_scan_report(uuid) from public, anon;
grant execute on function public.get_scan_report(uuid) to authenticated;

-- SCN-14: extend history without breaking the existing RPC signature.
-- The original history function retains its authorization and pagination rules.
create function public.list_scan_history_v2(
  p_event uuid,
  p_query text default null,
  p_result public.scan_result default null,
  p_gate text default null,
  p_device uuid default null,
  p_staff uuid default null,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns table (
  scan_id uuid,
  scan_received_at timestamptz,
  scan_scanned_at timestamptz,
  scan_result text,
  scan_reject_reason text,
  scan_entries integer,
  scan_gate text,
  scan_device uuid,
  scan_staff_email text,
  scan_ticket_id uuid,
  scan_holder text,
  scan_type_name text,
  scan_order_ref text,
  scan_synced_offline boolean,
  scan_not_in_pack boolean,
  scan_over_limit boolean,
  scan_reversal_id uuid,
  scan_reversed_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select h.*, r.id, r.reversed_at
      from public.list_scan_history(p_event, p_query, p_result, p_gate,
                                    p_device, p_staff, p_before, p_before_id) h
      left join public.scan_reversals r on r.scan_id = h.scan_id
     order by h.scan_received_at desc, h.scan_id desc;
end $$;

revoke execute on function public.list_scan_history_v2(uuid, text, public.scan_result, text, uuid, uuid, timestamptz, uuid) from public, anon;
grant execute on function public.list_scan_history_v2(uuid, text, public.scan_result, text, uuid, uuid, timestamptz, uuid) to authenticated;
