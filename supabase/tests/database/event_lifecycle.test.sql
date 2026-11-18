-- Tests for the event lifecycle (step 1.10 Part 2.1): publish_event, close_event_sales, cancel_event, the move table
-- (private.event_move_outcome) and the revoked UPDATE grant on status, slug and currency.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Event short addresses are unique across ALL organizations, and a development database may already hold
-- real events. Every address used here starts with 'pgtap-lc-', so a real event is very unlikely to be in
-- the way. The events are made with create_event (as the postgres role, with the owner's claims set), so
-- this file needs to know nothing about the table's other columns; their statuses are then set directly,
-- as the postgres role, which the revoke on status does not affect.
--
-- DATES ARE RELATIVE TO now(), on purpose. publish_event refuses an event whose end is in the past, so a
-- fixture with a fixed date such as 2026-12-06 would start failing the day after that date. Inside one
-- transaction now() never moves, so "ends exactly now" is a stable edge: ends_at <= now() is refused.
--
-- Not covered here: two calls at the same instant (the organization and event row locks, and a manager who
-- is removed, an organization that is suspended, an event whose status or end date changes while a call
-- waits for them). All of that needs two connections, and a pgTAP file is a single transaction. A status
-- this migration does not know cannot be built either: the column is an enum with five labels, so the
-- "unknown status is locked" rule is only checked on the pure table, with a null.
--
-- "No UPDATE ran" is proved with the row's ctid (every UPDATE makes a new row version with a new ctid), not
-- with updated_at: inside one transaction now() never moves, so updated_at could not tell the difference.
--
-- The move table is checked line by line against private.event_move_outcome below, and
-- src/lib/event-lifecycle-sql.test.ts reads those lines and compares them with checkEventMove in
-- src/lib/event-lifecycle.ts, so the SQL and the app cannot drift apart. Keep each one on a single line,
-- in the form  select is(private.event_move_outcome('from', 'to'), 'outcome', ...);
--
-- rls.test.sql uses capacity (which no part of 1.10 locks) as its witness for "a manager can edit events",
-- so it does not depend on this file, and the earlier test files only set statuses as the postgres role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(128);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general): aa01 owner · aa02 manager · aa03 reviewer · aa04 door staff · aa05 RRPP
--                  aa07 former owner (removed, active = false)
-- Org B: bb01 owner.  Org D: ff01 owner, suspended after its event is made.
-- dd01: platform admin, member of nothing.  ee01: a stranger, member of nothing.
--
-- Events (ids kept in settings lc.*), all of org A except b and d:
--   draft1..draft5, pastdraft, edge, edgeok, progress   drafts
--   pub1..pub4, pubpast, pubpast2                        published
--   closed1..closed3                                     sales closed
--   ended, cancelled1                                    final
-- Future events start in 2 days and last 6 hours; the "past" ones ended yesterday; edge ends exactly now();
-- edgeok ends one second from now; progress started an hour ago and ends in an hour.
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa03', 'authenticated', 'authenticated', 'reviewer-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa05', 'authenticated', 'authenticated', 'rrpp-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa07', 'authenticated', 'authenticated', 'removed-a@test.dev'),
  ('00000000-0000-0000-0000-00000000bb01', 'authenticated', 'authenticated', 'owner-b@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger@test.dev'),
  ('00000000-0000-0000-0000-00000000ff01', 'authenticated', 'authenticated', 'owner-d@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000dd01');

-- Org D is made active first, so its owner can make an event; it is suspended further down.
insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a', null),
  ('00000000-0000-0000-0000-0000000000b0', 'Org B', 'org-b', null),
  ('00000000-0000-0000-0000-0000000000d0', 'Org D', 'org-d', null);

