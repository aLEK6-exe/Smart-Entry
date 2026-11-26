begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users (id, aud, role, email)
select id::uuid, 'authenticated', 'authenticated', email
from (values
  ('11114500-0000-4000-8000-000000000001', 'owner-sales@test.dev'),
  ('11114500-0000-4000-8000-000000000002', 'manager-sales@test.dev'),
  ('11114500-0000-4000-8000-000000000003', 'reviewer-sales@test.dev'),
  ('11114500-0000-4000-8000-000000000004', 'door-sales@test.dev'),
  ('11114500-0000-4000-8000-000000000005', 'promoter-sales@test.dev'),
  ('11114500-0000-4000-8000-000000000006', 'other-owner-sales@test.dev'),
  ('11114500-0000-4000-8000-000000000007', 'admin-sales@test.dev')
) as users(id, email);

insert into public.platform_admins (user_id)
values ('11114500-0000-4000-8000-000000000007');

insert into public.organizations (id, name, slug) values
  ('22224500-0000-4000-8000-000000000001', 'Analytics sales', 'pgtap-analytics-sales'),
  ('22224500-0000-4000-8000-000000000002', 'Foreign analytics sales', 'pgtap-foreign-analytics-sales');

insert into public.memberships (id, org_id, user_id, role, rrpp_code) values
  ('33334500-0000-4000-8000-000000000001', '22224500-0000-4000-8000-000000000001', '11114500-0000-4000-8000-000000000001', 'owner', null),
  ('33334500-0000-4000-8000-000000000002', '22224500-0000-4000-8000-000000000001', '11114500-0000-4000-8000-000000000002', 'manager', null),
  ('33334500-0000-4000-8000-000000000003', '22224500-0000-4000-8000-000000000001', '11114500-0000-4000-8000-000000000003', 'payment_reviewer', null),
  ('33334500-0000-4000-8000-000000000004', '22224500-0000-4000-8000-000000000001', '11114500-0000-4000-8000-000000000004', 'door_staff', null),
  ('33334500-0000-4000-8000-000000000005', '22224500-0000-4000-8000-000000000001', '11114500-0000-4000-8000-000000000005', 'rrpp', 'SALES100'),
  ('33334500-0000-4000-8000-000000000006', '22224500-0000-4000-8000-000000000002', '11114500-0000-4000-8000-000000000006', 'owner', null);

insert into public.events (id, org_id, slug, title, starts_at, ends_at, currency, timezone) values
  ('44444500-0000-4000-8000-000000000001', '22224500-0000-4000-8000-000000000001', 'pgtap-analytics-sales-event', 'Sales event', '2026-12-20 21:00Z', '2026-12-21 00:00Z', 'USD', 'America/Asuncion'),
  ('44444500-0000-4000-8000-000000000002', '22224500-0000-4000-8000-000000000001', 'pgtap-analytics-sales-empty', 'Empty event', '2026-12-20 21:00Z', '2026-12-21 00:00Z', 'PYG', 'America/Asuncion');

insert into public.event_assignments (event_id, membership_id) values
  ('44444500-0000-4000-8000-000000000001', '33334500-0000-4000-8000-000000000004');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, sort_order, is_active) values
  ('55554500-0000-4000-8000-000000000001', '44444500-0000-4000-8000-000000000001', 'General', 2000, 30, 0, true),
  ('55554500-0000-4000-8000-000000000002', '44444500-0000-4000-8000-000000000001', 'Balcony', 3000, 5, 1, false);

insert into public.orders
  (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, source,
   total_minor, currency, rrpp_membership_id, reviewed_at, created_at)
select ('66664500-0000-4000-8000-00000000000' || order_no)::uuid,
       '44444500-0000-4000-8000-000000000001', 'SALE' || order_no, 'Buyer',
       'buyer-sales@test.dev', '0971000000', status::public.order_status,
       source::public.order_source, amount, 'USD',
       case when referred then '33334500-0000-4000-8000-000000000005'::uuid end,
       reviewed_at::timestamptz, created_at::timestamptz
