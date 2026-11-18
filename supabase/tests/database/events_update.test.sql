-- Tests for editing events (step 1.9a Part B): update_event and the revoked UPDATE grant on its ten columns.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Event short addresses are unique across ALL organizations, and a development database may already hold
-- real events. Every address used here starts with 'pgtap-upd-', so a real event is very unlikely to be in
-- the way. The events are made with create_event (as the postgres role, with the owner's claims set), so
-- this file needs to know nothing about the table's other columns.
--
-- Not covered here: two calls at the same instant (the organization and event row locks, and a manager who
-- is removed, an organization that is suspended or an event whose status changes while a call waits for
-- them). All of that needs two connections, and a pgTAP file is a single transaction.
--
-- "No UPDATE ran" is proved with the row's ctid (every UPDATE makes a new row version with a new ctid), not
-- with updated_at: inside one transaction now() never moves, so updated_at could not tell the difference.
begin;
create extension if not exists pgtap with schema extensions;
select plan(93);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general): aa01 owner · aa02 manager · aa03 reviewer · aa04 door staff · aa05 RRPP
--                  aa07 former owner (removed, active = false)
-- Org B: bb01 owner.  Org D: ff01 owner, suspended after its event is made.
-- dd01: platform admin, member of nothing.  ee01: a stranger, member of nothing.
--
-- Events (ids kept in settings upd.*): all start 2026-12-05 22:00 UTC, end 2026-12-06 04:00 UTC, timezone
-- America/Asuncion, currency USD, optional text fields empty.
--   draft 'Draft Night' · published 'Published Night' · closed (sales_closed) 'Closed Night'
--   ended 'Ended Night' · cancelled 'Cancelled Night' (all org A) · b 'Other Night' (org B) · d (org D)
--
-- The payload used in most calls (only the value under test changes):
--   title 'Edited Night', no description, starts '2026-12-07 22:00:00+00', ends '2026-12-08 04:00:00+00',
--   timezone 'UTC', no venue, address, map link, category or city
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
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager',          true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff',       true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp',             true,  'RRPPCODE1'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'owner',            false, null),
  ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner',            true,  null);

-- The events (the claims only say who is calling; the role stays postgres).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select set_config('upd.draft', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Draft Night', 'pgtap-upd-draft', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('upd.published', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Published Night', 'pgtap-upd-published', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('upd.closed', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Closed Night', 'pgtap-upd-closed', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('upd.ended', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Ended Night', 'pgtap-upd-ended', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('upd.cancelled', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Cancelled Night', 'pgtap-upd-cancelled', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select set_config('upd.b', public.create_event('00000000-0000-0000-0000-0000000000b0', 'Other Night', 'pgtap-upd-b', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('upd.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'Suspended Night', 'pgtap-upd-d', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published'   where id = current_setting('upd.published')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('upd.closed')::uuid;
update public.events set status = 'ended'        where id = current_setting('upd.ended')::uuid;
update public.events set status = 'cancelled'    where id = current_setting('upd.cancelled')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'permission denied for function update_event', 'anon cannot edit an event');

-- ---------------------------------------------------------------------------
-- authenticated, but no signed-in user in the request
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot edit an event');

-- ---------------------------------------------------------------------------
-- Everybody who is not an owner or a manager of the event's organization is refused
-- ---------------------------------------------------------------------------
-- Reviewer (aa03): refused, and authority outranks both a locked status and bad values.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'a payment reviewer cannot edit an event');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, '', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'authority is checked before the values: a refused person with a bad title hears "not allowed"');
select throws_ok($$select public.update_event(current_setting('upd.ended')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'authority is checked before the status: a refused person on an ended event hears "not allowed"');

-- Door staff (aa04)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'door staff cannot edit an event');

-- RRPP (aa05)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'an RRPP cannot edit an event');

-- A stranger (ee01), a removed owner (aa07) and a platform admin (dd01), none of them a member
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'a stranger cannot edit an event');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'a removed owner cannot edit an event');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'a platform admin cannot edit an event through the function (admins use the server)');

-- The owner of a suspended organization (ff01), on that organization's own event
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.d')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot edit its event');

-- The owner of ANOTHER organization (bb01), on an event of org A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'the owner of another organization cannot edit this event');

