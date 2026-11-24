-- Smart Entry: the reconciliation report's doors (roadmap Phase 3, requirements SCN-13, RPT-07,
-- RPT-09, §6.5 mitigation 1 and §6.7 rule 5; tracker step 3.6 Part 1 — the step's own DECISIONS
-- line).
--
-- What this adds
--   * public.get_scan_report(p_event): the post-event reconciliation in ONE jsonb — the totals
--     (every result word with the five reject reasons separate, entries admitted, unique tickets,
--     repeat reads = SCN-13's "duplicates" honestly: scans beyond the first on the same ticket),
--     per gate, per device, per staff (the e-mail joined from auth.users at read time, the
--     list_team_members precedent), and the alerts summary (open/acknowledged/resolved, the live
--     alerts' total excess). The report's viewers are the scan_events READ policy's organizer arm.
--   * public.list_scan_history(p_event, p_query, p_result, p_gate, p_device, p_staff, p_before,
--     p_before_id): RPT-07's log, 50 rows at a time, received_at desc id desc, every row joined
--     with the ticket's holder, type name and order reference, the staff e-mail, the device id,
--     both clocks, result/reason/entries, synced_offline, not_in_pack and over_limit (the
--     highlight). p_query is the lookup's own two rules (holder substring, order reference whole
--     word); the other filters are the columns' own words; all optional, ANDed.
--   * public.acknowledge_alert(p_alert, p_note) / public.resolve_alert(p_alert, p_note): the
--     alert lifecycle's only writes (RPT-09, §6.7 rule 5) — a mandatory note (the table's own
--     check: a non-open alert carries one), audit-logged, never a door back from resolved.
--   * sync_scans, RE-CREATED with the answer grown by 'alerts': the alerts NEWLY OPENED by this
--     call's stored rows only (an idempotent replay never re-mails; an update to a live alert was
--     already reported) — RPT-09's e-mail half, ORD-14's own mechanism, fired by the sync route.
--   * log_email, RE-CREATED with 'alert_notice' in its type list (email_log is append-only; the
--     word rides the door's own check, the column is text on purpose).
--   * The cursor's index: (event_id, received_at desc, id desc), so a history page is one
--     indexed scan.
--
-- The pins this carries forward (applied doors are never edited, so they ride in the bodies):
--   * sync_scans' whole rule list, batch vocabulary, ledger, over_limit and alert upsert are
--     3.4/3.5's own, unchanged; the ONE change is the alerts collection beside the upsert.
--   * The grants ride the re-creations (create or replace preserves the ACL; they are re-stated
--     below so the file is the whole truth).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets):
--   not authenticated [28000]  ·  not allowed [42501]  ·  alert_not_found [P0002]  ·
--   alert_not_open [P0001]  ·  note_invalid, cursor_invalid [22023]  ·  (sync_scans and
--   log_email keep their own lists, unchanged)

-- The cursor's index: one page is one indexed scan of the event's rows, newest first.
create index scan_events_event_received_idx on public.scan_events (event_id, received_at desc, id desc);

