begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

insert into auth.users (id, aud, role, email)
select ('11110000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated',
       'commission-' || n || '@example.test'
from generate_series(1, 4) n;

insert into public.organizations (id, name, slug) values
  ('11120000-0000-4000-8000-000000000001', 'Commission Team', 'pgtap-commission'),
  ('11120000-0000-4000-8000-000000000002', 'Foreign Team', 'pgtap-commission-foreign');
insert into public.memberships (id, org_id, user_id, role, rrpp_code) values
  ('11130000-0000-4000-8000-000000000001', '11120000-0000-4000-8000-000000000001', '11110000-0000-4000-8000-000000000001', 'manager', null),
  ('11130000-0000-4000-8000-000000000002', '11120000-0000-4000-8000-000000000001', '11110000-0000-4000-8000-000000000002', 'rrpp', 'COMMPROMOA'),
  ('11130000-0000-4000-8000-000000000003', '11120000-0000-4000-8000-000000000001', '11110000-0000-4000-8000-000000000003', 'rrpp', 'COMMPROMOB'),
  ('11130000-0000-4000-8000-000000000004', '11120000-0000-4000-8000-000000000002', '11110000-0000-4000-8000-000000000004', 'owner', null),
  ('11130000-0000-4000-8000-000000000005', '11120000-0000-4000-8000-000000000002', '11110000-0000-4000-8000-000000000003', 'rrpp', 'COMMPROMOF');

insert into public.events (id, org_id, slug, title, starts_at, ends_at, status) values
  ('11140000-0000-4000-8000-000000000001', '11120000-0000-4000-8000-000000000001', 'pgtap-commission-event', 'Commission Event', now() + interval '1 day', now() + interval '2 days', 'published');
insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('11150000-0000-4000-8000-000000000001', '11140000-0000-4000-8000-000000000001', 'General', 1030, 40);
insert into public.orders (id, event_id, rrpp_membership_id, reference, buyer_name, buyer_email,
  buyer_phone, status, source, total_minor, currency, expires_at)
select ('11160000-0000-4000-8000-00000000000' || n)::uuid,
  '11140000-0000-4000-8000-000000000001', '11130000-0000-4000-8000-000000000002',
  'COMMISSION' || n, 'Buyer', 'commission-buyer@example.test', '+595981000000',
  state::public.order_status, source::public.order_source, total, 'PYG', now() + interval '1 hour'
from (values
  (1, 'proof_submitted', 'buyer', 4120),
  (2, 'proof_submitted', 'buyer', 1030),
  (3, 'proof_submitted', 'comp', 0),
  (4, 'approved', 'buyer', 1030),
  (5, 'proof_submitted', 'buyer', 1030),
  (6, 'proof_submitted', 'buyer', 1030),
  (7, 'proof_submitted', 'buyer', 0)
) as fixtures(n, state, source, total);
insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode)
select id, event_id, '11150000-0000-4000-8000-000000000001',
  case when reference = 'COMMISSION1' then 4 else 1 end,
  case when total_minor = 0 then 0 else 1030 end,
  case when reference = 'COMMISSION1' then 'group' else 'separate' end::public.delivery_mode
from public.orders where event_id = '11140000-0000-4000-8000-000000000001';

select ok(not has_function_privilege('anon', 'public.rrpp_commission_statement(uuid,uuid)', 'execute'),
  'anonymous callers cannot read the statement');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11110000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', 'fixed', 200, 'PYG')$$,
  'the event organizer can set a fixed per-entry commission');
select throws_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', 'percentage', 10001, null)$$,
  '22023', 'commission_rule_invalid', 'a rate above 100 percent is rejected');
select throws_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', 'fixed', 200, null)$$,
  '22023', 'commission_rule_invalid', 'a fixed commission must include a currency');

select lives_ok($$select public.approve_order('11160000-0000-4000-8000-000000000001', 1::smallint)$$,
  'approval issues the group pass and records the commission');
select is((select commission_minor from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')
  where order_reference = 'COMMISSION1'), '800', 'the group pass counts as four entries');
select is((select entries from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')
  where order_reference = 'COMMISSION1'), 4, 'the statement shows those four entries');

reset role;
update public.orders set status = 'approved', reviewed_at = now() where id = '11160000-0000-4000-8000-000000000003';
set local role authenticated;
select lives_ok($$select public.approve_order('11160000-0000-4000-8000-000000000007', 1::smallint)$$,
  'approval succeeds for a free buyer ticket');
select is((select commission_minor from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')
  where order_reference = 'COMMISSION7'), '200', 'fixed per-entry commission still applies to an eligible free buyer ticket');
reset role;
update public.orders set status = 'voided' where id = '11160000-0000-4000-8000-000000000007';
set local role authenticated;

select lives_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', 'percentage', 250, null)$$,
  'the organizer can set 2.50 percent');