from (values
  (1, 'approved', 'buyer', 9007199254740993, true, '2026-12-15 01:00Z', '2026-12-12 15:00Z'),
  (2, 'approved', 'cash', 12, false, '2026-12-15 03:00Z', '2026-12-15 03:00Z'),
  (3, 'approved', 'comp', 500, false, null, '2026-12-15 01:00Z'),
  (4, 'pending_payment', 'buyer', 300, false, null, '2026-12-15 04:00Z'),
  (5, 'proof_submitted', 'buyer', 300, false, null, '2026-12-15 04:00Z'),
  (6, 'rejected', 'buyer', 300, true, null, '2026-12-15 04:00Z'),
  (7, 'expired', 'buyer', 300, false, null, '2026-12-15 04:00Z'),
  (8, 'voided', 'buyer', 300, true, '2026-12-15 04:00Z', '2026-12-15 04:00Z')
) as orders(order_no, status, source, amount, referred, reviewed_at, created_at);

insert into public.order_items
  (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode)
select ('77774500-0000-4000-8000-00000000000' || line_no)::uuid,
       ('66664500-0000-4000-8000-00000000000' || order_no)::uuid,
       '44444500-0000-4000-8000-000000000001',
       ('55554500-0000-4000-8000-00000000000' || type_no)::uuid,
       quantity, 1, mode::public.delivery_mode
from (values
  (1, 1, 1, 4, 'group'), (2, 1, 2, 1, 'separate'), (3, 2, 1, 1, 'separate'),
  (4, 3, 1, 1, 'group'), (5, 4, 1, 3, 'separate'), (6, 5, 1, 2, 'separate'),
  (7, 6, 1, 5, 'separate'), (8, 7, 1, 10, 'separate'), (9, 8, 1, 10, 'group')
) as lines(line_no, order_no, type_no, quantity, mode);

-- Leave one approved line without an issued ticket to verify that the analytics counts actual
-- QR records. A one-entry group pass still counts as a group pass.
insert into public.tickets
  (order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at)
select oi.order_id, oi.id, oi.event_id, oi.ticket_type_id, 'Holder', oi.quantity, 1,
       case when ticket_no = '9' then 'voided' else 'issued' end::public.ticket_status,
       case when ticket_no = '9' then now() end
from unnest(array['1', '3', '4', '9']) as lines(ticket_no)
join public.order_items oi on oi.id = ('77774500-0000-4000-8000-00000000000' || ticket_no)::uuid;

-- Attribution survives a promoter leaving the active roster.
update public.memberships set active = false where id = '33334500-0000-4000-8000-000000000005';

select ok(
  exists (select 1 from pg_proc where oid = to_regprocedure('public.get_event_sales_analytics(uuid)')),
  'the sales analytics RPC exists'
);

select ok(
  not has_function_privilege('anon', to_regprocedure('public.get_event_sales_analytics(uuid)'), 'execute'),
  'anonymous callers lack execute permission'
);

create function pg_temp.sales_event() returns uuid language sql immutable as
$$ select '44444500-0000-4000-8000-000000000001'::uuid $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11114500-0000-4000-8000-000000000001","role":"authenticated"}', true);

