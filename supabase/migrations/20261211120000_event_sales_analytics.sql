-- RPT-01 and RPT-05. Order, entry, and QR counts use their own records so a group
-- pass or a multi-line order cannot multiply an order total.
create function public.get_event_sales_analytics(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_event record;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not (private.is_platform_admin() or private.has_event_role(p_event, array['owner', 'manager'])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select e.org_id, e.currency, e.timezone into v_event
  from public.events e
  where e.id = p_event;

  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return (
    with status_counts as (
      select o.status, count(*) as orders
      from public.orders o
      where o.event_id = p_event
      group by o.status
    ), approved_orders as (
      select o.id, o.rrpp_membership_id,
             (coalesce(o.reviewed_at, o.created_at) at time zone v_event.timezone)::date as day,
             case when o.source = 'comp' then 0 else o.total_minor end as revenue_minor
      from public.orders o
      where o.event_id = p_event and o.status = 'approved'
    ), approved_lines as (
      select oi.order_id, oi.ticket_type_id, oi.quantity
      from public.order_items oi
      join approved_orders o on o.id = oi.order_id
      where oi.event_id = p_event
    ), entries_per_order as (
      select order_id, sum(quantity) as entries_sold
      from approved_lines
      group by order_id
    ), sales_per_order as (
      select o.*, coalesce(e.entries_sold, 0) as entries_sold
      from approved_orders o
      left join entries_per_order e on e.order_id = o.id
    ), entries_per_type as (
      select ticket_type_id, sum(quantity) as entries_sold
      from approved_lines
      group by ticket_type_id
    ), qr_totals as (
      select count(*) as qr_issued,
             count(*) filter (where oi.delivery_mode = 'group') as group_passes
      from public.tickets t
      join approved_orders o on o.id = t.order_id
      join public.order_items oi on oi.id = t.order_item_id and oi.event_id = t.event_id
      where t.event_id = p_event and t.status = 'issued'
    ), by_day as (
      select day, count(*) as orders, sum(entries_sold) as entries_sold,
             sum(revenue_minor)::text as revenue_minor
      from sales_per_order
      group by day
    ), by_rrpp as (
      select rrpp_membership_id as id, count(*) as orders, sum(entries_sold) as entries_sold,
             sum(revenue_minor)::text as revenue_minor
      from sales_per_order
      group by rrpp_membership_id
    )
    select jsonb_build_object(
      'currency', v_event.currency,
      'timezone', v_event.timezone,
      'orders_by_status', (
        select jsonb_object_agg(s.status, coalesce(c.orders, 0))
        from unnest(enum_range(null::public.order_status)) s(status)
        left join status_counts c on c.status = s.status
      ),
      'totals', (
        select jsonb_build_object(
          'entries_sold', coalesce((select sum(entries_sold) from sales_per_order), 0),
          'qr_issued', qr_issued,
          'group_passes', group_passes,
          'revenue_minor', coalesce((select sum(revenue_minor) from sales_per_order), 0)::text
        )
        from qr_totals
      ),
      'by_type', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', t.id,
          'name', t.name,
          'entries_sold', coalesce(e.entries_sold, 0),
          'capacity', t.quantity,
          'stock_left', greatest(t.quantity - private.ticket_type_committed(t.id), 0)
        ) order by t.sort_order, t.created_at, t.id)
        from public.ticket_types t
        left join entries_per_type e on e.ticket_type_id = t.id
        where t.event_id = p_event
      ), '[]'::jsonb),
      'by_day', coalesce((
        select jsonb_agg(to_jsonb(d) order by d.day) from by_day d
      ), '[]'::jsonb),
      'by_rrpp', coalesce((
        select jsonb_agg(
          to_jsonb(r) || jsonb_build_object('code', m.rrpp_code, 'email', u.email)
          order by r.id is null, r.entries_sold desc, r.id
        )
        from by_rrpp r
        left join public.memberships m on m.id = r.id and m.org_id = v_event.org_id
        left join auth.users u on u.id = m.user_id
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke execute on function public.get_event_sales_analytics(uuid) from public, anon;
grant execute on function public.get_event_sales_analytics(uuid) to authenticated;
