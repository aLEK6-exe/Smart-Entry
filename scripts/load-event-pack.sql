-- Step 6.1 load check (NFR-03): one event, 10,000 issued tickets, then get_event_pack.
-- The whole script rolls back, so a local database keeps none of these rows.
-- Run: Get-Content scripts/load-event-pack.sql | docker exec -i supabase_db_smartentry psql -U postgres -d postgres -v ON_ERROR_STOP=1

begin;

insert into auth.users (id, aud, role, email)
values ('00000000-0000-4000-8000-000000006102', 'authenticated', 'authenticated', 'load61-owner@example.test');

insert into public.organizations (id, name, slug)
values ('00000000-0000-4000-8000-000000006101', 'Load 61', 'pgtap-load61');

insert into public.memberships (id, org_id, user_id, role)
values ('00000000-0000-4000-8000-000000006103', '00000000-0000-4000-8000-000000006101', '00000000-0000-4000-8000-000000006102', 'owner');

insert into public.events (id, org_id, slug, title, starts_at, ends_at, status, currency)
values (
  '00000000-0000-4000-8000-000000006104',
  '00000000-0000-4000-8000-000000006101',
  'pgtap-load61-event',
  'Load 61',
  now() + interval '2 days',
  now() + interval '3 days',
  'published',
  'PYG'
);

insert into public.ticket_types (id, event_id, name, price_minor, quantity)
values ('00000000-0000-4000-8000-000000006105', '00000000-0000-4000-8000-000000006104', 'General', 1000, 10000);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, reviewed_by, reviewed_at)
values (
  '00000000-0000-4000-8000-000000006106',
  '00000000-0000-4000-8000-000000006104',
  'LOAD6101',
  'Load Buyer',
  'load61-buyer@example.test',
  '0981000000',
  'approved',
  10000000,
  'PYG',
  '00000000-0000-4000-8000-000000006102',
  now()
);

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode)
values (
  '00000000-0000-4000-8000-000000006107',
  '00000000-0000-4000-8000-000000006106',
  '00000000-0000-4000-8000-000000006104',
  '00000000-0000-4000-8000-000000006105',
  10000,
  1000,
  'separate'
);

insert into public.tickets (order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status)
select
  '00000000-0000-4000-8000-000000006106',
  '00000000-0000-4000-8000-000000006107',
  '00000000-0000-4000-8000-000000006104',
  '00000000-0000-4000-8000-000000006105',
  'Holder ' || g,
  1,
  1,
  'issued'
from generate_series(1, 10000) as g;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000006102","role":"authenticated"}', true);

do $$
declare
  t0 timestamptz := clock_timestamp();
  pack jsonb;
  n int;
  ms numeric;
begin
  pack := public.get_event_pack('00000000-0000-4000-8000-000000006104');
  ms := extract(milliseconds from clock_timestamp() - t0);
  n := jsonb_array_length(pack -> 'tickets');
  if n is distinct from 10000 then
    raise exception 'pack returned % tickets, expected 10000', n;
  end if;
  raise notice 'LOAD61 get_event_pack tickets=% ms=%', n, round(ms, 1);
end $$;

rollback;