-- An owner (aa01) with an event that does not exist, or no event at all: the same answer as a foreign one
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.update_event('00000000-0000-0000-0000-0000000000ee', 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'an unknown event answers "not allowed", so ids cannot be probed');
select throws_ok($$select public.update_event(null, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '42501',
  'not allowed', 'a missing event id answers "not allowed" too');

-- None of those refusals changed anything or wrote an audit entry (read as the postgres role).
reset role;
select is((select title from public.events where id = current_setting('upd.draft')::uuid), 'Draft Night',
  'refused calls left the event as it was');
select is((select count(*) from public.audit_log
            where action = 'event.updated' and event_id in (select id from public.events where slug like 'pgtap-upd-%')),
  0::bigint, 'refused calls wrote no audit entry');

-- ---------------------------------------------------------------------------
-- Owner (aa01): a full edit of a draft event, and what it stores and logs
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', 'About the night', '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', 'The Venue', '1 Main St', 'https://maps.example.com/x', 'Party', 'Asuncion')$$,
  'an owner can edit a draft event');
reset role;
select is((select title = 'Edited Night' and description = 'About the night' and venue_name = 'The Venue' and address = '1 Main St'
                  and map_url = 'https://maps.example.com/x' and category = 'Party' and city = 'Asuncion'
             from public.events where id = current_setting('upd.draft')::uuid), true,
  'title, description, venue, address, map link, category and city are stored');
select is((select starts_at = '2026-12-07 22:00:00+00'::timestamptz and ends_at = '2026-12-08 04:00:00+00'::timestamptz and timezone = 'UTC'
             from public.events where id = current_setting('upd.draft')::uuid), true,
  'the start, the end and the timezone are stored');
select is((select count(*) from public.audit_log where action = 'event.updated' and event_id = current_setting('upd.draft')::uuid),
  1::bigint, 'a change writes exactly one audit entry');
select is((select metadata from public.audit_log where action = 'event.updated' and event_id = current_setting('upd.draft')::uuid),
  '{"changed":["title","description","starts_at","ends_at","timezone","venue_name","address","map_url","category","city"]}'::jsonb,
  'the audit entry names the changed fields, in the order of the parameters');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa01' and org_id = '00000000-0000-0000-0000-0000000000a0'
                  and entity = 'event' and entity_id = event_id
             from public.audit_log where action = 'event.updated' and event_id = current_setting('upd.draft')::uuid), true,
  'the audit entry has the actor, the organization, entity event and the event as entity_id');
select is((select metadata::text ~ 'Edited Night|About the night|The Venue|Main St|maps.example|Party|Asuncion'
             from public.audit_log where action = 'event.updated' and event_id = current_setting('upd.draft')::uuid), false,
  'no value appears in the audit metadata, names only');

-- ---------------------------------------------------------------------------
-- Manager (aa02): edits a published event, only the city changes
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.update_event(current_setting('upd.published')::uuid, 'Published Night', null, '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', null, null, null, null, 'Encarnacion')$$,
  'a manager can edit a published event');
reset role;
select is((select count(*) from public.audit_log where action = 'event.updated' and event_id = current_setting('upd.published')::uuid),
  1::bigint, 'the manager''s change wrote one audit entry');
select is((select metadata from public.audit_log where action = 'event.updated' and event_id = current_setting('upd.published')::uuid),
  '{"changed":["city"]}'::jsonb, 'only the field that differs is named');

-- ---------------------------------------------------------------------------
-- A no-op: the stored values sent again, with and without padding. No UPDATE, no audit entry.
-- ---------------------------------------------------------------------------
select set_config('upd.ctid', (select ctid::text from public.events where id = current_setting('upd.published')::uuid), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event(current_setting('upd.published')::uuid, 'Published Night', null, '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', null, null, null, null, 'Encarnacion')$$,
  'sending the stored values again is accepted');
