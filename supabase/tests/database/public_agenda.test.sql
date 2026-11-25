begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users (id, aud, role, email)
select id::uuid, 'authenticated', 'authenticated', email
from (values
  ('11114600-0000-4000-8000-000000000001', 'agenda-owner@test.dev'),
  ('11114600-0000-4000-8000-000000000002', 'agenda-manager@test.dev'),
  ('11114600-0000-4000-8000-000000000003', 'agenda-reviewer@test.dev')
) as users(id, email);

insert into public.organizations (id, slug, name, suspended_at) values
  ('22224600-0000-4000-8000-000000000001', 'pgtap-agenda', 'Agenda test', null),
  ('22224600-0000-4000-8000-000000000002', 'pgtap-agenda-suspended', 'Suspended', now());

insert into public.memberships (org_id, user_id, role) values
  ('22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000001', 'owner'),
  ('22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000002', 'manager'),
  ('22224600-0000-4000-8000-000000000001', '11114600-0000-4000-8000-000000000003', 'payment_reviewer');

insert into public.events
  (id, org_id, slug, title, status, starts_at, ends_at, venue_name, city, category, listed_publicly, unlisted_by_admin_at)
select ('44444600-0000-4000-8000-00000000000' || n)::uuid,
       ('22224600-0000-4000-8000-00000000000' || org)::uuid,
       'pgtap-agenda-' || slug, slug, status::public.event_status,
       starts_at, starts_at + interval '2 hours', 'Venue', city, category, listed, unlisted
from (values
  (1, 1, 'music', 'published', '2099-01-03 01:00Z'::timestamptz, 'Asunción', 'Música', true, null::timestamptz),
  (2, 1, 'theatre', 'published', '2099-01-03 22:00Z', 'Luque', 'Teatro', true, null),
  (3, 1, 'private', 'published', '2099-01-03 22:00Z', 'Luque', 'Teatro', false, null),
  (4, 1, 'draft', 'draft', '2099-01-03 22:00Z', 'Luque', 'Teatro', true, null),
  (5, 1, 'closed', 'sales_closed', '2099-01-03 22:00Z', 'Luque', 'Teatro', true, null),
  (6, 1, 'cancelled', 'cancelled', '2099-01-03 22:00Z', 'Luque', 'Teatro', true, null),
  (7, 1, 'past', 'published', '2000-01-03 22:00Z', 'Luque', 'Teatro', true, null),
  (8, 1, 'unlisted', 'published', '2099-01-03 22:00Z', 'Luque', 'Teatro', false, now()),
  (9, 2, 'suspended', 'published', '2099-01-03 22:00Z', 'Luque', 'Teatro', true, null)
) as events(n, org, slug, status, starts_at, city, category, listed, unlisted);

set local role anon;
select results_eq(
  $$select slug from public.get_public_agenda() where slug like 'pgtap-agenda-%'$$,
  $$values ('pgtap-agenda-music'::text), ('pgtap-agenda-theatre'::text)$$,
  'Anonymous visitors see only future opted-in published events, in start order');
select results_eq(
  $$select slug from public.get_public_agenda('2099-01-02', ' ASUNCIÓN ', 'música') where slug like 'pgtap-agenda-%'$$,
  $$values ('pgtap-agenda-music'::text)$$,
  'Date uses the event timezone and text filters ignore case and surrounding whitespace');
select is(
  (select count(*) from public.get_public_agenda('2099-01-03', 'Asunción', 'Música')), 0::bigint,
  'Filtering by the UTC date does not match an event whose local date differs');
select is(
  (select count(*) from public.get_public_agenda('2099-01-03', 'Luque', 'Música')), 0::bigint,
  'All filters must match');
select ok(
  public.get_public_event('pgtap-agenda-private') is not null,
  'Opting out leaves the shared published event page readable');
select throws_ok(
  $$select public.set_event_agenda_listing('22224600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000003', true)$$,
  '42501', null, 'Anonymous visitors cannot change the preference');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(
  $$select public.set_event_agenda_listing('22224600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000003', true)$$,
  '42501', 'not allowed', 'A reviewer cannot opt an event in');
select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$select public.set_event_agenda_listing('22224600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000009', true)$$,
  '42501', 'not allowed', 'An owner cannot supply another organization’s event to their own org');
select throws_ok(
  $$update public.events set listed_publicly = true where id = '44444600-0000-4000-8000-000000000003'$$,
  '42501', null, 'An owner cannot bypass the audited preference change');
select lives_ok(
  $$select public.set_event_agenda_listing('22224600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000003', true)$$,
  'An owner can opt their event in');
select lives_ok(
  $$select public.set_event_agenda_listing('22224600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000003', true)$$,
  'Retrying the same preference succeeds');
select ok(
  exists (select 1 from public.get_public_agenda('2099-01-03', 'Luque', 'Teatro') where slug = 'pgtap-agenda-private'),
  'The opted-in event appears in the filtered agenda');
select set_config('request.jwt.claims', '{"sub":"11114600-0000-4000-8000-000000000002","role":"authenticated"}', true);
select lives_ok(
  $$select public.set_event_agenda_listing('22224600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000003', false)$$,
  'A manager can opt their event out');
select ok(
  not exists (select 1 from public.get_public_agenda('2099-01-03', 'Luque', 'Teatro') where slug = 'pgtap-agenda-private'),
  'The opted-out event disappears immediately');
select lives_ok(
  $$select public.set_event_agenda_listing('22224600-0000-4000-8000-000000000001', '44444600-0000-4000-8000-000000000008', true)$$,
  'An organizer can record the preference for a moderated event');
select ok(
  not exists (select 1 from public.get_public_agenda('2099-01-03', 'Luque', 'Teatro') where slug = 'pgtap-agenda-unlisted'),
  'Opting in cannot override an admin unlisting');
reset role;

select is(
  (select array_agg(metadata ->> 'listed_publicly' order by metadata ->> 'listed_publicly')
   from public.audit_log
   where action = 'event.agenda_listing_updated' and event_id = '44444600-0000-4000-8000-000000000003'),
  array['false', 'true'],
  'Exactly the two effective preference changes were audited');
select is(
  (select unlisted_by_admin_at from public.events where id = '44444600-0000-4000-8000-000000000008'),
  now(), 'The moderation timestamp is preserved');

select * from finish();
rollback;
