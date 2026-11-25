begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

insert into auth.users (id, aud, role, email) values
  ('51100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'owner@rrpp-access.test'),
  ('51100000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'active@rrpp-access.test'),
  ('51100000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'inactive@rrpp-access.test'),
  ('51100000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'foreign@rrpp-access.test');

insert into public.organizations (id, name, slug) values
  ('51200000-0000-4000-8000-000000000001', 'RRPP Ticket Team', 'pgtap-rrpp-tickets'),
  ('51200000-0000-4000-8000-000000000002', 'Foreign RRPP Team', 'pgtap-rrpp-tickets-other');

insert into public.memberships (id, org_id, user_id, role, active, rrpp_code) values
  ('51300000-0000-4000-8000-000000000001', '51200000-0000-4000-8000-000000000001', '51100000-0000-4000-8000-000000000001', 'owner', true, null),
  ('51300000-0000-4000-8000-000000000002', '51200000-0000-4000-8000-000000000001', '51100000-0000-4000-8000-000000000002', 'rrpp', true, 'PROMO123'),
  ('51300000-0000-4000-8000-000000000003', '51200000-0000-4000-8000-000000000001', '51100000-0000-4000-8000-000000000003', 'rrpp', false, 'DISABLED'),
  ('51300000-0000-4000-8000-000000000004', '51200000-0000-4000-8000-000000000002', '51100000-0000-4000-8000-000000000004', 'rrpp', true, 'FOREIGN');

insert into public.events (id, org_id, slug, title, starts_at, ends_at, status) values
  ('51400000-0000-4000-8000-000000000001', '51200000-0000-4000-8000-000000000001', 'pgtap-rrpp-ticket-event', 'RRPP Ticket Event', now() + interval '1 day', now() + interval '2 days', 'published'),
  ('51400000-0000-4000-8000-000000000002', '51200000-0000-4000-8000-000000000001', 'pgtap-rrpp-ticket-other', 'Other Ticket Event', now() + interval '1 day', now() + interval '2 days', 'published');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, sort_order, visibility, is_active) values
  ('51500000-0000-4000-8000-000000000001', '51400000-0000-4000-8000-000000000001', 'General', 50000, 40, 1, 'public', true),
  ('51500000-0000-4000-8000-000000000002', '51400000-0000-4000-8000-000000000001', 'Promoter Ticket', 42500, 40, 2, 'rrpp_only', true),
  ('51500000-0000-4000-8000-000000000003', '51400000-0000-4000-8000-000000000001', 'Hidden Promoter Ticket', 30000, 40, 3, 'rrpp_only', false),
  ('51500000-0000-4000-8000-000000000004', '51400000-0000-4000-8000-000000000001', 'Link Ticket', 40000, 40, 4, 'link_only', true),
  ('51500000-0000-4000-8000-000000000005', '51400000-0000-4000-8000-000000000002', 'Other Promoter Ticket', 37500, 40, 1, 'rrpp_only', true);

create temporary table rrpp_ticket_checkout (id uuid);
grant insert on rrpp_ticket_checkout to service_role;

set local role service_role;
select throws_ok(format($sql$select public.create_order(
  '51400000-0000-4000-8000-000000000001', 'Buyer', 'rejected@rrpp-access.test', '+595981220001', null,
  '[{"ticket_type_id":"51500000-0000-4000-8000-000000000001","quantity":1},
    {"ticket_type_id":"51500000-0000-4000-8000-000000000002","quantity":2}]',
  null, %L
)$sql$, code), '55000', 'ticket_type_not_available', label)
from (values
  (null, 'a mixed cart without a referral cannot reserve an RRPP-only ticket'),
  ('UNKNOWN', 'an unknown referral cannot reserve an RRPP-only ticket'),
  ('bad/code', 'a malformed referral cannot reserve an RRPP-only ticket'),
  ('DISABLED', 'an inactive referral cannot reserve an RRPP-only ticket'),
  ('FOREIGN', 'a foreign referral cannot reserve an RRPP-only ticket')
) cases(code, label);

select throws_ok($$select public.create_order(
  '51400000-0000-4000-8000-000000000001', 'Buyer', 'rejected@rrpp-access.test', '+595981220001', null,
  '[{"ticket_type_id":"51500000-0000-4000-8000-000000000003","quantity":1}]', null, 'PROMO123'
)$$, '55000', 'ticket_type_not_available', 'a valid referral cannot buy a hidden RRPP-only ticket');

select lives_ok($$insert into rrpp_ticket_checkout
select (public.create_order(
  '51400000-0000-4000-8000-000000000001', 'Buyer', 'purchased@rrpp-access.test', '+595981220002', null,
  '[{"ticket_type_id":"51500000-0000-4000-8000-000000000001","quantity":1},
    {"ticket_type_id":"51500000-0000-4000-8000-000000000002","quantity":2}]',
  null, ' promo123 '
) ->> 'id')::uuid$$, 'an active local RRPP code can reserve a mixed cart');
reset role;

select is((select count(*) from public.orders where buyer_email = 'rejected@rrpp-access.test'),
  0::bigint, 'a refused mixed cart leaves no order behind');
select is((select rrpp_membership_id from public.orders where id = (select id from rrpp_ticket_checkout)),
  '51300000-0000-4000-8000-000000000002'::uuid, 'the reserved order is credited to the code owner');
select is((select total_minor from public.orders where id = (select id from rrpp_ticket_checkout)),
  135000::bigint, 'the order uses the public and RRPP-only unit prices');
select is(private.ticket_type_committed('51500000-0000-4000-8000-000000000002'),
  2::bigint, 'only the successful reservation holds RRPP-only stock');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"51100000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order(
  '51400000-0000-4000-8000-000000000001', 'comp', 'Buyer', 'comp@rrpp-access.test', '+595981220003', null,
  '[{"ticket_type_id":"51500000-0000-4000-8000-000000000002","quantity":1}]', 1::smallint
)$$, '55000', 'ticket_type_not_available', 'staff comp orders still require a public or link-only type');
reset role;

