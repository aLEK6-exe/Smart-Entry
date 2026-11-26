begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-000000ae0101', 'authenticated', 'authenticated', 'moderation-admin@test.dev'),
  ('00000000-0000-0000-0000-000000ae0102', 'authenticated', 'authenticated', 'moderation-owner@test.dev');
insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-000000ae0101');
insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-000000ae0201', 'Moderation team', 'moderation-test-team'),
  ('00000000-0000-0000-0000-000000ae0202', 'Other moderation team', 'moderation-test-other');
insert into public.memberships (org_id, user_id, role) values
  ('00000000-0000-0000-0000-000000ae0201', '00000000-0000-0000-0000-000000ae0102', 'owner');
insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, listed_publicly)
values ('00000000-0000-0000-0000-000000ae0301', '00000000-0000-0000-0000-000000ae0201',
  'Moderation event', 'moderation-test-event', now() + interval '1 day', now() + interval '2 days', 'published', true);

select ok(not has_function_privilege('anon', 'public.is_platform_admin()', 'execute'), 'anonymous cannot use the admin gate');
select ok(not has_function_privilege('anon', 'public.moderate_event_listing(uuid,uuid,boolean)', 'execute'),
  'anonymous cannot moderate events');
select ok(not has_function_privilege('anon', 'public.moderate_organization(uuid,boolean)', 'execute'),
  'anonymous cannot moderate organizations');
select ok(not has_column_privilege('authenticated', 'public.events', 'unlisted_by_admin_at', 'update')
  and not has_column_privilege('authenticated', 'public.organizations', 'suspended_at', 'update'),
  'moderation markers require the audited functions');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000ae0102","role":"authenticated"}', true);
select is(public.is_platform_admin(), false, 'an organizer is not a platform administrator');
select throws_ok(
  $$select public.moderate_event_listing('00000000-0000-0000-0000-000000ae0201', '00000000-0000-0000-0000-000000ae0301', true)$$,
  '42501', 'not allowed', 'an owner cannot moderate their own event');
select throws_ok(
  $$select public.moderate_organization('00000000-0000-0000-0000-000000ae0201', true)$$,
  '42501', 'not allowed', 'an owner cannot suspend their own organization');
select is((select count(*) from public.organizations where slug = 'moderation-test-other'), 0::bigint,
  'the organizer cannot browse another organization');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000ae0101","role":"authenticated"}', true);
select is(public.is_platform_admin(), true, 'the platform administrator passes the gate');
select is((select count(*) from public.organizations where slug like 'moderation-test-%'), 2::bigint,
  'the administrator can browse organizations without a membership');
select throws_ok(
  $$select public.moderate_event_listing('00000000-0000-0000-0000-000000ae0202', '00000000-0000-0000-0000-000000ae0301', true)$$,
  'P0002', 'event_not_found', 'the administrator must supply the event organization');
select lives_ok(
  $$select public.moderate_event_listing('00000000-0000-0000-0000-000000ae0201', '00000000-0000-0000-0000-000000ae0301', true)$$,
  'the administrator can unlist an event');
select lives_ok(
  $$select public.moderate_event_listing('00000000-0000-0000-0000-000000ae0201', '00000000-0000-0000-0000-000000ae0301', true)$$,
  'repeating an unlist is harmless');
select ok((select listed_publicly and unlisted_by_admin_at is not null
  from public.events where slug = 'moderation-test-event'), 'unlisting preserves the organizer preference');
select is_empty(
  $$select slug from public.list_public_agenda() where slug = 'moderation-test-event'$$,
  'the unlisted event is absent from the agenda');
select ok(public.get_public_event('moderation-test-event') is not null,
  'the unlisted event keeps its direct public page');

select lives_ok(
  $$select public.moderate_organization('00000000-0000-0000-0000-000000ae0201', true)$$,
  'the administrator can suspend an organization');
select ok(public.get_public_event('moderation-test-event') is null,
  'suspension hides the direct public page');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000ae0102","role":"authenticated"}', true);
select is((select count(*) from public.organizations where slug = 'moderation-test-team'), 0::bigint,
  'suspension blocks member access to the organization');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000ae0101","role":"authenticated"}', true);
select lives_ok(
  $$select public.moderate_organization('00000000-0000-0000-0000-000000ae0201', false)$$,
  'the administrator can reinstate an organization');
select ok((select suspended_at is null from public.organizations where slug = 'moderation-test-team')
  and (select unlisted_by_admin_at is not null from public.events where slug = 'moderation-test-event'),
  'reinstatement preserves the event override');
select lives_ok(
  $$select public.moderate_event_listing('00000000-0000-0000-0000-000000ae0201', '00000000-0000-0000-0000-000000ae0301', false)$$,
  'the administrator can remove the event override');
select ok((select listed_publicly and unlisted_by_admin_at is null
  from public.events where slug = 'moderation-test-event'), 'removing the override preserves opt-in');
select results_eq(
  $$select action from public.audit_log where org_id = '00000000-0000-0000-0000-000000ae0201'
    and actor_id = '00000000-0000-0000-0000-000000ae0101' order by id$$,
  array['event.unlisted_by_admin', 'organization.suspended', 'organization.reinstated', 'event.listing_restored'],
  'the audit records one action per actual change and the authenticated actor');

select * from finish();
rollback;
