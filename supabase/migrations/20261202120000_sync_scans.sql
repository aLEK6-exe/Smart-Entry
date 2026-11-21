-- Smart Entry: the sync engine's doors (roadmap Phase 3, requirements SCN-08/SCN-20 and §6.4,
-- FRD-03/FRD-06/FRD-09, tracker step 3.4 Part 1 — the step's own DECISIONS line).
--
-- What this adds
--   * sync_scans(p_event, p_device, p_gate, p_scans): the ONE door through which a scanner phone
--     uploads its local log. Idempotent by the CLIENT's scan id (SCN-08): scan_events.id IS the
--     phone's own UUID, `on conflict do nothing` — a replayed batch is free and none of §6.4's
--     "none is discarded" is ever bent. The same call registers the device (SCN-11: devices.id is
--     the phone's localStorage UUID; first sync inserts, every sync stamps last_sync_at and the
--     current gate; pending_scans is never guessed here — the phone's own count is the truth).
--   * get_scan_delta(p_event, p_since): the download half — tickets issued after the cursor,
--     tickets voided after it, and other devices' admissions (entries > 0) after it, each with
--     the scan's own id so the phone's merge dedupes exactly.
--   * get_event_pack, RE-CREATED with the double-count line pinned in its own body: `used` stays
--     0 and the scans list ships EVERY admission, because sync_scans now MAINTAINS
--     tickets.entries_used (the server's ledger, FRD-03) — the pack's scans ARE §6.3 step 5's
--     "synced changes", and shipping both a maintained used and all scans would count every
--     ticket twice. Whoever optimizes the delta later moves used and scans together, never one.
--   * scan_events.not_in_pack: the amber admission's flag (SCN-12; 3.3 DECISION 6's promise —
--     the record carries it "for 3.4's sync and 3.6's report"). An amber admission is result
--     'admitted' WITH the flag; the report half is 3.6's.
--
-- The rules (sync_scans)
--   * Granted to authenticated ONLY (revoked from public and anon; the server keeps its
--     service_role reach through Supabase's default privileges and is refused INSIDE — it has
--     no staff identity, the 2.9 Part 1 discovery).
--   * The gate is the PACK door's own set for the three scan roles: the platform admin, an
--     owner or manager, and an ASSIGNED door staff member (private.is_assigned_to_event). A
--     reviewer, an RRPP, an UNASSIGNED door staff member of the same organization, a removed
--     member and a stranger all answer not allowed; unknown, foreign and null event ids answer
--     the same word, so no id can be probed.
--   * The words map onto SCHEMA V0's own vocabulary verbatim (it was waiting): admitted →
--     result 'admitted' with its entries (>= 1); a cancelled sheet → result 'cancelled' (its own
--     enum word, SCN-25 — a read that admitted nobody); the five reds → result 'rejected' with
--     reject_reason from the enum's own list (invalid, forged, wrong_event, voided, all_used).
--   * Every other field is the ROW's own fact at scan time: scanned_at from the phone (device
--     clocks drift — §6.4 keeps the row anyway, and the flags below trust the server's clock),
--     received_at = now(), synced_offline = true, the row's own gate, and the row's own staff
--     e-mail resolved to staff_user_id through auth.users (the list_team_members precedent;
--     null when the e-mail is unknown or the row was written signed out — the door never
--     rewrites what happened).
--   * A ticket id rides ONLY as the server can vouch for it: the (ticket_id, event_id) pair
--     must exist — a wrong-event ticket (another event's row) and an amber stranger the server
--     never issued both land with ticket_id null, the FK's own honesty; the outcome word says
--     the rest. A voided ticket is still a ticket (the revocation list IS tickets.status), so
--     voided and all_used reads carry theirs.
--   * After the batch: for every TOUCHED ticket the door recomputes entries_used (Σ admitted +
--     manual_admitted entries over ALL rows, not just this batch), sets tickets.over_limit when
--     the total passes the allowance, flags the rows whose running total (by the server's
--     received_at) is beyond it — INDICATIVE only, §6.4's own words; the alert is the truth —
--     and upserts over_admission_alerts (one live row per ticket, the unique index schema v0
--     wrote; entries = the allowance, entries_admitted = the total, status open, NEVER
--     auto-closed). Acknowledge/Resolve are RPT-09's doors (3.6).
--   * An empty batch is VALID: the ~15 s auto-sync (§6.4) of a phone with nothing pending still
--     stamps the device and costs one call.
--
-- The rules (get_scan_delta)
--   * The same grant and the same gate as the pack door; a null p_since answers EVERYTHING (a
--     phone with no cursor reads a full delta on top of its pack), otherwise the cursor is
--     received_at — the server's clock, the only one both sides can trust. `next` is now(), the
--     phone's next cursor.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets):
--   not authenticated [28000]  ·  not allowed [42501]  ·  device_invalid, scans_invalid,
--   scan_row_invalid, outcome_invalid, entries_invalid [22023]

-- ---------------------------------------------------------------------------
-- 1. The amber flag rides the row (SCN-12; 3.3 DECISION 6).
-- ---------------------------------------------------------------------------
alter table public.scan_events
  add column if not exists not_in_pack boolean not null default false;

-- ---------------------------------------------------------------------------
-- 2. get_event_pack, re-created with the double-count line pinned in its own body. The body is
--    3.2 Part 1's verbatim, with ONE change: 'used' is the constant 0, never the maintained
--    tickets.entries_used, and the comment says why so nobody "fixes" it into a double count.
-- ---------------------------------------------------------------------------
create or replace function public.get_event_pack(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event record;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Unlocked and status-blind: unknown and foreign ids must answer the same word
  -- as an unauthorized one, so no id can be probed.
  select e.id, e.org_id, e.title, e.starts_at, e.ends_at, e.timezone, o.name as org_name
    into v_event
    from public.events e
    join public.organizations o on o.id = e.org_id
   where e.id = p_event;

  if v_event.id is null
     or not ( private.is_platform_admin()
              or private.has_event_role(p_event, array['owner','manager'])
              or private.is_assigned_to_event(p_event) )
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'version', 1,
    'created_at', now(),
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
               'type', tk.ticket_type_id,
               'holder', tk.holder_name,
               'entries', tk.entries,
               -- THE DOUBLE-COUNT LINE (3.4's decision 3): `used` is pinned 0 and the scans list
               -- below ships EVERY admission, because sync_scans now maintains entries_used as
               -- the SERVER's ledger (FRD-03). The pack's scans ARE §6.3 step 5's "synced
               -- changes"; shipping a maintained used beside them would count every ticket twice
               -- in the scanner's ladder (pack used + pack scans + own unsynced). Whoever
               -- optimizes the delta later moves used and scans together, never one alone.
               'used', 0,
               'voided', (tk.status = 'voided')) order by tk.issued_at, tk.id)
        from public.tickets tk
       where tk.event_id = p_event), '[]'::jsonb),
    'scans', coalesce((
      select jsonb_agg(jsonb_build_object(
               'ticket', s.ticket_id,
               'entries', s.entries,
               'at', s.scanned_at,
               'gate', s.gate,
               'staff', u.email::text) order by s.scanned_at, s.id)
        from public.scan_events s
        left join auth.users u on u.id = s.staff_user_id
       where s.event_id = p_event
         and s.entries > 0), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- 3. sync_scans: the upload door. One transaction — the device stamp, the batch, the ledger.
--    Return: { next, scans: [{ id, stored, over_limit }, …] } — stored is false for a replayed
--    row (the server already held it; idempotency, not loss), over_limit is the row's flag AFTER
--    the recomputation, so the phone can show which of its own admissions went over (SCN-06's
--    amber conflict; the organizers' surfaces are 3.6's).
-- ---------------------------------------------------------------------------
create function public.sync_scans(p_event uuid, p_device uuid, p_gate text, p_scans jsonb)
returns jsonb
language plpgsql
security definer
set search_path = '' as $$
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
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not ( private.is_platform_admin()
          or private.has_event_role(p_event, array['owner','manager'])
          or private.is_assigned_to_event(p_event) )
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The device row (SCN-11): the phone's own UUID is the identity; first sync registers it,
  -- every sync stamps the operator, the current gate and the time. pending_scans is the phone's
  -- own count and is never touched here (RPT-10 reads it back on the next batch's own report).
  if p_device is null then
    raise exception 'device_invalid' using errcode = '22023';
  end if;
  insert into public.devices (id, event_id, user_id, gate, last_sync_at)
  values (p_device, p_event, v_user, nullif(btrim(coalesce(p_gate, '')), ''), now())
  on conflict (id, event_id) do update
    set user_id = excluded.user_id,
        gate = excluded.gate,
        last_sync_at = excluded.last_sync_at;

  -- The batch: zero to five hundred rows (a busy offline night; the app pages by five hundred).
  -- An empty array is VALID — the timer's sync of an all-synced phone still stamps the device.
  if p_scans is null or jsonb_typeof(p_scans) is distinct from 'array' then
    raise exception 'scans_invalid' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_scans);
  if v_count > 500 then
    raise exception 'scans_invalid' using errcode = '22023';
  end if;

  for v_elem in select e.value from jsonb_array_elements(p_scans) as e(value) loop
    -- The row's own shape: exactly the record the phone writes (SCN-07), no more, no less.
    if jsonb_typeof(v_elem) is distinct from 'object'
       or not ( v_elem ? 'id' and v_elem ? 'scannedAt' and v_elem ? 'outcome'
                and v_elem ? 'entries' and v_elem ? 'notInPack' )
    then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if jsonb_typeof(v_elem -> 'id') is distinct from 'string'
       or jsonb_typeof(v_elem -> 'scannedAt') is distinct from 'number'
       or jsonb_typeof(v_elem -> 'outcome') is distinct from 'string'
       or jsonb_typeof(v_elem -> 'entries') is distinct from 'number'
       or jsonb_typeof(v_elem -> 'notInPack') is distinct from 'boolean'
    then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if v_elem ? 'eventId' and (v_elem ->> 'eventId') is distinct from (p_event)::text then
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

    -- Plain shapes only, the create_order precedent (never "1.5", "1e3", a string number, or
    -- something that could overflow a column): a uuid is 8-4-4-4-12 lowercase hex, a count is
    -- 0..99999, a scan time is an epoch in whole milliseconds.
    if (v_elem ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or (v_elem ->> 'scannedAt') !~ '^[0-9]{1,13}$'
       or (v_elem ->> 'entries') !~ '^[0-9]{1,5}$'
    then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;
    if v_elem -> 'ticketId' is not null
       and (v_elem ->> 'ticketId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then
      raise exception 'scan_row_invalid' using errcode = '22023';
    end if;

    v_scan_id := (v_elem ->> 'id')::uuid;
    v_outcome := v_elem ->> 'outcome';
    v_not_in_pack := (v_elem ->> 'notInPack')::boolean;

    -- The outcome word maps onto schema v0's own vocabulary; every other word is refused.
    case v_outcome
      when 'admitted' then v_result := 'admitted';      v_reason := null;
      when 'cancelled' then v_result := 'cancelled';    v_reason := null;
      when 'all_used' then v_result := 'rejected';     v_reason := 'all_used';
      when 'voided' then v_result := 'rejected';        v_reason := 'voided';
      when 'wrong_event' then v_result := 'rejected';   v_reason := 'wrong_event';
      when 'forged' then v_result := 'rejected';        v_reason := 'forged';
      when 'invalid' then v_result := 'rejected';      v_reason := 'invalid';
      else
        raise exception 'outcome_invalid' using errcode = '22023';
    end case;

    -- Entries: an admission admits at least one; every read that admitted nobody carries 0.
    v_entries := (v_elem ->> 'entries')::integer;
    if v_outcome = 'admitted' and v_entries < 1 then
      raise exception 'entries_invalid' using errcode = '22023';
    end if;
    if v_outcome <> 'admitted' and v_entries <> 0 then
      raise exception 'entries_invalid' using errcode = '22023';
    end if;

    -- The ticket rides only as the server can vouch for it: the (id, event) pair must exist.
    -- Another event's ticket (wrong_event) and a stranger the server never issued (the amber
    -- case) land with ticket_id null — the FK's own honesty; the outcome word says the rest.
    v_ticket := null;
    if v_elem -> 'ticketId' is not null then
      select tk.id into v_ticket
        from public.tickets tk
       where tk.id = (v_elem ->> 'ticketId')::uuid
         and tk.event_id = p_event;
    end if;

    -- The staff e-mail resolves through auth.users (the list_team_members precedent); an
    -- unknown address and a signed-out row both land null — the door never rewrites the fact.
    v_staff := null;
    if nullif(btrim(coalesce(v_elem ->> 'staff', '')), '') is not null then
      select u.id into v_staff
        from auth.users u
       where lower(u.email::text) = lower(btrim(v_elem ->> 'staff'));
    end if;

    v_gate := nullif(btrim(coalesce(v_elem ->> 'gate', '')), '');
    v_scanned_at := to_timestamp((v_elem ->> 'scannedAt')::numeric / 1000);

    -- §6.4: every row is stored, none discarded, idempotent by the client's own scan id.
    insert into public.scan_events
      (id, event_id, ticket_id, device_id, staff_user_id, gate, scanned_at, received_at,
       result, reject_reason, entries, synced_offline, not_in_pack)
    values
      (v_scan_id, p_event, v_ticket, p_device, v_staff, v_gate, v_scanned_at, now(),
       v_result::public.scan_result, v_reason::public.scan_reject_reason,
       v_entries, true, v_not_in_pack)
    on conflict (id) do nothing;
    v_stored := found;

    v_rows := v_rows || jsonb_build_object('id', v_scan_id, 'stored', v_stored);
    if v_ticket is not null and not (v_touched @> array[v_ticket]) then
      v_touched := v_touched || array[v_ticket];
    end if;
  end loop;

  -- The ledger: for every touched ticket, the TOTAL (all rows ever, not this batch) decides.
  foreach v_ticket in array v_touched loop
    select tk.entries into v_allowance
      from public.tickets tk
     where tk.id = v_ticket;

    select coalesce(sum(s.entries), 0) into v_admitted
      from public.scan_events s
     where s.ticket_id = v_ticket
       and s.result in ('admitted', 'manual_admitted');

    update public.tickets tk
       set entries_used = v_admitted,
           over_limit = (v_admitted > v_allowance)
     where tk.id = v_ticket;

    -- The per-row flag is INDICATIVE (§6.4: device clocks drift; the alert below is the truth):
    -- a running total by the SERVER's received_at, and every row past the allowance is marked.
    with running as (
      select s.id,
             sum(s.entries) over (order by s.received_at, s.id
                                  rows between unbounded preceding and current row) as total
        from public.scan_events s
       where s.ticket_id = v_ticket
         and s.result in ('admitted', 'manual_admitted')
    )
    update public.scan_events s2
       set over_limit = (r.total > v_allowance)
      from running r
     where r.id = s2.id;

    -- The alert IS the conflict (FRD-06 + FRD-09, §6.5's own mitigation 1): one live row per
    -- ticket, open until a human Acknowledges or Resolves it (3.6's doors) — never auto-closed.
    if v_admitted > v_allowance then
      insert into public.over_admission_alerts (event_id, ticket_id, entries, entries_admitted, status)
      values (p_event, v_ticket, v_allowance, v_admitted, 'open')
      on conflict (ticket_id) where status in ('open', 'acknowledged')
      do update set entries_admitted = excluded.entries_admitted;
    end if;
  end loop;

  -- The answer: each row's id, whether THIS call stored it (false on a replay — the server
  -- already held it), and the row's over_limit flag after the recomputation.
  select coalesce(
    jsonb_agg(jsonb_build_object(
               'id', (r.value ->> 'id')::uuid,
               'stored', (r.value ->> 'stored')::boolean,
               'over_limit', coalesce(s.over_limit, false)) order by r.ord),
    '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(v_rows) with ordinality as r(value, ord)
    left join public.scan_events s on s.id = (r.value ->> 'id')::uuid;

  return jsonb_build_object('next', now(), 'scans', v_rows);
end $$;

-- ---------------------------------------------------------------------------
-- 4. get_scan_delta: the download half. Tickets issued after the cursor (full shape, so the
--    phone's merge can append them), tickets voided after it (ids — the pack already holds the
--    row, the merge only sets the flag), and other devices' admissions after it with their own
--    ids (entries > 0 only, the pack's own rule — the phone's merge dedupes by id exactly).
--    A null p_since answers everything: a phone with no cursor reads a full delta on the pack.
-- ---------------------------------------------------------------------------
create function public.get_scan_delta(p_event uuid, p_since timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not ( private.is_platform_admin()
           or private.has_event_role(p_event, array['owner','manager'])
           or private.is_assigned_to_event(p_event) )
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'next', now(),
    'tickets', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', tk.id,
               'order', tk.order_id,
               'type', tk.ticket_type_id,
               'holder', tk.holder_name,
               'entries', tk.entries,
               'used', 0,
               'voided', (tk.status = 'voided'))
               order by tk.issued_at, tk.id)
        from public.tickets tk
       where tk.event_id = p_event
         and (p_since is null or tk.issued_at > p_since)), '[]'::jsonb),
    'voided', coalesce((
      select jsonb_agg(tk.id order by tk.voided_at, tk.id)
        from public.tickets tk
       where tk.event_id = p_event
         and tk.voided_at is not null
         and (p_since is null or tk.voided_at > p_since)), '[]'::jsonb),
    'scans', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'ticket', s.ticket_id,
               'entries', s.entries,
               'at', s.scanned_at,
               'gate', s.gate,
               'staff', u.email::text)
               order by s.received_at, s.id)
        from public.scan_events s
        left join auth.users u on u.id = s.staff_user_id
       where s.event_id = p_event
         and s.entries > 0
         and (p_since is null or s.received_at > p_since)), '[]'::jsonb)
  );
end $$;

revoke execute on function public.sync_scans(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.sync_scans(uuid, uuid, text, jsonb) to authenticated;

revoke execute on function public.get_scan_delta(uuid, timestamptz) from public, anon;
grant execute on function public.get_scan_delta(uuid, timestamptz) to authenticated;
