-- Tests for ticket type hide/show and reorder (step 1.12 Part 2.2): set_ticket_type_active and move_ticket_type.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of src/lib/ticket-type-options.ts (the spec of
-- this part). pgTAP cannot run TypeScript, so "every message goes through the real mapTicketTypeOptionsError" is
-- checked outside this file, by a script that feeds each `raise exception` text of the migration to the mapper.
--
-- Own fixtures (settings am.*, ids 0801 to 0881, addresses 'pgtap-am-*'); ticket_type_options.test.sql and
-- ticket_types.test.sql are not touched. Ticket types are inserted as the postgres role (the browser has no INSERT
-- grant) with explicit sort_order and created_at, so the order (sort_order, created_at, id) can be proved key by key.
-- "No UPDATE ran" is proved with the row's ctid, not updated_at (inside one transaction now() never moves).
-- Helpers pg_temp.am_* are only called as the postgres role, after `reset role`.
--
-- Not covered (needs two connections): the organization, event and ticket type row locks; a manager removed or an
-- organization suspended while a call waits.
begin;
create extension if not exists pgtap with schema extensions;
select plan(83);

-- Fixtures. Org A: aa01 owner, aa02 manager, aa03 reviewer, aa04 door staff, aa05 RRPP, aa07 removed owner.
-- Org D: ff01 owner (suspended after its event is made). dd01 platform admin. ee01 stranger.
-- Events: main (0801 Alpha, 0802 Beta, 0803 Gamma, all tied at 0), other (0811, 0812), order (0821 Late, 0822 Early,
-- 0823 Mid-a, 0824 Mid-b, all at 0, told apart by created_at and id), gap (0831 G1 at 30, 0832 G2 at 10, 0833 G3 at 20),
-- pub (0841, 0842), closed (0851, 0852), endedev (0861), cancelledev (0871), d (0881, org D).
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa03', 'authenticated', 'authenticated', 'reviewer-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa05', 'authenticated', 'authenticated', 'rrpp-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa07', 'authenticated', 'authenticated', 'removed-a@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger@test.dev'),
  ('00000000-0000-0000-0000-00000000ff01', 'authenticated', 'authenticated', 'owner-d@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000dd01');
insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a', null),
  ('00000000-0000-0000-0000-0000000000d0', 'Org D', 'org-d', null);
insert into public.memberships (org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp', true, 'RRPPCODE1'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'owner', false, null),
  ('00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner', true, null);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select set_config('am.main', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM main', 'pgtap-am-main', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('am.other', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM other', 'pgtap-am-other', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('am.order', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM order', 'pgtap-am-order', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('am.gap', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM gap', 'pgtap-am-gap', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('am.pub', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM pub', 'pgtap-am-pub', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('am.closed', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM closed', 'pgtap-am-closed', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('am.endedev', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM endedev', 'pgtap-am-endedev', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('am.cancelledev', public.create_event('00000000-0000-0000-0000-0000000000a0', 'AM cancelledev', 'pgtap-am-cancelledev', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('am.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'AM d', 'pgtap-am-d', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published' where id = current_setting('am.pub')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('am.closed')::uuid;
update public.events set status = 'ended' where id = current_setting('am.endedev')::uuid;
update public.events set status = 'cancelled' where id = current_setting('am.cancelledev')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

insert into public.ticket_types (id, event_id, name, price_minor, quantity, sort_order, created_at) values
  ('00000000-0000-0000-0000-000000000801', current_setting('am.main')::uuid, 'Alpha', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000802', current_setting('am.main')::uuid, 'Beta', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000803', current_setting('am.main')::uuid, 'Gamma', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000811', current_setting('am.other')::uuid, 'Other one', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000812', current_setting('am.other')::uuid, 'Other two', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000821', current_setting('am.order')::uuid, 'Late', 1000, 10, 0, '2026-01-03 00:00+00'),
  ('00000000-0000-0000-0000-000000000822', current_setting('am.order')::uuid, 'Early', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000823', current_setting('am.order')::uuid, 'Mid-a', 1000, 10, 0, '2026-01-02 00:00+00'),
  ('00000000-0000-0000-0000-000000000824', current_setting('am.order')::uuid, 'Mid-b', 1000, 10, 0, '2026-01-02 00:00+00'),
  ('00000000-0000-0000-0000-000000000831', current_setting('am.gap')::uuid, 'G1', 1000, 10, 30, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000832', current_setting('am.gap')::uuid, 'G2', 1000, 10, 10, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000833', current_setting('am.gap')::uuid, 'G3', 1000, 10, 20, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000841', current_setting('am.pub')::uuid, 'Pub one', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000842', current_setting('am.pub')::uuid, 'Pub two', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000851', current_setting('am.closed')::uuid, 'Closed one', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000852', current_setting('am.closed')::uuid, 'Closed two', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000861', current_setting('am.endedev')::uuid, 'Ended one', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000871', current_setting('am.cancelledev')::uuid, 'Cancelled one', 1000, 10, 0, '2026-01-01 00:00+00'),
  ('00000000-0000-0000-0000-000000000881', current_setting('am.d')::uuid, 'D one', 1000, 10, 0, '2026-01-01 00:00+00');

-- Helpers (postgres role only). am_state: the event's types in the order the page and move_ticket_type use, as
-- name=place, with (hidden) after a hidden one. am_ctids: the row versions. am_audit: audit entries of one type.
create function pg_temp.am_state(p_setting text) returns text language sql as $f$
  select string_agg(name || '=' || sort_order || case when is_active then '' else '(hidden)' end, ',' order by sort_order, created_at, id)
    from public.ticket_types where event_id = current_setting(p_setting)::uuid
$f$;
create function pg_temp.am_ctids(p_setting text) returns text language sql as $f$
  select string_agg(ctid::text, ',' order by id) from public.ticket_types where event_id = current_setting(p_setting)::uuid
$f$;
create function pg_temp.am_audit(p_action text, p_id uuid) returns bigint language sql as $f$
  select count(*) from public.audit_log where action = p_action and entity_id = p_id
$f$;
select set_config('am.snapshot', (select string_agg(ctid::text, ',' order by id) from public.ticket_types where id::text like '00000000-0000-0000-0000-0000000008%'), true);
select set_config('am.ctid_other', pg_temp.am_ctids('am.other'), true);

-- anon, and a request with no signed-in user (authentication outranks a bad value)
set local role anon;
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, false)$$, '42501', 'permission denied for function set_ticket_type_active', 'anon cannot call set_ticket_type_active');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, '42501', 'permission denied for function move_ticket_type', 'anon cannot call move_ticket_type');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, null::boolean)$$, '28000', 'not authenticated', 'a request without a signed-in user is refused (hide/show)');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'sideways')$$, '28000', 'not authenticated', 'a request without a signed-in user is refused (move)');

