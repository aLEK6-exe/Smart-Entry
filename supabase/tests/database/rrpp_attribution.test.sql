-- All test data rolls back. Apply the pending migration on the local stack first.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users (id, aud, role, email) values
  ('41000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'owner@rrpp.test'),
  ('41000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'invitee@rrpp.test'),
  ('41000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'promoter@rrpp.test'),
  ('41000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'inactive@rrpp.test'),
  ('41000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'foreign@rrpp.test'),
  ('41000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'review@rrpp.test'),
  ('41000000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', 'manager@rrpp.test');

insert into public.organizations (id, name, slug) values
  ('42000000-0000-4000-8000-000000000001', 'RRPP Team', 'pgtap-rrpp-team'),
  ('42000000-0000-4000-8000-000000000002', 'Other RRPP Team', 'pgtap-rrpp-other');

insert into public.memberships (id, org_id, user_id, role, active, rrpp_code) values
  ('43000000-0000-4000-8000-000000000001', '42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000001', 'owner', true, null),
  ('43000000-0000-4000-8000-000000000003', '42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000003', 'rrpp', true, 'PROMO123'),
  ('43000000-0000-4000-8000-000000000004', '42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000004', 'rrpp', false, 'DISABLED'),
  ('43000000-0000-4000-8000-000000000005', '42000000-0000-4000-8000-000000000002', '41000000-0000-4000-8000-000000000005', 'rrpp', true, 'FOREIGN'),
  ('43000000-0000-4000-8000-000000000006', '42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000006', 'payment_reviewer', true, null),
  ('43000000-0000-4000-8000-000000000007', '42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000007', 'manager', true, null);

insert into public.events (id, org_id, slug, title, starts_at, ends_at, status) values
  ('44000000-0000-4000-8000-000000000001', '42000000-0000-4000-8000-000000000001', 'pgtap-rrpp-event', 'RRPP Event', now() + interval '1 day', now() + interval '2 days', 'published'),
  ('44000000-0000-4000-8000-000000000002', '42000000-0000-4000-8000-000000000001', 'pgtap-rrpp-event-two', 'Second Event', now() + interval '1 day', now() + interval '2 days', 'published');

insert into public.ticket_types (id, event_id, name, price_minor, quantity)
values ('45000000-0000-4000-8000-000000000001', '44000000-0000-4000-8000-000000000001', 'General', 50000, 40);

create temporary table rrpp_invite_token (token text);
grant select, insert on rrpp_invite_token to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
insert into rrpp_invite_token
select invite_token from public.create_invitation('42000000-0000-4000-8000-000000000001', 'rrpp', 'invitee@rrpp.test');
select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select public.accept_invitation((select token from rrpp_invite_token))$$,
  'P0001', 'email_mismatch', 'RRPP email invitation remains bound to the intended account');
select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select lives_ok($$select public.accept_invitation((select token from rrpp_invite_token))$$,
  'the intended account can accept the RRPP invite');
select ok((select rrpp_code ~ '^[A-Z0-9]{16}$' from public.memberships
  where user_id = '41000000-0000-4000-8000-000000000002'), 'the new RRPP can read their generated code');

select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.change_member_role('43000000-0000-4000-8000-000000000006', 'rrpp')$$,
  'assigning an existing member the RRPP role succeeds');
select ok((select rrpp_code ~ '^[A-Z0-9]{16}$' from public.memberships
  where id = '43000000-0000-4000-8000-000000000006'), 'the new role receives a code');
select is((select count(distinct rrpp_code) from public.memberships
  where org_id = '42000000-0000-4000-8000-000000000001' and active and role = 'rrpp'),
  3::bigint, 'active RRPP codes are unique within the organization');
select lives_ok($$select public.change_member_role('43000000-0000-4000-8000-000000000006', 'payment_reviewer')$$,
  'the organizer can return the member to payment reviewer');
select is((select rrpp_code from public.memberships where id = '43000000-0000-4000-8000-000000000006'),
  null::text, 'moving away from RRPP clears the code');
reset role;

create temporary table rrpp_checkouts (label text primary key, id uuid);
grant select, insert on rrpp_checkouts to service_role, authenticated;

select function_privs_are('public', 'create_order',
  array['uuid', 'text', 'text', 'text', 'text', 'jsonb', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot execute checkout directly');
select function_privs_are('public', 'create_order',
  array['uuid', 'text', 'text', 'text', 'text', 'jsonb', 'text', 'text'], 'authenticated', array[]::text[],
  'authenticated users cannot execute the buyer RPC directly');

set local role service_role;
insert into rrpp_checkouts
select label, (public.create_order(
  '44000000-0000-4000-8000-000000000001', 'Buyer', label || '@rrpp.test', phone, null,
  '[{"ticket_type_id":"45000000-0000-4000-8000-000000000001","quantity":2}]',
  null, code
) ->> 'id')::uuid
from (values
  ('valid', '+595981000001', ' promo123 '),
  ('foreign', '+595981000002', 'FOREIGN'),
  ('inactive', '+595981000003', 'DISABLED'),
  ('unknown', '+595981000004', 'UNKNOWN'),
  ('malformed', '+595981000005', 'malformed/code')
) cases(label, phone, code);

insert into rrpp_checkouts
select 'legacy', (public.create_order(
  '44000000-0000-4000-8000-000000000001', 'Buyer', 'legacy@rrpp.test', '+595981000006', null,
  '[{"ticket_type_id":"45000000-0000-4000-8000-000000000001","quantity":2}]'
) ->> 'id')::uuid;
reset role;

select is((select rrpp_membership_id from public.orders where id = (select id from rrpp_checkouts where label = 'valid')),
  '43000000-0000-4000-8000-000000000003'::uuid, 'a valid code attributes the order in the checkout transaction');
select is((select total_minor from public.orders where id = (select id from rrpp_checkouts where label = 'valid')),
  100000::bigint, 'attribution keeps normal entry pricing');
select is((select count(*) from public.orders o join rrpp_checkouts r on r.id = o.id
  where r.label <> 'valid' and o.rrpp_membership_id is null), 5::bigint,
  'foreign, inactive, unknown, malformed and absent codes all leave ordinary orders');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is((select count(*) from public.rrpp_orders), 1::bigint, 'the promoter can read the attributed order through their own view');
select is((select sum(quantity) from public.rrpp_order_items), 2::bigint, 'the promoter view counts entries');
select throws_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000001', (select id from rrpp_checkouts where label = 'valid'), null)$$,
  '42501', 'not allowed', 'the promoter cannot clear attribution');
select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000001', (select id from rrpp_checkouts where label = 'valid'), null)$$,
  '42501', 'not allowed', 'review permission does not allow reassignment');

select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000007","role":"authenticated"}', true);
select throws_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000002', (select id from rrpp_checkouts where label = 'valid'), null)$$,
  '42501', 'not allowed', 'the submitted event must own the order');
select throws_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000001', (select id from rrpp_checkouts where label = 'valid'), '43000000-0000-4000-8000-000000000005')$$,
  '22023', 'rrpp_not_available', 'cannot reassign to an RRPP from another organization');
select throws_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000001', (select id from rrpp_checkouts where label = 'valid'), '43000000-0000-4000-8000-000000000004')$$,
  '22023', 'rrpp_not_available', 'cannot reassign to an inactive RRPP');
select lives_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000001', (select id from rrpp_checkouts where label = 'legacy'), '43000000-0000-4000-8000-000000000003')$$,
  'manager can attribute an existing order');
select lives_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000001', (select id from rrpp_checkouts where label = 'legacy'), '43000000-0000-4000-8000-000000000003')$$,
  'repeating the same attribution is harmless');

select set_config('request.jwt.claims', '{"sub":"41000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.reassign_order_rrpp('44000000-0000-4000-8000-000000000001', (select id from rrpp_checkouts where label = 'legacy'), null)$$,
  'owner can clear attribution');
select is((select rrpp_membership_id from public.orders where id = (select id from rrpp_checkouts where label = 'legacy')),
  null::uuid, 'the cleared attribution is stored');
select is((select count(*) from public.audit_log
  where action = 'order.rrpp_reassigned' and entity_id = (select id from rrpp_checkouts where label = 'legacy')),
  2::bigint, 'only the two real changes produce audit rows');
reset role;

select * from finish();
rollback;