select lives_ok(
  'select public.get_event_sales_analytics(pg_temp.sales_event())',
  'the event owner can read analytics'
);
select is(public.get_event_sales_analytics(pg_temp.sales_event())->'orders_by_status',
  '{"pending_payment":1,"proof_submitted":1,"approved":3,"rejected":1,"expired":1,"voided":1}'::jsonb,
  'every status has its own order count'
);
select is(public.get_event_sales_analytics(pg_temp.sales_event())->'totals',
  '{"entries_sold":7,"qr_issued":3,"group_passes":2,"revenue_minor":"9007199254741005"}'::jsonb,
  'approved entries, issued QR codes and group passes are independent, and revenue excludes comps without losing precision'
);
select is(public.get_event_sales_analytics(pg_temp.sales_event())->'by_type',
  '[
    {"id":"55554500-0000-4000-8000-000000000001","name":"General","entries_sold":6,"capacity":30,"stock_left":14},
    {"id":"55554500-0000-4000-8000-000000000002","name":"Balcony","entries_sold":1,"capacity":5,"stock_left":4}
  ]'::jsonb,
  'stock uses existing reservations, includes inactive ticket types, and ignores expired and voided rows'
);
select is(public.get_event_sales_analytics(pg_temp.sales_event())->'by_day',
  '[
    {"day":"2026-12-14","orders":2,"entries_sold":6,"revenue_minor":"9007199254740993"},
    {"day":"2026-12-15","orders":1,"entries_sold":1,"revenue_minor":"12"}
  ]'::jsonb,
  'daily values use the event-local approval day and fall back to placement for legacy approvals'
);
select is(public.get_event_sales_analytics(pg_temp.sales_event())->'by_rrpp',
  '[
    {"id":"33334500-0000-4000-8000-000000000005","code":"SALES100","email":"promoter-sales@test.dev","orders":1,"entries_sold":5,"revenue_minor":"9007199254740993"},
    {"id":null,"code":null,"email":null,"orders":2,"entries_sold":2,"revenue_minor":"12"}
  ]'::jsonb,
  'promoter totals include a deactivated promoter and preserve the unattributed group'
);
select is(public.get_event_sales_analytics(pg_temp.sales_event())->>'currency', 'USD', 'the report carries the event currency');
select is(public.get_event_sales_analytics(pg_temp.sales_event())->>'timezone', 'America/Asuncion', 'the report carries the event timezone');

select is(public.get_event_sales_analytics('44444500-0000-4000-8000-000000000002'),
  '{
    "currency":"PYG","timezone":"America/Asuncion",
    "totals":{"entries_sold":0,"qr_issued":0,"group_passes":0,"revenue_minor":"0"},
    "orders_by_status":{"pending_payment":0,"proof_submitted":0,"approved":0,"rejected":0,"expired":0,"voided":0},
    "by_type":[],"by_day":[],"by_rrpp":[]
  }'::jsonb,
  'an empty event returns zero totals and empty breakdowns'
);
select throws_ok('select public.get_event_sales_analytics(null)', '42501', 'not allowed', 'missing event IDs are refused');

select set_config('request.jwt.claims', '{"sub":"11114500-0000-4000-8000-000000000002","role":"authenticated"}', true);
select lives_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', 'manager can read the event');

select set_config('request.jwt.claims', '{"sub":"11114500-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', '42501', 'not allowed', 'payment reviewers cannot read analytics');

select set_config('request.jwt.claims', '{"sub":"11114500-0000-4000-8000-000000000004","role":"authenticated"}', true);
select throws_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', '42501', 'not allowed', 'assigned door staff cannot read analytics');

select set_config('request.jwt.claims', '{"sub":"11114500-0000-4000-8000-000000000005","role":"authenticated"}', true);
select throws_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', '42501', 'not allowed', 'inactive promoters cannot read analytics');
reset role;
update public.memberships set active = true where id = '33334500-0000-4000-8000-000000000005';
set local role authenticated;
select throws_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', '42501', 'not allowed', 'active promoters cannot read event-wide analytics');

select set_config('request.jwt.claims', '{"sub":"11114500-0000-4000-8000-000000000006","role":"authenticated"}', true);
select throws_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', '42501', 'not allowed', 'another organization owner cannot read the event');

select set_config('request.jwt.claims', '{"sub":"11114500-0000-4000-8000-000000000007","role":"authenticated"}', true);
select lives_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', 'the platform admin can read the event');
select throws_ok('select public.get_event_sales_analytics(''00000000-0000-0000-0000-000000000000'')',
  '42501', 'not allowed', 'an unknown event is refused for the platform admin as well');

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok('select public.get_event_sales_analytics(pg_temp.sales_event())', '28000', 'not authenticated', 'an authenticated role without a user cannot read the event');

reset role;
select is((select provolatile::text from pg_proc where oid = to_regprocedure('public.get_event_sales_analytics(uuid)')),
  's', 'the analytics RPC is a stable read');

select * from finish();
rollback;