select lives_ok($$select public.update_event(current_setting('upd.published')::uuid, E'  Published Night \t', E'\n', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', '   ', E'\t', '', E' \r\n', E'\tEncarnacion  ')$$,
  'the stored values sent with padding, and empty values for the empty fields, are accepted');
reset role;
select is((select count(*) from public.audit_log where action = 'event.updated' and event_id = current_setting('upd.published')::uuid),
  1::bigint, 'a no-op writes no audit entry (padding alone is not a change)');
select is((select ctid::text from public.events where id = current_setting('upd.published')::uuid), current_setting('upd.ctid'),
  'a no-op runs no UPDATE: the row is still the same version');

-- ---------------------------------------------------------------------------
-- sales_closed can be edited; a value equal to the stored one is still checked
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event(current_setting('upd.closed')::uuid, 'Closed Night Two', null, '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', null, null, null, null, null)$$,
  'an owner can edit a sales_closed event');
reset role;
select is((select title from public.events where id = current_setting('upd.closed')::uuid), 'Closed Night Two',
  'the sales_closed event was changed');
-- A timezone stored before the rule existed (the column has no check), sent back unchanged, is refused.
update public.events set timezone = 'Not/AZone' where id = current_setting('upd.closed')::uuid;
set local role authenticated;
select throws_ok($$select public.update_event(current_setting('upd.closed')::uuid, 'Closed Night Two', null, '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'Not/AZone', null, null, null, null, null)$$, '22023',
  'timezone_invalid', 'a value equal to the stored one is still checked');

-- ---------------------------------------------------------------------------
-- ended and cancelled are locked (and a locked event outranks bad values)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.update_event(current_setting('upd.ended')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '55000',
  'event_locked', 'an ended event cannot be edited');
select throws_ok($$select public.update_event(current_setting('upd.cancelled')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '55000',
  'event_locked', 'a cancelled event cannot be edited');
select throws_ok($$select public.update_event(current_setting('upd.ended')::uuid, '', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '55000',
  'event_locked', 'a locked event outranks bad values: an ended event with a bad title says event_locked');
reset role;
select is((select (select title from public.events where id = current_setting('upd.ended')::uuid) = 'Ended Night'
              and (select title from public.events where id = current_setting('upd.cancelled')::uuid) = 'Cancelled Night'
              and not exists (select 1 from public.audit_log where action = 'event.updated'
                                 and event_id in (current_setting('upd.ended')::uuid, current_setting('upd.cancelled')::uuid))), true,
  'locked events were not changed and wrote no audit entry');

-- ---------------------------------------------------------------------------
-- Bad values, one at a time (owner aa01, draft event). Everything else in the call is valid.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);

-- title: 2 to 140 characters after trimming
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, null, null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'title_invalid', 'a missing title is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, '', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'title_invalid', 'an empty title is refused (it does not become null)');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, ' a ', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'title_invalid', 'a title of one character after trimming is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, repeat('a', 141), null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'title_invalid', 'a title of 141 characters is refused');

-- description: at most 5000 characters
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', repeat('a', 5001), '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'description_too_long', 'a description of 5001 characters is refused, not cut short');

-- timezone: an exact name, and never empty
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'Mars/Olympus', null, null, null, null, null)$$, '22023',
  'timezone_invalid', 'an invented timezone is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', '', null, null, null, null, null)$$, '22023',
  'timezone_invalid', 'an empty timezone is refused (on edit it would silently move the event)');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', null, null, null, null, null, null)$$, '22023',
  'timezone_invalid', 'a missing timezone is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', ' UTC', null, null, null, null, null)$$, '22023',
  'timezone_invalid', 'a timezone with a space in front is refused (it is not trimmed)');

-- dates: both present and finite, the end after the start
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, null, '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'dates_invalid', 'a missing start is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', null, 'UTC', null, null, null, null, null)$$, '22023',
  'dates_invalid', 'a missing end is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-07 22:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'dates_invalid', 'an end equal to the start is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-08 04:00:00+00', '2026-12-07 22:00:00+00', 'UTC', null, null, null, null, null)$$, '22023',
  'dates_invalid', 'an end before the start is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', 'infinity', 'UTC', null, null, null, null, null)$$, '22023',
  'dates_invalid', 'an infinite end is refused');

-- venue name 120, address 200, category 60, city 80 characters
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', repeat('v', 121), null, null, null, null)$$, '22023',
  'venue_name_too_long', 'a venue name of 121 characters is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, repeat('a', 201), null, null, null)$$, '22023',
  'address_too_long', 'an address of 201 characters is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, repeat('c', 61), null)$$, '22023',
  'category_too_long', 'a category of 61 characters is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, null, repeat('y', 81))$$, '22023',
  'city_too_long', 'a city of 81 characters is refused');