insert into public.memberships (org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp', true, 'RRPPCODE1'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'owner', false, null),
  ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner', true, null),
  ('00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner', true, null);

-- The events (the claims only say who is calling; the role stays postgres).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select set_config('lc.draft1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC draft1', 'pgtap-lc-draft1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.draft2', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC draft2', 'pgtap-lc-draft2', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.draft3', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC draft3', 'pgtap-lc-draft3', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.draft4', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC draft4', 'pgtap-lc-draft4', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.draft5', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC draft5', 'pgtap-lc-draft5', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.pub1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC pub1', 'pgtap-lc-pub1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.pub2', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC pub2', 'pgtap-lc-pub2', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.pub3', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC pub3', 'pgtap-lc-pub3', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.pub4', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC pub4', 'pgtap-lc-pub4', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.pubpast', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC pubpast', 'pgtap-lc-pubpast', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.pubpast2', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC pubpast2', 'pgtap-lc-pubpast2', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.closed1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC closed1', 'pgtap-lc-closed1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.closed2', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC closed2', 'pgtap-lc-closed2', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.closed3', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC closed3', 'pgtap-lc-closed3', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.ended', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC ended', 'pgtap-lc-ended', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.cancelled1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC cancelled1', 'pgtap-lc-cancelled1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.pastdraft', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC pastdraft', 'pgtap-lc-pastdraft', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.edge', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC edge', 'pgtap-lc-edge', now() - interval '1 hour', now(), 'America/Asuncion', 'USD')::text, true);
select set_config('lc.edgeok', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC edgeok', 'pgtap-lc-edgeok', now() - interval '1 hour', now() + interval '1 second', 'America/Asuncion', 'USD')::text, true);
select set_config('lc.progress', public.create_event('00000000-0000-0000-0000-0000000000a0', 'LC progress', 'pgtap-lc-progress', now() - interval '1 hour', now() + interval '1 hour', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select set_config('lc.b', public.create_event('00000000-0000-0000-0000-0000000000b0', 'LC b', 'pgtap-lc-b', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('lc.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'LC d', 'pgtap-lc-d', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published' where id = current_setting('lc.pub1')::uuid;
update public.events set status = 'published' where id = current_setting('lc.pub2')::uuid;
update public.events set status = 'published' where id = current_setting('lc.pub3')::uuid;
update public.events set status = 'published' where id = current_setting('lc.pub4')::uuid;
update public.events set status = 'published' where id = current_setting('lc.pubpast')::uuid;
update public.events set status = 'published' where id = current_setting('lc.pubpast2')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('lc.closed1')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('lc.closed2')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('lc.closed3')::uuid;
update public.events set status = 'ended' where id = current_setting('lc.ended')::uuid;
update public.events set status = 'cancelled' where id = current_setting('lc.cancelled1')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'permission denied for function publish_event', 'anon cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'permission denied for function close_event_sales', 'anon cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'permission denied for function cancel_event', 'anon cannot call cancel_event');

-- ---------------------------------------------------------------------------
-- authenticated, but no signed-in user in the request
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot call cancel_event');

-- ---------------------------------------------------------------------------
-- Everybody who is not an owner or a manager of the event's organization is refused, on every move.
-- Authority outranks the status and the date: a refused person on an ended event, or on a draft that is
-- already over, hears "not allowed", never "event_locked" or "ends_in_past".
-- ---------------------------------------------------------------------------
-- a payment reviewer
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a payment reviewer cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a payment reviewer cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a payment reviewer cannot call cancel_event');
-- door staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'door staff cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'door staff cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'door staff cannot call cancel_event');
-- an RRPP
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'an RRPP cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'an RRPP cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'an RRPP cannot call cancel_event');
-- a stranger
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a stranger cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a stranger cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a stranger cannot call cancel_event');
-- a removed owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a removed owner cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a removed owner cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a removed owner cannot call cancel_event');
-- a platform admin (admins use the server)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a platform admin (admins use the server) cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a platform admin (admins use the server) cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'a platform admin (admins use the server) cannot call cancel_event');
-- the owner of a suspended organization
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.d')::uuid)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.d')::uuid)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.d')::uuid)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot call cancel_event');
-- the owner of another organization
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'the owner of another organization cannot call publish_event');
select throws_ok($$select public.close_event_sales(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'the owner of another organization cannot call close_event_sales');
select throws_ok($$select public.cancel_event(current_setting('lc.draft1')::uuid)$$, '42501',
  'not allowed', 'the owner of another organization cannot call cancel_event');
-- An event that does not exist answers "not allowed" too, so nobody can probe event ids.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.publish_event('00000000-0000-0000-0000-000000000bad')$$, '42501',
  'not allowed', 'an unknown event answers "not allowed" for publish_event, so nobody can probe event ids');
