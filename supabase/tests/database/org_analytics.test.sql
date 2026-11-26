begin;
create extension if not exists pgtap with schema extensions;
set local timezone to 'UTC';
select plan(26);

insert into auth.users (id, aud, role, email)
select id::uuid, 'authenticated', 'authenticated', email
from (values
  ('11114600-0000-4000-8000-000000000001', 'owner-org-analytics@test.dev'),
  ('11114600-0000-4000-8000-000000000002', 'manager-org-analytics@test.dev'),
  ('11114600-0000-4000-8000-000000000003', 'reviewer-org-analytics@test.dev'),
  ('11114600-0000-4000-8000-000000000004', 'door-org-analytics@test.dev'),
  ('11114600-0000-4000-8000-000000000005', 'promoter-org-analytics@test.dev'),
  ('11114600-0000-4000-8000-000000000006', 'other-owner-org-analytics@test.dev'),
  ('11114600-0000-4000-8000-000000000007', 'admin-org-analytics@test.dev')
) as users(id, email);

insert into public.platform_admins (user_id)
values ('11114600-0000-4000-8000-000000000007');

insert into public.organizations (id, name, slug) values
  ('22224600-0000-4000-8000-000000000001', 'Org analytics', 'pgtap-org-analytics'),
  ('22224600-0000-4000-8000-000000000002', 'Foreign org analytics', 'pgtap-org-analytics-foreign');

insert into public.memberships (id, org_id, user_id, role, rrpp_code) values
  ('33334600-0000-4000-8000-000000000001', '22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000001', 'owner', null),
  ('33334600-0000-4000-8000-000000000002', '22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000002', 'manager', null),
  ('33334600-0000-4000-8000-000000000003', '22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000003', 'payment_reviewer', null),
  ('33334600-0000-4000-8000-000000000004', '22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000004', 'door_staff', null),
  ('33334600-0000-4000-8000-000000000005', '22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000005', 'rrpp', 'ORGAN100'),
  ('33334600-0000-4000-8000-000000000006', '22224600-0000-4000-8000-000000000002', '11114600-0000-4000-8000-000000000006', 'owner', null);

-- Alpha: USD, sales and scans. Beta: PYG, one cash sale. Gamma: an empty draft, the latest start.
-- Foreign: another organization's event, which must never appear.
insert into public.events (id, org_id, slug, title, starts_at, ends_at, currency, timezone, status) values
  ('44444600-0000-4000-8000-000000000001', '22224600-0000-4000-8000-000000000001', 'pgtap-org-analytics-alpha', 'Alpha', '2026-12-20 21:00Z', '2026-12-21 03:00Z', 'USD', 'America/Asuncion', 'published'),
  ('44444600-0000-4000-8000-000000000002', '22224600-0000-4000-8000-000000000001', 'pgtap-org-analytics-beta', 'Beta', '2026-12-27 21:00Z', '2026-12-28 03:00Z', 'PYG', 'America/Asuncion', 'published'),
  ('44444600-0000-4000-8000-000000000003', '22224600-0000-4000-8000-000000000001', 'pgtap-org-analytics-gamma', 'Gamma', '2027-01-03 21:00Z', '2027-01-04 03:00Z', 'USD', 'America/Asuncion', 'draft'),
  ('44444600-0000-4000-8000-000000000004', '22224600-0000-4000-8000-000000000002', 'pgtap-org-analytics-foreign', 'Foreign', '2026-12-20 21:00Z', '2026-12-21 03:00Z', 'USD', 'America/Asuncion', 'published');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, sort_order) values
  ('55554600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000001', 'General', 2000, 30, 0),
  ('55554600-0000-4000-8000-000000000002', '44444600-0000-4000-8000-000000000001', 'VIP', 5000, 10, 1),
  ('55554600-0000-4000-8000-000000000003', '44444600-0000-4000-8000-000000000002', 'General', 50000, 100, 0),
  ('55554600-0000-4000-8000-000000000004', '44444600-0000-4000-8000-000000000004', 'General', 1000, 10, 0);

insert into public.orders
  (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, source, total_minor, currency)
select ('66664600-0000-4000-8000-00000000000' || order_no)::uuid,
       ('44444600-0000-4000-8000-00000000000' || event_no)::uuid,
       'ORGA' || order_no, 'Buyer', 'buyer-org-analytics@test.dev', '0971000000',
       status::public.order_status, source::public.order_source, amount, currency
from (values
  (1, 1, 'approved', 'buyer', 8000, 'USD'),
  (2, 1, 'approved', 'comp', 5000, 'USD'),
  (3, 1, 'proof_submitted', 'buyer', 4000, 'USD'),
  (4, 1, 'pending_payment', 'buyer', 2000, 'USD'),
  (5, 1, 'rejected', 'buyer', 2000, 'USD'),
  (6, 1, 'expired', 'buyer', 2000, 'USD'),
  (7, 2, 'approved', 'cash', 150000, 'PYG'),
  (8, 4, 'approved', 'buyer', 9000, 'USD')
) as orders(order_no, event_no, status, source, amount, currency);