-- map link: length first (501 is refused, even when it is a well-formed link, or no link at all), then the pattern
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'https://x.com/' || repeat('a', 487), null, null)$$, '22023',
  'map_url_too_long', 'a well-formed map link of 501 characters is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, repeat('x', 501), null, null)$$, '22023',
  'map_url_too_long', 'a too-long value that is not a link either says too long: the length is checked before the pattern');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'http://x.com', null, null)$$, '22023',
  'map_url_invalid', 'an http:// map link is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'Https://x.com', null, null)$$, '22023',
  'map_url_invalid', 'a map link with a capital H is refused (the app lower-cases it, the database does not)');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'https://user@x.com', null, null)$$, '22023',
  'map_url_invalid', 'a map link with a user@ part is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'https://x.com/a b', null, null)$$, '22023',
  'map_url_invalid', 'a map link with a space inside is refused');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'https://', null, null)$$, '22023',
  'map_url_invalid', 'a map link without a host is refused');

-- ---------------------------------------------------------------------------
-- The first problem is the one reported (each pair has two problems; the earlier one wins)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, '', null, null, null, 'Mars/Olympus', null, null, null, null, null)$$, '22023',
  'title_invalid', 'title comes before timezone and dates');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', repeat('a', 5001), '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'Mars/Olympus', null, null, null, null, null)$$, '22023',
  'description_too_long', 'description comes before timezone');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, null, '2026-12-08 04:00:00+00', 'Mars/Olympus', null, null, null, null, null)$$, '22023',
  'timezone_invalid', 'timezone comes before dates');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-07 22:00:00+00', 'UTC', repeat('v', 121), null, null, null, null)$$, '22023',
  'dates_invalid', 'dates come before the venue name');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', repeat('v', 121), repeat('a', 201), null, null, null)$$, '22023',
  'venue_name_too_long', 'venue name comes before address');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, repeat('a', 201), repeat('x', 501), null, null)$$, '22023',
  'address_too_long', 'address comes before the map link');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'http://x.com', repeat('c', 61), null)$$, '22023',
  'map_url_invalid', 'the map link comes before the category');
select throws_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, null, repeat('c', 61), repeat('y', 81))$$, '22023',
  'category_too_long', 'category comes before city');

-- ---------------------------------------------------------------------------
-- The limits themselves are accepted, counted in characters (not bytes)
-- ---------------------------------------------------------------------------
select lives_ok($$select public.update_event(current_setting('upd.draft')::uuid, repeat('t', 140), repeat(chr(233), 5000), '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', repeat('v', 120), repeat('a', 200), 'https://x.com/' || repeat('a', 486), repeat('c', 60), repeat('y', 80))$$,
  'values exactly at every limit are accepted');
reset role;
select is((select length(title) = 140 and length(description) = 5000 and length(venue_name) = 120 and length(address) = 200
                  and length(map_url) = 500 and length(category) = 60 and length(city) = 80
             from public.events where id = current_setting('upd.draft')::uuid), true,
  'they were stored whole (5000 two-byte characters count as 5000)');
set local role authenticated;
select lives_ok($$select public.update_event(current_setting('upd.draft')::uuid, 'Edited Night', null, '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', null, null, 'https://maps.example.com:8443/place/a%20b?q=1&r=2#top', null, null)$$,
  'a map link with a port, a path, a query and a fragment is accepted');

-- ---------------------------------------------------------------------------
-- Trimming, and "empty" becomes null (owner aa01, draft event)
-- ---------------------------------------------------------------------------
select lives_ok($$select public.update_event(current_setting('upd.draft')::uuid, E'  Hi \t', E'\n  Some text  \n', '2026-12-07 22:00:00+00', '2026-12-08 04:00:00+00', 'UTC', '   ', E'\n\t ', '  https://x.com/y  ', '', E' Luque\r\n')$$,
  'values with spaces, tabs and line breaks around them are accepted');
reset role;
select is((select title = 'Hi' and description = 'Some text' and map_url = 'https://x.com/y' and city = 'Luque'
             from public.events where id = current_setting('upd.draft')::uuid), true,
  'text is stored trimmed (and a two-letter title is fine)');