select throws_ok($$select public.close_event_sales('00000000-0000-0000-0000-000000000bad')$$, '42501',
  'not allowed', 'an unknown event answers "not allowed" for close_event_sales, so nobody can probe event ids');
select throws_ok($$select public.cancel_event('00000000-0000-0000-0000-000000000bad')$$, '42501',
  'not allowed', 'an unknown event answers "not allowed" for cancel_event, so nobody can probe event ids');
-- Authority outranks the status and the date.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.ended')::uuid)$$, '42501',
  'not allowed', 'authority is checked before the status: a refused person on an ended event hears "not allowed"');
select throws_ok($$select public.cancel_event(current_setting('lc.cancelled1')::uuid)$$, '42501',
  'not allowed', 'a refused person cancelling a cancelled event hears "not allowed", not "already there"');
select throws_ok($$select public.publish_event(current_setting('lc.pastdraft')::uuid)$$, '42501',
  'not allowed', 'authority is checked before the date: a refused person publishing a draft that is already over hears "not allowed"');
reset role;
select is((select count(*) from public.events where slug like 'pgtap-lc-%' and status = 'draft'), 11::bigint,
  'refused calls left every draft a draft (11: draft1..5, pastdraft, edge, edgeok, progress, and the drafts of organizations B and D)');
select is((select count(*) from public.audit_log where action in ('event.published', 'event.sales_closed', 'event.cancelled') and event_id in (select id from public.events where slug like 'pgtap-lc-%')), 0::bigint,
  'refused calls wrote no lifecycle audit entry');

-- ---------------------------------------------------------------------------
-- Owner (aa01) publishes a draft, and what it stores and logs
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.publish_event(current_setting('lc.draft1')::uuid)$$,
  'an owner can publish a draft event');
reset role;
select is((select status::text from public.events where id = current_setting('lc.draft1')::uuid), 'published', 'the draft is now published');
select is((select count(*) from public.audit_log where action = 'event.published' and event_id = current_setting('lc.draft1')::uuid), 1::bigint,
  'publishing writes exactly one event.published audit entry');
select is((select metadata from public.audit_log where action = 'event.published' and event_id = current_setting('lc.draft1')::uuid order by id desc limit 1),
  '{"from":"draft","to":"published"}'::jsonb, 'the audit entry holds the old and the new status and nothing else');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa01' and org_id = '00000000-0000-0000-0000-0000000000a0' and entity = 'event' and entity_id = event_id
             from public.audit_log where action = 'event.published' and event_id = current_setting('lc.draft1')::uuid), true,
  'the audit entry has the actor, the organization, entity event and the event as entity_id');

-- ---------------------------------------------------------------------------
-- Manager (aa02) publishes a draft and closes sales of a published event
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.publish_event(current_setting('lc.draft2')::uuid)$$,
  'a manager can publish a draft event');
select lives_ok($$select public.close_event_sales(current_setting('lc.pub1')::uuid)$$,
  'a manager can close the sales of a published event');
reset role;
select is((select status::text from public.events where id = current_setting('lc.draft2')::uuid), 'published', 'the manager''s draft is published');
select is((select status::text from public.events where id = current_setting('lc.pub1')::uuid), 'sales_closed', 'the manager closed the sales');
select is((select metadata from public.audit_log where action = 'event.sales_closed' and event_id = current_setting('lc.pub1')::uuid order by id desc limit 1),
  '{"from":"published","to":"sales_closed"}'::jsonb, 'closing sales logs the old and the new status');

-- ---------------------------------------------------------------------------
-- Cancel, from each of the three statuses that allow it
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.cancel_event(current_setting('lc.pub2')::uuid)$$,
  'an owner can cancel a published event');