-- ---------------------------------------------------------------------------
-- 1. get_scan_report: the reconciliation in one jsonb. The gate is the scan_events READ policy's
--    organizer arm — owner/manager of the event, platform admin — read UNLOCKED and status-blind
--    (an unknown, foreign or null id answers the same word as an unauthorized one, so no id can
--    be probed; a reconciliation is history, whatever the event's lifecycle says today).
--    The staff e-mail is joined at read time, never stored (the 1.6 rule: joined personal data
--    can be erased; stored personal data cannot).
-- ---------------------------------------------------------------------------
create function public.get_scan_report(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not ( private.is_platform_admin()
           or private.has_event_role(p_event, array['owner','manager']) )
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'totals', jsonb_build_object(
      'scans', (select count(*) from public.scan_events se where se.event_id = p_event),
      'entries_admitted', (select coalesce(sum(se.entries), 0) from public.scan_events se
                             where se.event_id = p_event
                               and se.result in ('admitted','manual_admitted')),
      'unique_tickets', (select count(distinct se.ticket_id) from public.scan_events se
                           where se.event_id = p_event and se.ticket_id is not null),
      'admitted', (select count(*) from public.scan_events se
                     where se.event_id = p_event and se.result = 'admitted'),
      'manual_admitted', (select count(*) from public.scan_events se
                            where se.event_id = p_event and se.result = 'manual_admitted'),
      'cancelled', (select count(*) from public.scan_events se
                      where se.event_id = p_event and se.result = 'cancelled'),
      'rejected', (select count(*) from public.scan_events se
                     where se.event_id = p_event and se.result = 'rejected'),
      'by_reject_reason', (
        select jsonb_build_object(
          'invalid', count(*) filter (where se.reject_reason = 'invalid'),
          'forged', count(*) filter (where se.reject_reason = 'forged'),
          'wrong_event', count(*) filter (where se.reject_reason = 'wrong_event'),
          'voided', count(*) filter (where se.reject_reason = 'voided'),
          'all_used', count(*) filter (where se.reject_reason = 'all_used'))
          from public.scan_events se
         where se.event_id = p_event and se.result = 'rejected'),
      'not_in_pack', (select count(*) from public.scan_events se
                        where se.event_id = p_event and se.not_in_pack),
      -- SCN-13's "duplicates", the honest word: a REPEAT READ is a scan beyond the FIRST on the
      -- same ticket — a re-presented pass, whatever the ladder answered (all_used, a cancelled
      -- sheet, another admission). Counted per ticket, never guessed.
      'repeat_reads', (
        select jsonb_build_object(
          'reads', coalesce(sum(t.c - 1), 0),
          'tickets', count(*) filter (where t.c > 1))
          from (select count(*) as c
                  from public.scan_events se
                 where se.event_id = p_event and se.ticket_id is not null
                 group by se.ticket_id) t)),
    'by_gate', coalesce((
      select jsonb_agg(jsonb_build_object(
               'gate', g.gate, 'scans', g.scans, 'entries', g.entries)
               order by g.gate nulls last)
        from (select se.gate as gate, count(*) as scans,
                     coalesce(sum(se.entries) filter (where se.result in ('admitted','manual_admitted')), 0) as entries
                from public.scan_events se
               where se.event_id = p_event
               group by se.gate) g), '[]'::jsonb),
    'by_device', coalesce((
      select jsonb_agg(jsonb_build_object(
               'device', d.device, 'scans', d.scans, 'entries', d.entries)
               order by d.scans desc, d.device)
        from (select se.device_id as device, count(*) as scans,
                     coalesce(sum(se.entries) filter (where se.result in ('admitted','manual_admitted')), 0) as entries
                from public.scan_events se
               where se.event_id = p_event
               group by se.device_id) d), '[]'::jsonb),
    'by_staff', coalesce((
      select jsonb_agg(jsonb_build_object(
               'staff', st.staff, 'email', st.email, 'scans', st.scans, 'entries', st.entries,
               'rejected', st.rejected, 'first_scan', st.first_scan, 'last_scan', st.last_scan,
               'gates', st.gates, 'devices', st.devices)
               order by st.email nulls last, st.staff)
        from (select se.staff_user_id as staff, u.email::text as email,
                     count(*) as scans,
                     coalesce(sum(se.entries) filter (where se.result in ('admitted','manual_admitted')), 0) as entries,
                     count(*) filter (where se.result = 'rejected') as rejected,
                     min(se.scanned_at) as first_scan, max(se.scanned_at) as last_scan,
                     coalesce(array_agg(distinct se.gate) filter (where se.gate is not null), array[]::text[]) as gates,
                     coalesce(array_agg(distinct se.device_id) filter (where se.device_id is not null), array[]::uuid[]) as devices
                from public.scan_events se
                left join auth.users u on u.id = se.staff_user_id
               where se.event_id = p_event and se.staff_user_id is not null
               group by se.staff_user_id, u.email) st), '[]'::jsonb),
    'alerts', (
      select jsonb_build_object(
               'open', count(*) filter (where a.status = 'open'),
               'acknowledged', count(*) filter (where a.status = 'acknowledged'),
               'resolved', count(*) filter (where a.status = 'resolved'),
               'live_excess', coalesce(sum(a.excess) filter (where a.status in ('open','acknowledged')), 0))
        from public.over_admission_alerts a
       where a.event_id = p_event)
  );
end $$;

revoke execute on function public.get_scan_report(uuid) from public, anon;
grant execute on function public.get_scan_report(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. list_scan_history: RPT-07's log, 50 rows at a time. The cursor is the LAST ROW'S OWN
--    (received_at, id) pair — both halves or neither (cursor_invalid otherwise): received_at can
--    tie inside one sync's transaction, the client-generated id cannot, so the pair is exact.
--    p_query is the manual lookup's own two rules (the holder NAME as a case-insensitive
--    substring, the ORDER REFERENCE as the whole word — one reader, one rule); the other filters
--    are the columns' own words; a blank p_query is no filter at all. All filters ANDed.
--    Output columns carry a scan_ prefix so they cannot clash with the body's names.
-- ---------------------------------------------------------------------------
create function public.list_scan_history(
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
  scan_over_limit boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- The report's own gate (get_scan_report's): the scan_events READ policy's organizer arm,
  -- unlocked and status-blind — unknown, foreign and null answer the same word.
  if not ( private.is_platform_admin()
           or private.has_event_role(p_event, array['owner','manager']) )
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if (p_before is null) is distinct from (p_before_id is null) then
    raise exception 'cursor_invalid' using errcode = '22023';
  end if;

  return query
    select se.id,
           se.received_at,
           se.scanned_at,
           se.result::text,
           se.reject_reason::text,
           se.entries,
           se.gate,
           se.device_id,
           u.email::text,
           se.ticket_id,
           tk.holder_name,
           tt.name,
           o.reference,
           se.synced_offline,
           se.not_in_pack,
           se.over_limit
      from public.scan_events se
      left join public.tickets tk on tk.id = se.ticket_id and tk.event_id = p_event
      left join public.orders o on o.id = tk.order_id
      left join public.ticket_types tt on tt.id = tk.ticket_type_id
      left join auth.users u on u.id = se.staff_user_id
     where se.event_id = p_event
       and ( p_before is null
             or se.received_at < p_before
             or (se.received_at = p_before and se.id < p_before_id) )
       and (p_result is null or se.result = p_result)
       and (p_gate is null or se.gate = btrim(p_gate))
       and (p_device is null or se.device_id = p_device)
       and (p_staff is null or se.staff_user_id = p_staff)
       and ( p_query is null
             or btrim(p_query) = ''
             or ( coalesce(position(lower(btrim(p_query)) in lower(coalesce(tk.holder_name, ''))), 0) > 0
                  or lower(o.reference) = lower(btrim(p_query)) ) )
     order by se.received_at desc, se.id desc
     limit 50;
end $$;

revoke execute on function public.list_scan_history(uuid, text, public.scan_result, text, uuid, uuid, timestamptz, uuid) from public, anon;
grant execute on function public.list_scan_history(uuid, text, public.scan_result, text, uuid, uuid, timestamptz, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The alert lifecycle's only writes (RPT-09, §6.7 rule 5). The gate is the alerts UPDATE
--    policy's own set — owner/manager of the event, platform admin deliberately OUT (the
--    policy's word, and resolve_alerts' own set) — read unlocked and status-blind so unknown,
--    foreign and null ids answer the same word, then re-checked under the row's lock.
--    acknowledge: open → acknowledged. resolve: open OR acknowledged → resolved (RPT-09 names
--    Acknowledge and Resolve as sibling presses; a resolved alert answers alert_not_open on a
--    second press, the void door's own honesty). acknowledged_by/at survive a resolve — one
--    human saw it, another closed it, both names stay. No door back from resolved: never
--    auto-closed is the table's design, and a NEW over-admission on the same ticket opens a NEW
--    alert (the live unique index frees the ticket the moment it resolves).
-- ---------------------------------------------------------------------------
create function public.acknowledge_alert(p_alert uuid, p_note text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_note text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Unlocked and status-blind: an unknown, foreign or null alert id answers the same word as an
  -- unauthorized one, so no id can be probed.
  select a.event_id into v_event
    from public.over_admission_alerts a
   where a.id = p_alert;
  if v_event is null
     or not private.has_event_role(v_event, array['owner','manager'])
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform 1 from public.over_admission_alerts a where a.id = p_alert for update;
  if not found then
    raise exception 'alert_not_found' using errcode = 'P0002';
  end if;

  -- The authority again under the lock (the unlocked read is stale the moment the lock lands).
  if not private.has_event_role(v_event, array['owner','manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The note is MANDATORY (the table's own check: a non-open alert carries one), cleaned the
  -- void door's way, 1..500 code points after the cleaning.
  v_note := private.clean_multi_line(p_note);
  if v_note is null or length(v_note) not between 1 and 500 then
    raise exception 'note_invalid' using errcode = '22023';
  end if;

  update public.over_admission_alerts a
     set status = 'acknowledged',
         acknowledged_by = v_user,
         acknowledged_at = now(),
         note = v_note
   where a.id = p_alert and a.status = 'open';
  if not found then
    raise exception 'alert_not_open' using errcode = 'P0001';
  end if;

  select e.org_id into v_org from public.events e where e.id = v_event;
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'alert.acknowledged', 'over_admission_alert', p_alert,
          jsonb_build_object('status', 'acknowledged'));

  return jsonb_build_object('id', p_alert, 'status', 'acknowledged');
end $$;

create function public.resolve_alert(p_alert uuid, p_note text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_note text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select a.event_id into v_event
    from public.over_admission_alerts a
   where a.id = p_alert;
  if v_event is null
     or not private.has_event_role(v_event, array['owner','manager'])
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform 1 from public.over_admission_alerts a where a.id = p_alert for update;
  if not found then
    raise exception 'alert_not_found' using errcode = 'P0002';
  end if;

  if not private.has_event_role(v_event, array['owner','manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  v_note := private.clean_multi_line(p_note);
  if v_note is null or length(v_note) not between 1 and 500 then
    raise exception 'note_invalid' using errcode = '22023';
  end if;

  -- acknowledged_by/at are NOT touched: one human saw it, another closed it — both names stay.
  update public.over_admission_alerts a
     set status = 'resolved',
         resolved_by = v_user,
         resolved_at = now(),
         note = v_note
   where a.id = p_alert and a.status in ('open', 'acknowledged');
  if not found then
    raise exception 'alert_not_open' using errcode = 'P0001';
  end if;

  select e.org_id into v_org from public.events e where e.id = v_event;
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'alert.resolved', 'over_admission_alert', p_alert,
          jsonb_build_object('status', 'resolved'));

  return jsonb_build_object('id', p_alert, 'status', 'resolved');
end $$;

revoke execute on function public.acknowledge_alert(uuid, text) from public, anon;
grant execute on function public.acknowledge_alert(uuid, text) to authenticated;
revoke execute on function public.resolve_alert(uuid, text) from public, anon;
grant execute on function public.resolve_alert(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. sync_scans, re-created with the answer grown by 'alerts' — the alerts NEWLY OPENED by this
--    call's stored rows ONLY (3.6 decision 6): a live alert updated by the upsert was already
--    reported and never re-mails; an idempotent replay stores nothing and its ledger recomputes
--    the same totals, so the upsert updates the live row and the answer stays empty. The body is
--    3.5's verbatim with exactly two changes: the newly-opened detection beside the alert upsert,
--    and the answer's third key. The grants ride the re-creation (create or replace preserves
--    the ACL; they are re-stated so this file is the whole truth).
-- ---------------------------------------------------------------------------
create or replace function public.sync_scans(p_event uuid, p_device uuid, p_gate text, p_scans jsonb,
                                             p_pending integer default null)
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
  v_alerts jsonb := '[]'::jsonb;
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
  -- own report (3.5's decision 5): written when p_pending rides, left ALONE when it does not —
  -- a phone that reports nothing keeps its last word, and the door still never guesses one.
  if p_device is null then
    raise exception 'device_invalid' using errcode = '22023';
  end if;
  if p_pending is not null and (p_pending < 0 or p_pending > 99999) then
    raise exception 'pending_invalid' using errcode = '22023';
  end if;
  insert into public.devices as dev (id, event_id, user_id, gate, last_sync_at, pending_scans)
  values (p_device, p_event, v_user, nullif(btrim(coalesce(p_gate, '')), ''), now(),
          coalesce(p_pending, 0))
  on conflict (id, event_id) do update
    set user_id = excluded.user_id,
        gate = excluded.gate,
        last_sync_at = excluded.last_sync_at,
        pending_scans = coalesce(p_pending, dev.pending_scans);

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
    -- manual_admitted is 3.5's word (SCN-09's manual admission): its own result word, exactly
    -- 'admitted's own rules — the ledger below already sums the two together.
    case v_outcome
      when 'admitted' then v_result := 'admitted';           v_reason := null;
      when 'manual_admitted' then v_result := 'manual_admitted'; v_reason := null;
      when 'cancelled' then v_result := 'cancelled';         v_reason := null;
      when 'all_used' then v_result := 'rejected';           v_reason := 'all_used';
      when 'voided' then v_result := 'rejected';             v_reason := 'voided';
      when 'wrong_event' then v_result := 'rejected';        v_reason := 'wrong_event';
      when 'forged' then v_result := 'rejected';             v_reason := 'forged';
      when 'invalid' then v_result := 'rejected';            v_reason := 'invalid';
      else
        raise exception 'outcome_invalid' using errcode = '22023';
    end case;

    -- Entries: an admission admits at least one; every read that admitted nobody carries 0.
    -- A manual admission is an admission (3.5 decision 2) — the same two lines.
    v_entries := (v_elem ->> 'entries')::integer;
    if v_outcome in ('admitted', 'manual_admitted') and v_entries < 1 then
      raise exception 'entries_invalid' using errcode = '22023';
    end if;
    if v_outcome not in ('admitted', 'manual_admitted') and v_entries <> 0 then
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
  -- manual_admitted is summed beside admitted — schema v0's own arithmetic, unchanged here.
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
    -- A NEWLY OPENED alert is one this call INSERTS (no live row stood before the upsert): the
    -- answer reports it so the sync route can mail the organizers (RPT-09, 3.6 decision 6). An
    -- update to a live alert was already reported and never re-mails; an idempotent replay
    -- recomputes the same totals, updates the live row, and answers no alerts.
    if v_admitted > v_allowance then
      if not exists (select 1
                       from public.over_admission_alerts a
                      where a.ticket_id = v_ticket
                        and a.status in ('open', 'acknowledged'))
      then
        v_alerts := v_alerts || jsonb_build_object(
                      'ticket', v_ticket,
                      'entries', v_allowance,
                      'entries_admitted', v_admitted);
      end if;
      insert into public.over_admission_alerts (event_id, ticket_id, entries, entries_admitted, status)
      values (p_event, v_ticket, v_allowance, v_admitted, 'open')
      on conflict (ticket_id) where status in ('open', 'acknowledged')
      do update set entries_admitted = excluded.entries_admitted;
    end if;
  end loop;

  -- The answer: each row's id, whether THIS call stored it (false on a replay — the server
  -- already held it), and the row's over_limit flag after the recomputation — plus the alerts
  -- newly opened by this call (the phone's reader ignores the extra key; the ROUTE reads it).
  select coalesce(
    jsonb_agg(jsonb_build_object(
               'id', (r.value ->> 'id')::uuid,
               'stored', (r.value ->> 'stored')::boolean,
               'over_limit', coalesce(s.over_limit, false)) order by r.ord),
    '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(v_rows) with ordinality as r(value, ord)
    left join public.scan_events s on s.id = (r.value ->> 'id')::uuid;

  return jsonb_build_object('next', now(), 'scans', v_rows, 'alerts', v_alerts);
end $$;

revoke execute on function public.sync_scans(uuid, uuid, text, jsonb, integer) from public, anon;
grant execute on function public.sync_scans(uuid, uuid, text, jsonb, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. log_email, re-created with 'alert_notice' in its type list — RPT-09's alert e-mail is the
--    fifth word this product sends (ORD-14's own mechanism, fired by the sync route). The email
--    table is append-only and its type column is text on purpose, so the word rides the door's
--    own check; everything else is 2.7's verbatim. create or replace preserves the ACL; the
--    grants are re-stated so this file is the whole truth.
-- ---------------------------------------------------------------------------
create or replace function public.log_email(
  p_event uuid,
  p_order uuid,
  p_type text,
  p_status text,
  p_provider_id text,
  p_error text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_order_event uuid;
begin
  -- The words first: nothing here reads the database, so a bad request never takes a lock.
  if p_type is null or p_type not in ('tickets', 'order_links', 'rejection', 'proof_notice', 'alert_notice') then
    raise exception 'type_invalid' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('sent', 'failed', 'skipped') then
    raise exception 'status_invalid' using errcode = '22023';
  end if;
  if p_provider_id is not null and (length(btrim(p_provider_id)) not between 1 and 200) then
    raise exception 'provider_id_invalid' using errcode = '22023';
  end if;
  if p_error is not null and (length(btrim(p_error)) not between 1 and 500) then
    raise exception 'error_invalid' using errcode = '22023';
  end if;

  -- The ids, last. A null p_order is a send that belongs to no one order (allowed, unused by
  -- the app today); a given p_order must exist, and a given p_event must be its own.
  if p_order is not null then
    select o.event_id into v_order_event from public.orders o where o.id = p_order;
    if not found then
      raise exception 'order_not_found' using errcode = 'P0002';
    end if;
    if p_event is not null and p_event <> v_order_event then
      raise exception 'event_mismatch' using errcode = '22023';
    end if;
  elsif p_event is not null then
    if not exists (select 1 from public.events e where e.id = p_event) then
      raise exception 'event_not_found' using errcode = 'P0002';
    end if;
  end if;

  v_id := gen_random_uuid();
  insert into public.email_log (id, event_id, order_id, type, status, provider_id, error)
  values (
    v_id,
    coalesce(p_event, v_order_event),
    p_order,
    p_type,
    p_status,
    case when p_provider_id is null then null else btrim(p_provider_id) end,
    case when p_error is null then null else btrim(p_error) end
  );

  return jsonb_build_object('id', v_id);
end $$;

revoke execute on function public.log_email(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.log_email(uuid, uuid, text, text, text, text) to service_role;