insert into public.order_items
  (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode)
select ('77774600-0000-4000-8000-00000000000' || line_no)::uuid,
       ('66664600-0000-4000-8000-00000000000' || line_no)::uuid,
       ('44444600-0000-4000-8000-00000000000' || event_no)::uuid,
       ('55554600-0000-4000-8000-00000000000' || type_no)::uuid,
       quantity, 1, mode::public.delivery_mode
from (values
  (1, 1, 1, 4, 'group'), (2, 1, 2, 1, 'separate'), (3, 1, 1, 2, 'group'),
  (4, 1, 1, 1, 'separate'), (5, 1, 1, 1, 'separate'), (6, 1, 1, 1, 'separate'),
  (7, 2, 3, 3, 'group'), (8, 4, 4, 9, 'group')
) as lines(line_no, event_no, type_no, quantity, mode);

-- One ticket per line 1, 2, 3 and 8. Line 3's order is not approved, so its admissions must not
-- count; line 8 belongs to the foreign organization.
insert into public.tickets
  (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status)
select ('88884600-0000-4000-8000-00000000000' || line_no)::uuid,
       oi.order_id, oi.id, oi.event_id, oi.ticket_type_id, 'Holder', oi.quantity, 1, 'issued'
from unnest(array['1', '2', '3', '8']) as lines(line_no)
join public.order_items oi on oi.id = ('77774600-0000-4000-8000-00000000000' || line_no)::uuid;

insert into public.scan_events (id, event_id, ticket_id, scanned_at, result, reject_reason, entries) values
  ('99994600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000001', '88884600-0000-4000-8000-000000000001', '2026-12-20 22:00Z', 'admitted', null, 2),
  ('99994600-0000-4000-8000-000000000002', '44444600-0000-4000-8000-000000000001', '88884600-0000-4000-8000-000000000001', '2026-12-20 22:05Z', 'admitted', null, 1),
  ('99994600-0000-4000-8000-000000000003', '44444600-0000-4000-8000-000000000001', '88884600-0000-4000-8000-000000000002', '2026-12-20 22:10Z', 'manual_admitted', null, 1),
  ('99994600-0000-4000-8000-000000000004', '44444600-0000-4000-8000-000000000001', null, '2026-12-20 22:15Z', 'rejected', 'invalid', 0),
  ('99994600-0000-4000-8000-000000000005', '44444600-0000-4000-8000-000000000004', '88884600-0000-4000-8000-000000000008', '2026-12-20 22:20Z', 'admitted', null, 5),
  ('99994600-0000-4000-8000-000000000006', '44444600-0000-4000-8000-000000000001', '88884600-0000-4000-8000-000000000003', '2026-12-20 22:25Z', 'admitted', null, 2);

-- The second scan was undone: its entry must not count.
insert into public.scan_reversals (scan_id) values ('99994600-0000-4000-8000-000000000002');

select ok(
  exists (select 1 from pg_proc where oid = to_regprocedure('public.get_org_analytics(uuid)')),
  'the organization analytics RPC exists'
);
select ok(
  not has_function_privilege('anon', to_regprocedure('public.get_org_analytics(uuid)'), 'execute'),
  'anonymous callers lack execute permission'
);
select ok(
  not has_function_privilege('service_role', to_regprocedure('public.get_org_analytics(uuid)'), 'execute'),
  'the service role lacks execute permission'
);
select ok(
  has_function_privilege('authenticated', to_regprocedure('public.get_org_analytics(uuid)'), 'execute'),
  'signed-in callers may call it'
);

create function pg_temp.org() returns uuid language sql immutable as
$$ select '22224600-0000-4000-8000-000000000001'::uuid $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000001","role":"authenticated"}', true);

select lives_ok('select public.get_org_analytics(pg_temp.org())', 'the owner can read the organization');
select is(jsonb_array_length(public.get_org_analytics(pg_temp.org())->'events'), 3,
  'only this organization''s events are listed');