select lives_ok($$select public.cancel_event(current_setting('lc.draft3')::uuid)$$,
  'an owner can cancel a draft event');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.cancel_event(current_setting('lc.closed1')::uuid)$$,
  'a manager can cancel an event whose sales are closed');
reset role;
select is((select array_agg(status::text order by id) from (select id, status from public.events where id in (current_setting('lc.pub2')::uuid, current_setting('lc.draft3')::uuid, current_setting('lc.closed1')::uuid)) t),
  array['cancelled','cancelled','cancelled'], 'all three are cancelled');
select is((select count(*) from public.audit_log where action = 'event.cancelled' and event_id in (current_setting('lc.pub2')::uuid, current_setting('lc.draft3')::uuid, current_setting('lc.closed1')::uuid)), 3::bigint,
  'each cancel wrote one event.cancelled entry');
select is((select metadata from public.audit_log where action = 'event.cancelled' and event_id = current_setting('lc.pub2')::uuid order by id desc limit 1),
  '{"from":"published","to":"cancelled"}'::jsonb, 'a cancel from published logs from published');
select is((select metadata from public.audit_log where action = 'event.cancelled' and event_id = current_setting('lc.draft3')::uuid order by id desc limit 1),
  '{"from":"draft","to":"cancelled"}'::jsonb, 'a cancel from a draft logs from draft');
select is((select metadata from public.audit_log where action = 'event.cancelled' and event_id = current_setting('lc.closed1')::uuid order by id desc limit 1),
  '{"from":"sales_closed","to":"cancelled"}'::jsonb, 'a cancel from closed sales logs from sales_closed');

-- ---------------------------------------------------------------------------
-- Already there: no error, no UPDATE, no audit entry (a second click is harmless).
-- The published event that is already over is the sharp case: its date is never looked at.
-- ---------------------------------------------------------------------------
select set_config('lc.ctid_pub3', (select ctid::text from public.events where id = current_setting('lc.pub3')::uuid), true);
select set_config('lc.ctid_pubpast', (select ctid::text from public.events where id = current_setting('lc.pubpast')::uuid), true);
select set_config('lc.ctid_closed2', (select ctid::text from public.events where id = current_setting('lc.closed2')::uuid), true);
select set_config('lc.ctid_cancelled1', (select ctid::text from public.events where id = current_setting('lc.cancelled1')::uuid), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.publish_event(current_setting('lc.pub3')::uuid)$$,
  'publishing a published event does nothing and raises nothing');
select lives_ok($$select public.publish_event(current_setting('lc.pubpast')::uuid)$$,
  'publishing a published event that is already over does nothing and raises nothing (the date is not looked at)');
select lives_ok($$select public.close_event_sales(current_setting('lc.closed2')::uuid)$$,
  'closing the sales of an event whose sales are closed does nothing and raises nothing');
select lives_ok($$select public.cancel_event(current_setting('lc.cancelled1')::uuid)$$,
  'cancelling a cancelled event does nothing and raises nothing');
reset role;
select is((select ctid::text from public.events where id = current_setting('lc.pub3')::uuid), current_setting('lc.ctid_pub3'),
  'no UPDATE ran for pub3 (the row version is the same)');
select is((select ctid::text from public.events where id = current_setting('lc.pubpast')::uuid), current_setting('lc.ctid_pubpast'),
  'no UPDATE ran for pubpast (the row version is the same)');
select is((select ctid::text from public.events where id = current_setting('lc.closed2')::uuid), current_setting('lc.ctid_closed2'),
  'no UPDATE ran for closed2 (the row version is the same)');
select is((select ctid::text from public.events where id = current_setting('lc.cancelled1')::uuid), current_setting('lc.ctid_cancelled1'),
  'no UPDATE ran for cancelled1 (the row version is the same)');
select is((select count(*) from public.audit_log where action in ('event.published', 'event.sales_closed', 'event.cancelled') and event_id in (current_setting('lc.pub3')::uuid, current_setting('lc.pubpast')::uuid, current_setting('lc.closed2')::uuid, current_setting('lc.cancelled1')::uuid)), 0::bigint,
  'the four repeats wrote no audit entry');