select lives_ok($$select public.approve_order('11160000-0000-4000-8000-000000000002', 1::smallint)$$,
  'the next approval uses the new rule');
select is((select commission_minor from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')
  where order_reference = 'COMMISSION2'), '26', 'percentage commission rounds once to the nearest minor unit');
select is((select count(*) from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001',
  '11160000-0000-4000-8000-000000000001')), 1::bigint, 'statement pagination advances past the cursor');

select lives_ok($$select public.reassign_order_rrpp('11140000-0000-4000-8000-000000000001',
  '11160000-0000-4000-8000-000000000001', '11130000-0000-4000-8000-000000000003')$$,
  'organizers retain the ability to correct the sales attribution');
select is((select promoter_code || ':' || commission_minor
  from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001') where order_reference = 'COMMISSION1'),
  'COMMPROMOA:800', 'later rule changes and reassignments preserve the original approval credit');

select lives_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', 'fixed', 200, 'USD')$$,
  'an organization can configure a fixed rule for a specific currency');
select lives_ok($$select public.approve_order('11160000-0000-4000-8000-000000000005', 1::smallint)$$,
  'a fixed rule in a different currency does not block approval');

reset role;
update public.orders set status = 'voided' where id = '11160000-0000-4000-8000-000000000002';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11110000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select results_eq($$select order_reference from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')$$,
  $$values ('COMMISSION1'::text)$$, 'the promoter statement excludes voids, historical approvals, comps and currency mismatches');
select throws_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', null, null, null)$$,
  '42501', 'not allowed', 'promoters cannot edit their own commission');
select set_config('request.jwt.claims', '{"sub":"11110000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is_empty($$select * from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')$$,
  'another active promoter cannot read the approval credit');
select set_config('request.jwt.claims', '{"sub":"11110000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select * from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')$$,
  '42501', 'not allowed', 'an organizer from another organization cannot read the statement');
select throws_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', null, null, null)$$,
  '42501', 'not allowed', 'an organizer from another organization cannot edit the rule');
select set_config('request.jwt.claims', '{"sub":"11110000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000002', 'fixed', 150, 'PYG')$$,
  'the organizer can change the rule for the next approval');
reset role;
update public.memberships set active = false where id = '11130000-0000-4000-8000-000000000002';

set local role authenticated;
select lives_ok($$select public.approve_order('11160000-0000-4000-8000-000000000006', 1::smallint)$$,
  'a pending sale can still be approved after the promoter is removed');
select is((select commission_minor from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')
  where order_reference = 'COMMISSION6'), '150', 'the organizer keeps the already-attributed sale credit when the promoter is removed');
select set_config('request.jwt.claims', '{"sub":"11110000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select * from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')$$,
  '42501', 'not allowed', 'a removed promoter cannot open the private statement');
select set_config('request.jwt.claims', '{"sub":"11110000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.set_rrpp_commission_rule('11130000-0000-4000-8000-000000000003', 'fixed', 125, 'PYG')$$,
  'the organizer can set a commission on the cash sale promoter');
select lives_ok($$select set_config('rrpp_test.cash_order', public.create_comp_cash_order(
  '11140000-0000-4000-8000-000000000001', 'cash', 'Cash Buyer', 'cash-buyer@example.test', '+595981000100',
  null, '[{"ticket_type_id":"11150000-0000-4000-8000-000000000001","quantity":2}]', 1::smallint,
  '11130000-0000-4000-8000-000000000003') ->> 'id', true)$$,
  'a staff cash sale can attribute a promoter as part of approval');
select is((select promoter_code || ':' || commission_minor from public.rrpp_commission_statement('11140000-0000-4000-8000-000000000001')
  where order_id = nullif(current_setting('rrpp_test.cash_order', true), '')::uuid),
  'COMMPROMOB:250', 'the cash approval credits the promoter for both entries');
select throws_ok($$select public.create_comp_cash_order(
  '11140000-0000-4000-8000-000000000001', 'comp', 'Comp Buyer', 'comp-buyer@example.test', '+595981000101',
  null, '[{"ticket_type_id":"11150000-0000-4000-8000-000000000001","quantity":2}]', 1::smallint,
  '11130000-0000-4000-8000-000000000003')$$,
  '22023', 'rrpp_not_available', 'staff cannot attribute a complimentary order during creation');
select throws_ok($$select public.create_comp_cash_order(
  '11140000-0000-4000-8000-000000000001', 'cash', 'Cash Buyer', 'foreign-buyer@example.test', '+595981000102',
  null, '[{"ticket_type_id":"11150000-0000-4000-8000-000000000001","quantity":2}]', 1::smallint,
  '11130000-0000-4000-8000-000000000005')$$,
  '22023', 'rrpp_not_available', 'staff cannot attribute a cash order to a foreign promoter');

reset role;
select * from finish();
rollback;
