-- Organization-wide analytics (UI redesign, the organization-level pages: Overview, Tickets and
-- Analytics). One read, so the three pages can never disagree with each other.
--
-- WHO: an ACTIVE owner or manager of the organization, and nobody else. A platform admin who is
-- not a member is refused on purpose: no page needs it, and the narrower grant is the safer one.
-- An unknown, foreign or missing organization answers the same "not allowed", so no id can be
-- probed.
--
-- THE NUMBERS ARE THE PER-EVENT FUNCTIONS' OWN:
--   * Sales (entries sold, approved revenue, proofs awaiting review, stock per ticket type) are
--     read from get_event_sales_analytics, event by event, so a comp counts no revenue, a group
--     pass counts its entries, and the two reads cannot drift apart.
--   * Entries admitted follow get_event_door_analytics' own "progress" rule: admissions that were
--     not undone, on issued tickets of approved orders. It is restated here as one set-based
--     query, because that function walks an event's whole scan ledger for many other figures;
--     org_analytics.test.sql compares the two for every event.
--
-- CURRENCIES ARE NEVER ADDED TOGETHER: currency is set per event, so totals come per currency.
-- Revenue stays a decimal string in minor units, as in the per-event function, so a large total
-- never passes through a JavaScript number.

create function public.get_org_analytics(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_org is null or not private.has_org_role(p_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return (
    with reports as materialized (
      select e.id, e.title, e.status, e.starts_at, e.ends_at, e.timezone, e.currency,
             public.get_event_sales_analytics(e.id) as report
        from public.events e
       where e.org_id = p_org
    ),
    ticket_admissions as (
      select s.event_id, s.ticket_id, sum(s.entries) as admitted
        from public.scan_events s
        join public.events e on e.id = s.event_id
       where e.org_id = p_org
         and s.ticket_id is not null
         and s.result in ('admitted', 'manual_admitted')
         and not exists (select 1 from public.scan_reversals r where r.scan_id = s.id)
       group by s.event_id, s.ticket_id
    ),
    admissions as (
      select t.event_id, sum(a.admitted) as entries_admitted
        from public.tickets t
        join public.orders o on o.id = t.order_id and o.event_id = t.event_id
        join ticket_admissions a on a.ticket_id = t.id and a.event_id = t.event_id
       where t.status = 'issued' and o.status = 'approved'
       group by t.event_id
    ),
    event_rows as (
      select r.id, r.starts_at, r.currency,
             (r.report->'totals'->>'entries_sold')::numeric as entries_sold,
             (r.report->'totals'->>'revenue_minor')::numeric as revenue_minor,
             (r.report->'orders_by_status'->>'proof_submitted')::numeric as awaiting_review,
             coalesce(a.entries_admitted, 0) as entries_admitted,
             jsonb_build_object(
               'id', r.id,
               'title', r.title,
               'status', r.status,
               'starts_at', r.starts_at,
               'ends_at', r.ends_at,
               'timezone', r.timezone,
               'currency', r.currency,
               'capacity', coalesce((
                 select sum(tt.quantity) from public.ticket_types tt where tt.event_id = r.id
               ), 0),
               'entries_sold', (r.report->'totals'->>'entries_sold')::bigint,
               'revenue_minor', r.report->'totals'->>'revenue_minor',
               'awaiting_review', (r.report->'orders_by_status'->>'proof_submitted')::bigint,
               'entries_admitted', coalesce(a.entries_admitted, 0),
               'ticket_types', coalesce((
                 select jsonb_agg(bt.item || jsonb_build_object('price_minor', tt.price_minor) order by bt.idx)
                   from jsonb_array_elements(r.report->'by_type') with ordinality as bt(item, idx)
                   join public.ticket_types tt on tt.id = (bt.item->>'id')::uuid and tt.event_id = r.id
               ), '[]'::jsonb)
             ) as body
        from reports r
        left join admissions a on a.event_id = r.id
    )
    select jsonb_build_object(
      'events', coalesce((
        select jsonb_agg(ev.body order by ev.starts_at desc, ev.id) from event_rows ev
      ), '[]'::jsonb),
      'totals_by_currency', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'currency', c.currency,
                 'events', c.events,
                 'entries_sold', c.entries_sold,
                 'revenue_minor', c.revenue_minor::text)
               order by c.currency)
          from (
            select ev.currency, count(*) as events,
                   sum(ev.entries_sold) as entries_sold, sum(ev.revenue_minor) as revenue_minor
              from event_rows ev
             group by ev.currency
          ) c
      ), '[]'::jsonb),
      'awaiting_review', coalesce((select sum(ev.awaiting_review) from event_rows ev), 0),
      'entries_admitted', coalesce((select sum(ev.entries_admitted) from event_rows ev), 0)
    )
  );
end $$;

revoke execute on function public.get_org_analytics(uuid) from public, anon, service_role;
grant execute on function public.get_org_analytics(uuid) to authenticated;