select is(
  (select jsonb_agg(e.item->>'title' order by e.idx)
     from jsonb_array_elements(public.get_org_analytics(pg_temp.org())->'events') with ordinality as e(item, idx)),
  '["Gamma","Beta","Alpha"]'::jsonb,
  'events come with the latest start first'
);
select is(
  (public.get_org_analytics(pg_temp.org())->'events'->2) - 'starts_at' - 'ends_at',
  '{
    "id":"44444600-0000-4000-8000-000000000001","title":"Alpha","status":"published",
    "timezone":"America/Asuncion","currency":"USD","capacity":40,
    "entries_sold":5,"revenue_minor":"8000","awaiting_review":1,"entries_admitted":3,
    "ticket_types":[
      {"id":"55554600-0000-4000-8000-000000000001","name":"General","price_minor":2000,"entries_sold":4,"capacity":30,"stock_left":22},
      {"id":"55554600-0000-4000-8000-000000000002","name":"VIP","price_minor":5000,"entries_sold":1,"capacity":10,"stock_left":9}
    ]
  }'::jsonb,
  'a group pass counts its entries, a comp counts no revenue, an undone scan and an unapproved order''s scan admit nobody'
);
select is(
  array[
    (public.get_org_analytics(pg_temp.org())->'events'->2->>'starts_at')::timestamptz,
    (public.get_org_analytics(pg_temp.org())->'events'->2->>'ends_at')::timestamptz
  ],
  array['2026-12-20 21:00Z'::timestamptz, '2026-12-21 03:00Z'::timestamptz],
  'each event carries its start and end'
);
select is(
  (public.get_org_analytics(pg_temp.org())->'events'->1) - 'starts_at' - 'ends_at',
  '{
    "id":"44444600-0000-4000-8000-000000000002","title":"Beta","status":"published",
    "timezone":"America/Asuncion","currency":"PYG","capacity":100,
    "entries_sold":3,"revenue_minor":"150000","awaiting_review":0,"entries_admitted":0,
    "ticket_types":[
      {"id":"55554600-0000-4000-8000-000000000003","name":"General","price_minor":50000,"entries_sold":3,"capacity":100,"stock_left":97}
    ]
  }'::jsonb,
  'a cash sale counts its revenue in the event''s own currency'
);
select is(
  (public.get_org_analytics(pg_temp.org())->'events'->0) - 'starts_at' - 'ends_at',
  '{
    "id":"44444600-0000-4000-8000-000000000003","title":"Gamma","status":"draft",
    "timezone":"America/Asuncion","currency":"USD","capacity":0,
    "entries_sold":0,"revenue_minor":"0","awaiting_review":0,"entries_admitted":0,
    "ticket_types":[]
  }'::jsonb,
  'an empty draft is listed with zeros'
);
select is(public.get_org_analytics(pg_temp.org())->'totals_by_currency',
  '[
    {"currency":"PYG","events":1,"entries_sold":3,"revenue_minor":"150000"},
    {"currency":"USD","events":2,"entries_sold":5,"revenue_minor":"8000"}
  ]'::jsonb,
  'totals are kept per currency and never added across currencies'
);
select is(public.get_org_analytics(pg_temp.org())->'awaiting_review', '1'::jsonb,
  'the organization-wide awaiting count is the proofs waiting for review');
select is(public.get_org_analytics(pg_temp.org())->'entries_admitted', '3'::jsonb,
  'the organization-wide admitted count leaves out the foreign event');
select ok((
  select bool_and(
           (e.item->>'entries_sold')::bigint = (sales.report->'totals'->>'entries_sold')::bigint
       and e.item->>'revenue_minor' = sales.report->'totals'->>'revenue_minor'
       and (e.item->>'awaiting_review')::bigint = (sales.report->'orders_by_status'->>'proof_submitted')::bigint
       and (e.item->>'entries_admitted')::bigint = (door.report->'progress'->>'admitted')::bigint)
    from jsonb_array_elements(public.get_org_analytics(pg_temp.org())->'events') as e(item)
   cross join lateral (select public.get_event_sales_analytics((e.item->>'id')::uuid) as report) sales
   cross join lateral (
     select public.get_event_door_analytics((e.item->>'id')::uuid, null, null, null, null) as report
   ) door
), 'every event''s figures equal the per-event functions'' own');

select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000002","role":"authenticated"}', true);
select lives_ok('select public.get_org_analytics(pg_temp.org())', 'a manager can read the organization');

select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok('select public.get_org_analytics(pg_temp.org())', '42501', 'not allowed', 'payment reviewers cannot read organization analytics');

select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000004","role":"authenticated"}', true);
select throws_ok('select public.get_org_analytics(pg_temp.org())', '42501', 'not allowed', 'door staff cannot read organization analytics');

select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000005","role":"authenticated"}', true);
select throws_ok('select public.get_org_analytics(pg_temp.org())', '42501', 'not allowed', 'promoters cannot read organization analytics');

select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000006","role":"authenticated"}', true);
select throws_ok('select public.get_org_analytics(pg_temp.org())', '42501', 'not allowed', 'another organization''s owner cannot read this one');
select is(public.get_org_analytics('22224600-0000-4000-8000-000000000002')->'totals_by_currency',
  '[{"currency":"USD","events":1,"entries_sold":9,"revenue_minor":"9000"}]'::jsonb,
  'and reads only their own organization''s figures');

select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000007","role":"authenticated"}', true);
select throws_ok('select public.get_org_analytics(pg_temp.org())', '42501', 'not allowed', 'a platform admin who is not a member is refused');
select throws_ok('select public.get_org_analytics(null)', '42501', 'not allowed', 'a missing organization id is refused');
select throws_ok('select public.get_org_analytics(''00000000-0000-0000-0000-000000000000'')',
  '42501', 'not allowed', 'an unknown organization is refused with the same words');

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok('select public.get_org_analytics(pg_temp.org())', '28000', 'not authenticated', 'a caller without a user is refused first');

reset role;
select is((select provolatile::text from pg_proc where oid = to_regprocedure('public.get_org_analytics(uuid)')),
  's', 'the analytics RPC is a stable read');

select * from finish();
rollback;