-- Refused: reviewer, door staff, RRPP, stranger, removed owner, owner of a suspended organization, platform admin, unknown id.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, false)$$, '42501', 'not allowed', 'reviewer: hide/show is not allowed');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, '42501', 'not allowed', 'reviewer: move is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, false)$$, '42501', 'not allowed', 'door staff: hide/show is not allowed');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, '42501', 'not allowed', 'door staff: move is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, false)$$, '42501', 'not allowed', 'RRPP: hide/show is not allowed');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, '42501', 'not allowed', 'RRPP: move is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, false)$$, '42501', 'not allowed', 'a stranger: hide/show is not allowed');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, '42501', 'not allowed', 'a stranger: move is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, false)$$, '42501', 'not allowed', 'a removed owner: hide/show is not allowed');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, '42501', 'not allowed', 'a removed owner: move is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000881'::uuid, false)$$, '42501', 'not allowed', 'an owner of a suspended organization: hide/show is not allowed');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000881'::uuid, 'up')$$, '42501', 'not allowed', 'an owner of a suspended organization: move is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, false)$$, '42501', 'not allowed', 'a platform admin (goes through the server): hide/show is not allowed');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, '42501', 'not allowed', 'a platform admin (goes through the server): move is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000899'::uuid, false)$$, '42501', 'not allowed', 'an unknown ticket type answers not allowed (hide/show, no probing of ids)');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000899'::uuid, 'up')$$, '42501', 'not allowed', 'an unknown ticket type answers not allowed (move, no probing of ids)');

-- Order of the checks: authority, then event_locked, then the argument.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, null::boolean)$$, '42501', 'not allowed', 'authority outranks a null is_active');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'sideways')$$, '42501', 'not allowed', 'authority outranks a bad direction');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000861'::uuid, null::boolean)$$, '55000', 'event_locked', 'event_locked outranks a null is_active');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000861'::uuid, 'sideways')$$, '55000', 'event_locked', 'event_locked outranks a bad direction');

-- The argument has its own message.
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000801'::uuid, null::boolean)$$, '22023', 'is_active_invalid', 'a null p_is_active is is_active_invalid');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'sideways')$$, '22023', 'direction_invalid', 'sideways is direction_invalid');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'UP')$$, '22023', 'direction_invalid', 'UP in capitals is direction_invalid (exactly up or down)');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, '')$$, '22023', 'direction_invalid', 'an empty direction is direction_invalid');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, null::text)$$, '22023', 'direction_invalid', 'a null direction is direction_invalid');

