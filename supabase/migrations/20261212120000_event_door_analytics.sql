-- RPT-04, RPT-06–08. Keep the original reconciliation and history RPCs available.
create function public.can_read_event_analytics(p_event uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
     and (private.has_event_role(p_event, array['owner','manager'])
          or (private.is_platform_admin()
              and exists (select 1 from public.events e where e.id = p_event)));
$$;

revoke execute on function public.can_read_event_analytics(uuid) from public, anon, service_role;
grant execute on function public.can_read_event_analytics(uuid) to authenticated;

create function public.get_event_door_analytics(
  p_event uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_gate text,
  p_device uuid
)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not public.can_read_event_analytics(p_event) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return (
    with ledger as materialized (
      select s.ticket_id, s.device_id, s.staff_user_id, s.gate, s.scanned_at,
             s.result, s.reject_reason, s.entries, s.not_in_pack, r.id is not null as reversed,
             case when r.id is null and s.result in ('admitted', 'manual_admitted')
                  then s.entries else 0 end as active_entries
        from public.scan_events s
        left join public.scan_reversals r on r.scan_id = s.id
       where s.event_id = p_event
         and (p_from is null or s.scanned_at >= p_from)
         and (p_to is null or s.scanned_at < p_to)
         and (p_gate is null or s.gate = btrim(p_gate))
         and (p_device is null or s.device_id = p_device)
    ),
    totals as (
      select count(*) as scans,
             coalesce(sum(active_entries), 0) as entries_admitted,
             count(*) filter (where result = 'admitted') as admitted,
             count(*) filter (where result = 'manual_admitted') as manual_admitted,
             count(*) filter (where result = 'cancelled') as cancelled,
             count(*) filter (where result = 'rejected') as rejected,
             count(*) filter (where reversed) as reversed_admissions,
             coalesce(sum(entries) filter (where reversed), 0) as entries_restored,
             count(*) filter (where not_in_pack) as not_in_pack,
             jsonb_build_object(
               'invalid', count(*) filter (where result = 'rejected' and reject_reason = 'invalid'),
               'forged', count(*) filter (where result = 'rejected' and reject_reason = 'forged'),
               'wrong_event', count(*) filter (where result = 'rejected' and reject_reason = 'wrong_event'),
               'voided', count(*) filter (where result = 'rejected' and reject_reason = 'voided'),
               'all_used', count(*) filter (where result = 'rejected' and reject_reason = 'all_used')
             ) as by_reject_reason
        from ledger
    ),
    ticket_reads as (
      select count(*) as scans
        from ledger where ticket_id is not null
       group by ticket_id
    ),
    by_gate as (
      select gate, count(*) as scans, sum(active_entries) as entries
        from ledger
       group by gate
    ),
    by_device as (
      select device_id as device, count(*) as scans, sum(active_entries) as entries
        from ledger
       group by device_id
    ),
    by_staff as (
      select staff_user_id as staff, count(*) as scans, sum(active_entries) as entries,
             count(*) filter (where result = 'rejected') as rejected,
             min(scanned_at) as first_scan, max(scanned_at) as last_scan,
             coalesce(array_agg(distinct gate order by gate) filter (where gate is not null), array[]::text[]) as gates,
             coalesce(array_agg(distinct device_id order by device_id) filter (where device_id is not null), array[]::uuid[]) as devices
        from ledger
       where staff_user_id is not null
       group by staff_user_id
    ),
    staff_breakdown as (
      select staff_user_id as staff, gate, device_id as device, count(*) as scans,
             sum(active_entries) as entries, count(*) filter (where result = 'rejected') as rejected
        from ledger
       where staff_user_id is not null
       group by staff_user_id, gate, device_id
    ),
    flow as (
      select date_bin('15 minutes', scanned_at, '2000-01-01 00:00+00'::timestamptz) as bucket_at,
             sum(active_entries) as entries
        from ledger
       where active_entries > 0
       group by bucket_at
    ),
    -- Progress measures current ticket use across the whole event. Over-admission on a
    -- single ticket must never reduce the unused allowance of another ticket.
    ticket_admissions as (
      select s.ticket_id, sum(s.entries) as admitted
        from public.scan_events s
       where s.event_id = p_event
         and s.ticket_id is not null
         and s.result in ('admitted', 'manual_admitted')
         and not exists (select 1 from public.scan_reversals r where r.scan_id = s.id)
       group by s.ticket_id
    ),
    progress as (
      select coalesce(sum(t.entries), 0) as allowed,
             coalesce(sum(a.admitted), 0) as admitted,
             coalesce(sum(greatest(t.entries - coalesce(a.admitted, 0), 0)), 0) as unused
        from public.tickets t
        join public.orders o on o.id = t.order_id and o.event_id = t.event_id
        left join ticket_admissions a on a.ticket_id = t.id
       where t.event_id = p_event and t.status = 'issued' and o.status = 'approved'
    )
    select jsonb_build_object(
      'totals', to_jsonb(totals) || (
        select jsonb_build_object(
          'unique_tickets', count(*),
          'repeat_reads', jsonb_build_object(
            'reads', coalesce(sum(tr.scans - 1), 0),
            'tickets', count(*) filter (where tr.scans > 1)))
          from ticket_reads tr),
      'by_gate', coalesce((
        select jsonb_agg(to_jsonb(g) order by g.gate nulls last) from by_gate g
      ), '[]'::jsonb),
      'by_device', coalesce((
        select jsonb_agg(to_jsonb(d) order by d.scans desc, d.device) from by_device d
      ), '[]'::jsonb),
      'by_staff', coalesce((
        select jsonb_agg(to_jsonb(st) || jsonb_build_object('email', u.email::text)
                         order by u.email nulls last, st.staff)
          from by_staff st
          left join auth.users u on u.id = st.staff
      ), '[]'::jsonb),
      'staff_breakdown', coalesce((
        select jsonb_agg(to_jsonb(st) || jsonb_build_object(
                          'last_sync_at', d.last_sync_at, 'pending_scans', d.pending_scans)
                         order by st.staff, st.gate nulls last, st.device nulls last)
          from staff_breakdown st
          left join public.devices d on d.id = st.device and d.event_id = p_event
      ), '[]'::jsonb),
      'flow', coalesce((
        select jsonb_agg(to_jsonb(f) order by f.bucket_at) from flow f
      ), '[]'::jsonb),
      'progress', (select to_jsonb(p) from progress p),
      'alerts', (
        select jsonb_build_object(
          'open', count(*) filter (where a.status = 'open'),
          'acknowledged', count(*) filter (where a.status = 'acknowledged'),
          'resolved', count(*) filter (where a.status = 'resolved'),
          'live_excess', coalesce(sum(a.excess) filter (where a.status in ('open', 'acknowledged')), 0))
          from public.over_admission_alerts a
         where a.event_id = p_event)
    )
    from totals
  );
end $$;

revoke execute on function public.get_event_door_analytics(uuid, timestamptz, timestamptz, text, uuid) from public, anon, service_role;
grant execute on function public.get_event_door_analytics(uuid, timestamptz, timestamptz, text, uuid) to authenticated;

-- The date scope uses the device's scan clock. The page retains the receipt
-- clock and scan id because delayed and tied receipts still need a stable cursor.
create function public.list_scan_history_v3(
  p_event uuid,
  p_query text,
  p_result public.scan_result,
  p_gate text,
  p_device uuid,
  p_staff uuid,
  p_before timestamptz,
  p_before_id uuid,
  p_from timestamptz,
  p_to timestamptz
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
declare
  v_query text := nullif(lower(btrim(p_query)), '');
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not public.can_read_event_analytics(p_event) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if (p_before is null) is distinct from (p_before_id is null) then
    raise exception 'cursor_invalid' using errcode = '22023';
  end if;

  return query
    select s.id, s.received_at, s.scanned_at, s.result::text, s.reject_reason::text,
           s.entries, s.gate, s.device_id, u.email::text, s.ticket_id, t.holder_name,
           tt.name, o.reference, s.synced_offline, s.not_in_pack, s.over_limit, r.id, r.reversed_at
      from public.scan_events s
      left join public.tickets t on t.id = s.ticket_id and t.event_id = p_event
      left join public.orders o on o.id = t.order_id
      left join public.ticket_types tt on tt.id = t.ticket_type_id
      left join auth.users u on u.id = s.staff_user_id
      left join public.scan_reversals r on r.scan_id = s.id
     where s.event_id = p_event
       and (p_from is null or s.scanned_at >= p_from)
       and (p_to is null or s.scanned_at < p_to)
       and (p_before is null or (s.received_at, s.id) < (p_before, p_before_id))
       and (p_result is null or s.result = p_result)
       and (p_gate is null or s.gate = btrim(p_gate))
       and (p_device is null or s.device_id = p_device)
       and (p_staff is null or s.staff_user_id = p_staff)
       and (v_query is null or position(v_query in lower(t.holder_name)) > 0 or lower(o.reference) = v_query)
     order by s.received_at desc, s.id desc
     limit 50;
end $$;

revoke execute on function public.list_scan_history_v3(uuid, text, public.scan_result, text, uuid, uuid, timestamptz, uuid, timestamptz, timestamptz)
  from public, anon, service_role;
grant execute on function public.list_scan_history_v3(uuid, text, public.scan_result, text, uuid, uuid, timestamptz, uuid, timestamptz, timestamptz)
  to authenticated;