-- ---------------------------------------------------------------------------
-- transition_invalid: alive, but this move does not lead from here (no way back, no reopening).
-- It outranks the date: closed3 has already ended.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.close_event_sales(current_setting('lc.draft4')::uuid)$$, '55000',
  'transition_invalid', 'closing the sales of a draft is refused (it was never on sale)');
select throws_ok($$select public.publish_event(current_setting('lc.closed3')::uuid)$$, '55000',
  'transition_invalid', 'publishing an event whose sales are closed is refused (no way back), even when it is over');
reset role;
select is((select status::text from public.events where id = current_setting('lc.draft4')::uuid), 'draft', 'the draft stayed a draft');
select is((select status::text from public.events where id = current_setting('lc.closed3')::uuid), 'sales_closed', 'the closed event stayed closed');
select is((select count(*) from public.audit_log where action in ('event.published', 'event.sales_closed', 'event.cancelled') and event_id in (current_setting('lc.draft4')::uuid, current_setting('lc.closed3')::uuid)), 0::bigint, 'the refused moves wrote no audit entry');

-- ---------------------------------------------------------------------------
-- event_locked: ended and cancelled are final. It outranks the date: the ended event is over too.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.ended')::uuid)$$, '55000',
  'event_locked', 'an ended event cannot be published');
select throws_ok($$select public.close_event_sales(current_setting('lc.ended')::uuid)$$, '55000',
  'event_locked', 'an ended event cannot have its sales closed');
select throws_ok($$select public.cancel_event(current_setting('lc.ended')::uuid)$$, '55000',
  'event_locked', 'an ended event cannot be cancelled');
select throws_ok($$select public.publish_event(current_setting('lc.cancelled1')::uuid)$$, '55000',
  'event_locked', 'a cancelled event cannot be published');
select throws_ok($$select public.close_event_sales(current_setting('lc.cancelled1')::uuid)$$, '55000',
  'event_locked', 'a cancelled event cannot have its sales closed');
reset role;
select is((select status::text from public.events where id = current_setting('lc.ended')::uuid) || '/' || (select status::text from public.events where id = current_setting('lc.cancelled1')::uuid),
  'ended/cancelled', 'the final events stayed as they were');
select is((select count(*) from public.audit_log where action in ('event.published', 'event.sales_closed', 'event.cancelled') and event_id in (current_setting('lc.ended')::uuid, current_setting('lc.cancelled1')::uuid)), 0::bigint, 'the locked calls wrote no audit entry');

-- ---------------------------------------------------------------------------
-- Publishing and the date: ends_at <= now() is refused; closing sales and cancelling have no date rule.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.publish_event(current_setting('lc.pastdraft')::uuid)$$, '22023',
  'ends_in_past', 'a draft that ended yesterday cannot be published');
select throws_ok($$select public.publish_event(current_setting('lc.edge')::uuid)$$, '22023',
  'ends_in_past', 'a draft that ends this very instant cannot be published (ends_at <= now())');
reset role;
select is((select status::text from public.events where id = current_setting('lc.pastdraft')::uuid) || '/' || (select status::text from public.events where id = current_setting('lc.edge')::uuid),
  'draft/draft', 'the two refused drafts stayed drafts');
select is((select count(*) from public.audit_log where action in ('event.published', 'event.sales_closed', 'event.cancelled') and event_id in (current_setting('lc.pastdraft')::uuid, current_setting('lc.edge')::uuid)), 0::bigint, 'the date refusals wrote no audit entry');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.publish_event(current_setting('lc.edgeok')::uuid)$$,
  'a draft that ends one second from now can be published');
select lives_ok($$select public.publish_event(current_setting('lc.progress')::uuid)$$,
  'a draft that has started and has not ended can be published');
select lives_ok($$select public.cancel_event(current_setting('lc.pastdraft')::uuid)$$,
  'a draft that is already over can still be cancelled');