select is((select venue_name is null and address is null and category is null
             from public.events where id = current_setting('upd.draft')::uuid), true,
  'a value that is empty after trimming is stored as null, not as empty text');

-- ---------------------------------------------------------------------------
-- update_event leaves every other column alone (published event, full change by the owner)
-- ---------------------------------------------------------------------------
update public.events set listed_publicly = true, cover_image_path = 'covers/pgtap.jpg', hold_minutes = 45
 where id = current_setting('upd.published')::uuid;
select set_config('upd.snap', (select (to_jsonb(e) - array['title','description','starts_at','ends_at','timezone','venue_name','address','map_url','category','city','updated_at'])::text
                                 from public.events e where e.id = current_setting('upd.published')::uuid), true);
set local role authenticated;
select lives_ok($$select public.update_event(current_setting('upd.published')::uuid, 'Untouched Night', 'Some text', '2026-12-09 22:00:00+00', '2026-12-10 04:00:00+00', 'UTC', 'A venue', 'An address', 'https://m.example.com/p', 'Concert', 'Luque')$$,
  'an owner can change every field of a published event');
reset role;
select is((select to_jsonb(e) - array['title','description','starts_at','ends_at','timezone','venue_name','address','map_url','category','city','updated_at']
             from public.events e where e.id = current_setting('upd.published')::uuid), current_setting('upd.snap')::jsonb,
  'every column outside the ten (and updated_at) is exactly as it was');
select is((select title = 'Untouched Night' and slug = 'pgtap-upd-published' and status = 'published' and currency = 'USD'
                  and listed_publicly = true and cover_image_path = 'covers/pgtap.jpg' and hold_minutes = 45
             from public.events where id = current_setting('upd.published')::uuid), true,
  'the ten changed, while slug, status, currency, listed_publicly, cover_image_path and hold_minutes did not');

-- ---------------------------------------------------------------------------
-- The revoked column grants: an owner cannot UPDATE any of the ten columns directly. The message is not
-- compared (Postgres words a column-level denial its own way); the SQLSTATE 42501 is what matters.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$update public.events set title = 'Direct' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE title directly');
select throws_ok($$update public.events set description = 'Direct' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE description directly');
select throws_ok($$update public.events set starts_at = '2026-12-01 00:00:00+00' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE starts_at directly');
select throws_ok($$update public.events set ends_at = '2026-12-02 00:00:00+00' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE ends_at directly');
select throws_ok($$update public.events set timezone = 'UTC' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE timezone directly');
select throws_ok($$update public.events set venue_name = 'Direct' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE venue_name directly');
select throws_ok($$update public.events set address = 'Direct' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE address directly');
select throws_ok($$update public.events set map_url = 'https://x.com' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE map_url directly');
select throws_ok($$update public.events set category = 'Direct' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE category directly');
select throws_ok($$update public.events set city = 'Direct' where id = current_setting('upd.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE city directly');

-- The slug and the status lost their direct grants in step 1.10 Part 2.1 (publish_event, close_event_sales and
-- cancel_event are the only way to move the status, and nothing changes the slug; see event_lifecycle.test.sql).
-- Same refusal as the ten columns above: 42501, before the row policy is looked at.
select throws_ok($$update public.events set slug = 'pgtap-upd-closed-renamed' where id = current_setting('upd.closed')::uuid$$, '42501', null,
  'the browser can no longer UPDATE the slug directly');
select throws_ok($$update public.events set status = 'cancelled' where id = current_setting('upd.ended')::uuid$$, '42501', null,
  'the browser can no longer UPDATE the status directly');
reset role;
select is((select (select slug from public.events where id = current_setting('upd.closed')::uuid) = 'pgtap-upd-closed'
              and (select status::text from public.events where id = current_setting('upd.ended')::uuid) = 'ended'), true,
  'neither direct change took effect');

-- ---------------------------------------------------------------------------
-- The function itself
-- ---------------------------------------------------------------------------
select is((select prosecdef from pg_proc
            where oid = 'public.update_event(uuid, text, text, timestamptz, timestamptz, text, text, text, text, text, text)'::regprocedure), true,
  'update_event is security definer');

select * from finish();
rollback;
