begin;
create extension if not exists pgtap with schema extensions;
set local timezone to 'UTC';
select plan(20);

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-000000ad0101', 'authenticated', 'authenticated', 'owner-agenda@test.dev'),
  ('00000000-0000-0000-0000-000000ad0102', 'authenticated', 'authenticated', 'manager-agenda@test.dev'),
  ('00000000-0000-0000-0000-000000ad0103', 'authenticated', 'authenticated', 'reviewer-agenda@test.dev');

insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-000000ad0201', 'Agenda team', 'agenda-test-team', null),
  ('00000000-0000-0000-0000-000000ad0202', 'Suspended agenda team', 'agenda-test-suspended', now());

insert into public.memberships (org_id, user_id, role) values
  ('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0101', 'owner'),
  ('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0102', 'manager'),
  ('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0103', 'payment_reviewer'),
  ('00000000-0000-0000-0000-000000ad0202', '00000000-0000-0000-0000-000000ad0101', 'owner');

insert into public.events
  (id, org_id, title, slug, starts_at, ends_at, timezone, city, category, status, listed_publicly, unlisted_by_admin_at)
select fixtures.id::uuid, fixtures.org_id::uuid, 'Agenda Test', fixtures.slug,
       date_trunc('day', now()) + fixtures.starts, date_trunc('day', now()) + fixtures.ends,
       'America/Asuncion', fixtures.city, 'Agenda Test Music', fixtures.status::public.event_status,
       fixtures.listed, fixtures.unlisted
from (values
  ('00000000-0000-0000-0000-000000ad0301', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-night',
    interval '2 days 1 hour', interval '2 days 6 hours', 'Asunción', 'published', true, null::timestamptz),
  ('00000000-0000-0000-0000-000000ad0302', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-day',
    interval '2 days 1 hour', interval '2 days 7 hours', 'Luque 100%', 'published', true, null),
  ('00000000-0000-0000-0000-000000ad0303', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-unlisted',
    interval '2 days', interval '3 days', 'Asunción', 'published', false, null),
  ('00000000-0000-0000-0000-000000ad0304', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-draft',
    interval '2 days', interval '3 days', 'Asunción', 'draft', true, null),
  ('00000000-0000-0000-0000-000000ad0305', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-ended',
    interval '2 days', interval '3 days', 'Asunción', 'ended', true, null),
  ('00000000-0000-0000-0000-000000ad0306', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-closed',
    interval '2 days', interval '3 days', 'Asunción', 'sales_closed', true, null),
  ('00000000-0000-0000-0000-000000ad0307', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-cancelled',
    interval '2 days', interval '3 days', 'Asunción', 'cancelled', true, null),
  ('00000000-0000-0000-0000-000000ad0308', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-past',
    interval '-2 days', interval '-1 day', 'Asunción', 'published', true, null),
  ('00000000-0000-0000-0000-000000ad0309', '00000000-0000-0000-0000-000000ad0201', 'agenda-test-moderated',
    interval '2 days', interval '3 days', 'Asunción', 'published', true, now()),
  ('00000000-0000-0000-0000-000000ad0310', '00000000-0000-0000-0000-000000ad0202', 'agenda-test-suspended',
    interval '2 days', interval '3 days', 'Asunción', 'published', true, null)
) as fixtures(id, org_id, slug, starts, ends, city, status, listed, unlisted);

select ok(not has_table_privilege('anon', 'public.events', 'select'), 'anonymous callers cannot read the events table');
select ok(not has_function_privilege('anon', 'public.set_event_agenda_listing(uuid,uuid,boolean)', 'execute'),
  'anonymous callers cannot change the preference');
select ok(
  (select not (to_jsonb(entry) ?| array['org_id', 'bank_details_override', 'created_by'])
   from public.list_public_agenda(p_category => 'agenda test', p_limit => 1) entry),
  'the agenda omits internal event fields');

set local role anon;
select results_eq(
  $$ select slug from public.list_public_agenda(p_category => 'agenda test') $$,
  array['agenda-test-day', 'agenda-test-night'],
  'the public projection includes only eligible events and breaks start-time ties by slug'
);
select results_eq(
  $$ select slug from public.list_public_agenda(p_date => current_date + 1, p_city => 'ASUN', p_category => 'MUSIC') $$,
  array['agenda-test-night'],
  'date uses the event-local start day and combines with case-insensitive city and category'
);
select is_empty(
  $$ select slug from public.list_public_agenda(p_date => current_date + 2, p_category => 'agenda test') $$,
  'the UTC date is not the start day for the fixture events'
);
select results_eq(
  $$ select slug from public.list_public_agenda(p_city => '%', p_category => 'agenda test') $$,
  array['agenda-test-day'],
  'a percent character in a city filter is literal'
);
select results_eq(
  $$ select slug from public.list_public_agenda(p_category => 'agenda test', p_offset => 1, p_limit => 1) $$,
  array['agenda-test-night'],
  'pagination preserves the filtered ordering'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000ad0103","role":"authenticated"}', true);
select throws_ok(
  $$ select public.set_event_agenda_listing('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0303', true) $$,
  '42501', 'not allowed', 'a reviewer cannot opt an event in'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000ad0101","role":"authenticated"}', true);
select throws_ok(
  $$ select public.set_event_agenda_listing('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0310', true) $$,
  'P0002', 'event_not_found', 'the mutation binds the event to the supplied organization'
);
select throws_ok(
  $$ select public.set_event_agenda_listing('00000000-0000-0000-0000-000000ad0202', '00000000-0000-0000-0000-000000ad0310', false) $$,
  '42501', 'not allowed', 'a suspended organization cannot change the preference'
);
select throws_ok(
  $$ select public.set_event_agenda_listing('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0307', false) $$,
  '55000', 'event_locked', 'a cancelled event cannot be edited'
);
select lives_ok(
  $$ select public.set_event_agenda_listing('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0303', true) $$,
  'an owner can opt an event in'
);
select lives_ok(
  $$ select public.set_event_agenda_listing('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0303', true) $$,
  'repeating a saved preference is harmless'
);
select is(
  (select count(*)::integer from public.list_public_agenda(p_category => 'agenda test') where slug = 'agenda-test-unlisted'),
  1, 'an opted-in published event is visible immediately'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000ad0102","role":"authenticated"}', true);
select lives_ok(
  $$ select public.set_event_agenda_listing('00000000-0000-0000-0000-000000ad0201', '00000000-0000-0000-0000-000000ad0303', false) $$,
  'a manager can opt an event out'
);
select is_empty(
  $$ select slug from public.list_public_agenda(p_category => 'agenda test') where slug = 'agenda-test-unlisted' $$,
  'the event disappears from the agenda'
);
select ok(
  public.get_public_event('agenda-test-unlisted') is not null,
  'opting out leaves the direct purchase link working'
);

reset role;
select is(
  (select count(*)::integer from public.audit_log
   where event_id = '00000000-0000-0000-0000-000000ad0303' and action = 'event.agenda_listing_updated'),
  2, 'only the two actual changes were audited'
);
select ok(
  (select unlisted_by_admin_at is not null from public.events where slug = 'agenda-test-moderated'),
  'the moderation override is retained'
);

select * from finish();
rollback;