select lives_ok($$select public.close_event_sales(current_setting('lc.pubpast2')::uuid)$$,
  'the sales of a published event that is already over can still be closed');
reset role;
select is((select status::text from public.events where id = current_setting('lc.edgeok')::uuid) || '/' || (select status::text from public.events where id = current_setting('lc.progress')::uuid),
  'published/published', 'the two publishable drafts are published');
select is((select status::text from public.events where id = current_setting('lc.pastdraft')::uuid) || '/' || (select status::text from public.events where id = current_setting('lc.pubpast2')::uuid),
  'cancelled/sales_closed', 'the over draft is cancelled and the over published event has its sales closed');

-- ---------------------------------------------------------------------------
-- The revoked UPDATE grant: status, slug and currency can no longer be changed by hand. What was not
-- revoked (listed_publicly, capacity, door_manual_admit) still works, and so does the DELETE of a draft.
-- ---------------------------------------------------------------------------
select ok(not has_column_privilege('authenticated', 'public.events', 'status', 'update'),
  'authenticated has no UPDATE privilege on events.status');
select ok(not has_column_privilege('authenticated', 'public.events', 'slug', 'update'),
  'authenticated has no UPDATE privilege on events.slug');
select ok(not has_column_privilege('authenticated', 'public.events', 'currency', 'update'),
  'authenticated has no UPDATE privilege on events.currency');
select ok(has_column_privilege('authenticated', 'public.events', 'listed_publicly', 'update'),
  'authenticated still has UPDATE privilege on events.listed_publicly (it belongs to a later step)');
select ok(has_column_privilege('authenticated', 'public.events', 'capacity', 'update'),
  'authenticated still has UPDATE privilege on events.capacity (it belongs to a later step)');
select ok(has_column_privilege('authenticated', 'public.events', 'door_manual_admit', 'update'),
  'authenticated still has UPDATE privilege on events.door_manual_admit (it belongs to a later step)');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$update public.events set status = 'published' where id = current_setting('lc.draft5')::uuid$$, '42501', null,
  'the browser cannot UPDATE the status directly: that would skip every check of publish_event');
select throws_ok($$update public.events set status = 'cancelled' where id = current_setting('lc.pub4')::uuid$$, '42501', null,
  'the browser cannot cancel an event with a plain UPDATE either');
select throws_ok($$update public.events set slug = 'pgtap-lc-renamed' where id = current_setting('lc.pub4')::uuid$$, '42501', null,
  'the browser cannot UPDATE the slug directly (the link may already be shared)');
select throws_ok($$update public.events set currency = 'EUR' where id = current_setting('lc.pub4')::uuid$$, '42501', null,
  'the browser cannot UPDATE the currency directly');
select lives_ok($$update public.events set capacity = 300, listed_publicly = true, door_manual_admit = true where id = current_setting('lc.pub4')::uuid$$,
  'the browser can still UPDATE capacity, listed_publicly and door_manual_admit');
select lives_ok($$delete from public.events where id = current_setting('lc.draft5')::uuid$$,
  'an owner can still delete a draft directly (decision (d) of the migration: nothing in the app does it yet)');
select lives_ok($$delete from public.events where id = current_setting('lc.pub4')::uuid$$,
  'a direct DELETE of a published event is not an error (the policy only matches drafts)');
reset role;
select is((select count(*) from public.events where id = current_setting('lc.draft5')::uuid), 0::bigint, 'the draft is gone');
select is((select status::text || '/' || slug || '/' || currency || '/' || capacity::text || '/' || listed_publicly::text || '/' || door_manual_admit::text
             from public.events where id = current_setting('lc.pub4')::uuid), 'published/pgtap-lc-pub4/USD/300/true/true',
  'the published event is still there, with the three allowed changes and without the three refused ones');

-- ---------------------------------------------------------------------------
-- The private functions are not callable by the browser: only the three wrappers reach them.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select private.move_event_status(current_setting('lc.pub3')::uuid, 'published')$$, '42501',
  'permission denied for function move_event_status', 'the browser cannot call the private mover directly');