-- ended and cancelled are event_locked.
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000861'::uuid, false)$$, '55000', 'event_locked', 'hide on an ended event is event_locked');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000861'::uuid, 'up')$$, '55000', 'event_locked', 'move on an ended event is event_locked');
select throws_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000871'::uuid, false)$$, '55000', 'event_locked', 'hide on a cancelled event is event_locked');
select throws_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000871'::uuid, 'up')$$, '55000', 'event_locked', 'move on a cancelled event is event_locked');
reset role;
select is((select string_agg(ctid::text, ',' order by id) from public.ticket_types where id::text like '00000000-0000-0000-0000-0000000008%'), current_setting('am.snapshot'),
  'every refused call so far left every row as it was (no UPDATE at all)');
select is((select count(*) from public.audit_log where action in ('ticket_type.updated', 'ticket_type.moved') and entity_id::text like '00000000-0000-0000-0000-0000000008%'), 0::bigint,
  'no refused call wrote an audit entry');

-- Hide and show (Beta, 0802, draft event). Owner hides.
select set_config('am.ctid13', (select string_agg(ctid::text, ',' order by id) from public.ticket_types where id in ('00000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-000000000803')), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000802'::uuid, false)$$, 'an owner can hide a type');
reset role;
select is((select is_active from public.ticket_types where id = '00000000-0000-0000-0000-000000000802'), false, 'the type is hidden');
select is((select count(*) from public.audit_log where action = 'ticket_type.updated' and entity = 'ticket_type' and entity_id = '00000000-0000-0000-0000-000000000802' and actor_id = '00000000-0000-0000-0000-00000000aa01' and org_id = '00000000-0000-0000-0000-0000000000a0' and event_id = current_setting('am.main')::uuid and metadata = '{"changed": ["is_active"]}'::jsonb), 1::bigint, 'hiding writes ticket_type.updated with the field name is_active only');
select is((select string_agg(ctid::text, ',' order by id) from public.ticket_types where id in ('00000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-000000000803')), current_setting('am.ctid13'), 'the other types of the event were not written');
select set_config('am.ctid2', (select ctid::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000802'), true);
-- A repeat: hiding a hidden type is a success, no UPDATE, no audit entry (done by a manager).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000802'::uuid, false)$$, 'hiding a hidden type is a success (manager)');
reset role;
select is((select ctid::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000802'), current_setting('am.ctid2'), 'a repeat hide runs no UPDATE (same ctid)');
select is(pg_temp.am_audit('ticket_type.updated', '00000000-0000-0000-0000-000000000802'), 1::bigint, 'a repeat hide writes no audit entry');
-- A manager shows it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000802'::uuid, true)$$, 'a manager can show a type');
reset role;
select is((select is_active from public.ticket_types where id = '00000000-0000-0000-0000-000000000802'), true, 'the type is active again');
select is(pg_temp.am_audit('ticket_type.updated', '00000000-0000-0000-0000-000000000802'), 2::bigint, 'showing wrote one more audit entry');
select is((select count(*) from public.audit_log where action = 'ticket_type.updated' and entity_id = '00000000-0000-0000-0000-000000000802' and actor_id = '00000000-0000-0000-0000-00000000aa02' and metadata = '{"changed": ["is_active"]}'::jsonb), 1::bigint, 'the show entry is the manager''s and names is_active only');
select set_config('am.ctid2', (select ctid::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000802'), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000802'::uuid, true)$$, 'showing an active type is a success');
reset role;
select is((select ctid::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000802'), current_setting('am.ctid2'), 'a repeat show runs no UPDATE (same ctid)');
select is(pg_temp.am_audit('ticket_type.updated', '00000000-0000-0000-0000-000000000802'), 2::bigint, 'a repeat show writes no audit entry');

-- Move, main event: three types all tied at 0 (Alpha, Beta, Gamma by id). The edges write nothing, not even a renumbering.
select set_config('am.ctid_main', pg_temp.am_ctids('am.main'), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, 'up at the first place is a success');
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000803'::uuid, 'down')$$, 'down at the last place is a success');
reset role;
select is(pg_temp.am_state('am.main'), 'Alpha=0,Beta=0,Gamma=0', 'the edges did not renumber');
select is(pg_temp.am_ctids('am.main'), current_setting('am.ctid_main'), 'the edges wrote no row at all (same ctids)');
select is((select count(*) from public.audit_log where action = 'ticket_type.moved' and event_id = current_setting('am.main')::uuid), 0::bigint, 'the edges wrote no audit entry');
-- Down from the first place renumbers 1..N and swaps with the neighbour.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'down')$$, 'an owner can move a type down');
reset role;
select is(pg_temp.am_state('am.main'), 'Beta=1,Alpha=2,Gamma=3', 'down: the three types tied at 0 are renumbered 1..3 and Alpha swaps with Beta');
select is((select count(*) from public.audit_log where action = 'ticket_type.moved' and entity = 'ticket_type' and entity_id = '00000000-0000-0000-0000-000000000801' and actor_id = '00000000-0000-0000-0000-00000000aa01' and org_id = '00000000-0000-0000-0000-0000000000a0' and event_id = current_setting('am.main')::uuid and metadata = jsonb_build_object('event_id', current_setting('am.main'), 'ticket_type_id', '00000000-0000-0000-0000-000000000801')), 1::bigint, 'the move wrote ticket_type.moved with ids only');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'up')$$, 'a manager can move a type up');
reset role;
select is(pg_temp.am_state('am.main'), 'Alpha=1,Beta=2,Gamma=3', 'up: Alpha is first again');
select is((select count(*) from public.audit_log where action = 'ticket_type.moved' and event_id = current_setting('am.main')::uuid), 2::bigint, 'two real moves, two audit entries');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000803'::uuid, 'up')$$, 'move the last type up');
reset role;
select is(pg_temp.am_state('am.main'), 'Alpha=1,Gamma=2,Beta=3', 'up: Gamma swaps with Beta');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000803'::uuid, 'down')$$, 'move it down again');
reset role;
select is(pg_temp.am_state('am.main'), 'Alpha=1,Beta=2,Gamma=3', 'down: back to the first order');
-- A hidden type counts as a place, and can be moved itself.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000802'::uuid, false)$$, 'hide Beta, the middle one');
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000801'::uuid, 'down')$$, 'move Alpha down past the hidden Beta');
reset role;
select is(pg_temp.am_state('am.main'), 'Beta=1(hidden),Alpha=2,Gamma=3', 'Alpha swapped with the hidden Beta, which stays hidden');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000802'::uuid, 'down')$$, 'move the hidden Beta down');
reset role;
select is(pg_temp.am_state('am.main'), 'Alpha=1,Beta=2(hidden),Gamma=3', 'a hidden type can be moved too');
-- A type created after a move is last, also with a hidden one in the list.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select set_config('am.delta', public.create_ticket_type(current_setting('am.main')::uuid, 'Delta', 'Added after a move', 1000, 10)::text, true);
reset role;
select is(pg_temp.am_state('am.main'), 'Alpha=1,Beta=2(hidden),Gamma=3,Delta=4', 'a type created after the moves is last');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type(current_setting('am.delta')::uuid, 'up')$$, 'the new type can be moved up');
reset role;
select is(pg_temp.am_state('am.main'), 'Alpha=1,Beta=2(hidden),Delta=3,Gamma=4', 'up: Delta swaps with Gamma');
select is(pg_temp.am_ctids('am.other'), current_setting('am.ctid_other'), 'another event''s rows were never touched');

-- The order is (sort_order, created_at, id). Late has the lowest id but the latest created_at; Mid-a and Mid-b tie on
-- created_at and are told apart by id. Moving Late up from last swaps it with Mid-b.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000821'::uuid, 'up')$$, 'move Late up');
reset role;
select is(pg_temp.am_state('am.order'), 'Early=1,Mid-a=2,Late=3,Mid-b=4', 'created_at then id decide the order of types tied at 0, and all four are renumbered');
-- Gaps in sort_order are renumbered too: G2 (10), G3 (20), G1 (30); G2 moves down.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000832'::uuid, 'down')$$, 'move G2 down');
reset role;
select is(pg_temp.am_state('am.gap'), 'G3=1,G2=2,G1=3', 'sort_order comes first and the gaps are renumbered 1..3');
-- Published and sales_closed work (both functions; a hidden type can still be moved).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000841'::uuid, false)$$, 'hide on a published event');
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000841'::uuid, 'down')$$, 'move on a published event');
reset role;
select is(pg_temp.am_state('am.pub'), 'Pub two=1,Pub one=2(hidden)', 'published: hidden and moved');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_active('00000000-0000-0000-0000-000000000851'::uuid, false)$$, 'hide on a sales_closed event');
select lives_ok($$select public.move_ticket_type('00000000-0000-0000-0000-000000000851'::uuid, 'down')$$, 'move on a sales_closed event');
reset role;
select is(pg_temp.am_state('am.closed'), 'Closed two=1,Closed one=2(hidden)', 'sales_closed: hidden and moved');

select * from finish();
rollback;
