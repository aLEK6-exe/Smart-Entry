begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

insert into auth.users (id, aud, role, email) values
  ('11114700-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'moderator@test.dev'),
  ('11114700-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'moderation-owner@test.dev');
insert into public.platform_admins (user_id) values ('11114700-0000-4000-8000-000000000001');
insert into public.organizations (id, slug, name) values
  ('22224700-0000-4000-8000-000000000001', 'pgtap-moderation', 'Moderation test'),
  ('22224700-0000-4000-8000-000000000002', 'pgtap-moderation-other', 'Other organization');
insert into public.memberships (org_id, user_id, role) values
  ('22224700-0000-4000-8000-000000000001', '11114700-0000-4000-8000-000000000002', 'owner');
insert into public.events (id, org_id, slug, title, starts_at, ends_at, status, listed_publicly) values
  ('44444700-0000-4000-8000-000000000001', '22224700-0000-4000-8000-000000000001',
   'pgtap-moderation-event', 'Moderation event', now() + interval '2 days', now() + interval '3 days', 'published', true),
  ('44444700-0000-4000-8000-000000000002', '22224700-0000-4000-8000-000000000001',
   'pgtap-moderation-opt-out', 'Organizer opted out', now() + interval '2 days', now() + interval '3 days', 'published', false),
  ('44444700-0000-4000-8000-000000000003', '22224700-0000-4000-8000-000000000002',
   'pgtap-moderation-other-event', 'Other event', now() + interval '2 days', now() + interval '3 days', 'published', true);
insert into public.ticket_types (id, event_id, name, price_minor, quantity)
values ('55554700-0000-4000-8000-000000000001', '44444700-0000-4000-8000-000000000001', 'General', 100, 10);

set local role anon;
select throws_ok($$select public.is_platform_admin()$$, '42501', null, 'Anonymous role cannot call the status RPC');
select throws_ok(
  $$select public.set_platform_org_suspended('22224700-0000-4000-8000-000000000001', true)$$,
  '42501', null, 'Anonymous visitors cannot suspend organizations');
select throws_ok(
  $$select public.set_platform_event_unlisted('22224700-0000-4000-8000-000000000001', '44444700-0000-4000-8000-000000000001', true)$$,
  '42501', null, 'Anonymous visitors cannot unlist events');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11114700-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(public.is_platform_admin(), false, 'An organizer owner is not a platform administrator');
select throws_ok(
  $$select public.set_platform_org_suspended('22224700-0000-4000-8000-000000000001', true)$$,
  '42501', 'not allowed', 'Owners cannot use the platform suspension action');
select throws_ok(
  $$select public.set_platform_event_unlisted('22224700-0000-4000-8000-000000000001', '44444700-0000-4000-8000-000000000001', true)$$,
  '42501', 'not allowed', 'Owners cannot override visibility through the platform action');
select ok(not has_column_privilege('authenticated', 'public.events', 'unlisted_by_admin_at', 'UPDATE'),
  'No browser role can bypass the audited event action with a column update');
select ok(not has_column_privilege('authenticated', 'public.organizations', 'suspended_at', 'UPDATE'),
  'No browser role can bypass the audited organization action with a column update');

select set_config('request.jwt.claims', '{"sub":"11114700-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.is_platform_admin(), true, 'A platform administrator can discover their own role');
select throws_ok(
  $$select public.set_platform_event_unlisted('22224700-0000-4000-8000-000000000001', '44444700-0000-4000-8000-000000000003', true)$$,
  'P0002', 'event not found', 'The selected event must belong to the submitted organization');
select throws_ok(
  $$select public.set_platform_org_suspended('22224700-0000-4000-8000-000000000003', true)$$,
  'P0002', 'organization not found', 'A missing organization is not reported as successfully suspended');
select lives_ok(
  $$select public.set_platform_event_unlisted('22224700-0000-4000-8000-000000000001', '44444700-0000-4000-8000-000000000001', true)$$,
  'A platform administrator can unlist an event');
select lives_ok(
  $$select public.set_platform_event_unlisted('22224700-0000-4000-8000-000000000001', '44444700-0000-4000-8000-000000000001', true)$$,
  'Retrying the same unlisting succeeds');
select is(
  (select listed_publicly from public.events where id = '44444700-0000-4000-8000-000000000001'),
  true, 'Moderation preserves the organizer’s opt-in preference');
select ok(
  not exists (select from public.get_public_agenda() where slug = 'pgtap-moderation-event'),
  'An unlisted event disappears from the public agenda');
select ok(public.get_public_event('pgtap-moderation-event') is not null,
  'Unlisting leaves the published event available by shared link');

select lives_ok(
  $$select public.set_platform_org_suspended('22224700-0000-4000-8000-000000000001', true)$$,
  'A platform administrator can suspend an organization');
select set_config('request.jwt.claims', '{"sub":"11114700-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(
  (select count(*) from public.organizations where id = '22224700-0000-4000-8000-000000000001'),
  0::bigint, 'A suspended organization is hidden from its owner');
select is(public.get_public_event('pgtap-moderation-event'), null::jsonb,
  'Suspension hides the event from the public');
select ok(public.get_public_event('pgtap-moderation-other-event') is not null,
  'Suspension leaves unrelated organizations available');
reset role;
set local role service_role;
select throws_ok(
  $$select public.create_order('44444700-0000-4000-8000-000000000001', 'Buyer', 'buyer@test.dev', '0971000000', null,
    '[{"ticket_type_id":"55554700-0000-4000-8000-000000000001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale', 'The checkout RPC stops taking orders while the organization is suspended');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11114700-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.set_platform_org_suspended('22224700-0000-4000-8000-000000000001', false)$$,
  'A platform administrator can reinstate the organization');
select ok(
  not exists (select from public.get_public_agenda() where slug = 'pgtap-moderation-event'),
  'Reinstating an organization preserves the event’s moderation restriction');
select lives_ok(
  $$select public.set_platform_event_unlisted('22224700-0000-4000-8000-000000000001', '44444700-0000-4000-8000-000000000001', false)$$,
  'A platform administrator can remove the event restriction');
select ok(
  exists (select from public.get_public_agenda() where slug = 'pgtap-moderation-event')
    and not exists (select from public.get_public_agenda() where slug = 'pgtap-moderation-opt-out'),
  'An eligible event returns to the agenda while an opted-out event stays hidden');
reset role;

select is(
  (select array_agg(action order by id) from public.audit_log where org_id = '22224700-0000-4000-8000-000000000001'),
  array['event.unlisted', 'organization.suspended', 'organization.reinstated', 'event.relisted'],
  'Only effective moderation changes were audited');
select is(
  (select count(*) from public.audit_log where org_id = '22224700-0000-4000-8000-000000000001'
    and actor_id = '11114700-0000-4000-8000-000000000001'),
  4::bigint, 'Every moderation audit entry identifies the platform administrator');

select * from finish();
rollback;