select throws_ok($$select private.event_move_outcome('draft', 'published')$$, '42501',
  'permission denied for function event_move_outcome', 'the browser cannot call the private move table directly');
reset role;

-- ---------------------------------------------------------------------------
-- The move table, as the postgres role. One line per (from, to): src/lib/event-lifecycle-sql.test.ts reads
-- these lines and compares them with checkEventMove, so keep each one on a single line.
-- ---------------------------------------------------------------------------
select is(private.event_move_outcome('draft', 'published'), 'moves', 'draft to published: moves');
select is(private.event_move_outcome('draft', 'sales_closed'), 'not_allowed', 'draft to sales_closed: not_allowed');
select is(private.event_move_outcome('draft', 'cancelled'), 'moves', 'draft to cancelled: moves');
select is(private.event_move_outcome('published', 'published'), 'already_there', 'published to published: already_there');
select is(private.event_move_outcome('published', 'sales_closed'), 'moves', 'published to sales_closed: moves');
select is(private.event_move_outcome('published', 'cancelled'), 'moves', 'published to cancelled: moves');
select is(private.event_move_outcome('sales_closed', 'published'), 'not_allowed', 'sales_closed to published: not_allowed');
select is(private.event_move_outcome('sales_closed', 'sales_closed'), 'already_there', 'sales_closed to sales_closed: already_there');
select is(private.event_move_outcome('sales_closed', 'cancelled'), 'moves', 'sales_closed to cancelled: moves');
select is(private.event_move_outcome('ended', 'published'), 'locked', 'ended to published: locked');
select is(private.event_move_outcome('ended', 'sales_closed'), 'locked', 'ended to sales_closed: locked');
select is(private.event_move_outcome('ended', 'cancelled'), 'locked', 'ended to cancelled: locked');
select is(private.event_move_outcome('cancelled', 'published'), 'locked', 'cancelled to published: locked');
select is(private.event_move_outcome('cancelled', 'sales_closed'), 'locked', 'cancelled to sales_closed: locked');
select is(private.event_move_outcome('cancelled', 'cancelled'), 'already_there', 'cancelled to cancelled: already_there');
select is(private.event_move_outcome(null, 'published'), 'locked', 'an unknown (null) status is locked: it fails closed');
select is(private.event_move_outcome('draft', null), 'locked', 'a null target is locked: it fails closed');
select is(private.event_move_outcome('draft', 'ended'), 'not_allowed', 'nothing moves an event to ended: that is a later step');
select is(private.event_move_outcome('draft', 'draft'), 'already_there', 'a move into the status the event already has changes nothing');

-- ---------------------------------------------------------------------------
-- The audit log in the end: ten real moves in this file, one entry each, field names only
-- ---------------------------------------------------------------------------
select is((select count(*) from public.audit_log where action = 'event.published' and event_id in (select id from public.events where slug like 'pgtap-lc-%')), 4::bigint,
  'four publishes were logged (draft1, draft2, edgeok, progress)');
select is((select count(*) from public.audit_log where action = 'event.sales_closed' and event_id in (select id from public.events where slug like 'pgtap-lc-%')), 2::bigint,
  'two closings of sales were logged (pub1, pubpast2)');
select is((select count(*) from public.audit_log where action = 'event.cancelled' and event_id in (select id from public.events where slug like 'pgtap-lc-%')), 4::bigint,
  'four cancels were logged (pub2, draft3, closed1, pastdraft)');
select is((select count(*) from public.audit_log where action in ('event.published', 'event.sales_closed', 'event.cancelled') and event_id in (select id from public.events where slug like 'pgtap-lc-%')), 10::bigint,
  'ten lifecycle entries in all: refused calls and repeats wrote none');
select is((select bool_and(array(select jsonb_object_keys(metadata) order by 1) = array['from', 'to'])
             from public.audit_log where action in ('event.published', 'event.sales_closed', 'event.cancelled') and event_id in (select id from public.events where slug like 'pgtap-lc-%')), true,
  'every lifecycle entry holds exactly the keys from and to');

select * from finish();
rollback;