set local role anon;
select is(jsonb_path_query_array(public.get_public_event('pgtap-rrpp-ticket-event'), '$.ticket_types[*].name'),
  '["General"]'::jsonb, 'the existing public listing remains public-only');
select is(jsonb_path_query_array(public.get_public_event('pgtap-rrpp-ticket-event', null, ' promo123 '), '$.ticket_types[*].name'),
  '["General", "Promoter Ticket"]'::jsonb, 'the anonymous referred listing shows public and active RRPP-only tickets in order');
select is(jsonb_path_query_array(public.get_public_event('pgtap-rrpp-ticket-event', null, code), '$.ticket_types[*].name'),
  '["General"]'::jsonb, label)
from (values
  ('UNKNOWN', 'an unknown referral leaves the listing public-only'),
  ('DISABLED', 'an inactive referral leaves the listing public-only'),
  ('FOREIGN', 'a foreign referral leaves the listing public-only')
) cases(code, label);
select is(jsonb_path_query_array(public.get_public_event('pgtap-rrpp-ticket-event', '51500000-0000-4000-8000-000000000002', 'PROMO123'), '$.ticket_types[*].price_minor'),
  '[42500]'::jsonb, 'a valid referral opens the RRPP-only direct type with its own price');
select is(jsonb_path_query_array(public.get_public_event('pgtap-rrpp-ticket-event', '51500000-0000-4000-8000-000000000004', 'PROMO123'), '$.ticket_types[*].name'),
  '["Link Ticket"]'::jsonb, 'an existing link-only ticket still opens by direct link with a referral');
select is(jsonb_path_query_array(public.get_public_event('pgtap-rrpp-ticket-event', '51500000-0000-4000-8000-000000000002', 'FOREIGN'), '$.ticket_types[*].name'),
  '[]'::jsonb, 'a foreign referral cannot expose the RRPP-only direct type');
select is(jsonb_path_query_array(public.get_public_event('pgtap-rrpp-ticket-event', '51500000-0000-4000-8000-000000000005', 'PROMO123'), '$.ticket_types[*].name'),
  '[]'::jsonb, 'a valid referral cannot expose a direct type from another event');
reset role;

select * from finish();
rollback;
