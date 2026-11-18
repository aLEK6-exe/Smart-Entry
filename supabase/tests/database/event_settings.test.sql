-- Tests for event settings (step 1.10 Part 1.1): update_event_settings and the revoked UPDATE grant on its seven columns.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Event short addresses are unique across ALL organizations, and a development database may already hold
-- real events. Every address used here starts with 'pgtap-set-', so a real event is very unlikely to be in
-- the way. The events are made with create_event (as the postgres role, with the owner's claims set), so
-- this file needs to know nothing about the table's other columns.
--
-- Not covered here: two calls at the same instant (the organization and event row locks, and a manager who
-- is removed, an organization that is suspended or an event whose status changes while a call waits for
-- them). All of that needs two connections, and a pgTAP file is a single transaction.
--
-- "No UPDATE ran" is proved with the row's ctid (every UPDATE makes a new row version with a new ctid), not
-- with updated_at: inside one transaction now() never moves, so updated_at could not tell the difference.
--
-- The seven settings: hold_minutes, proof_required, max_entries_per_order, allow_separate, allow_group,
-- recipient_names, bank_details_override. rls.test.sql uses capacity (which no part of 1.10 locks) as its
-- witness for "a manager can edit events", so it does not depend on this file.
begin;
create extension if not exists pgtap with schema extensions;
select plan(96);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general): aa01 owner · aa02 manager · aa03 reviewer · aa04 door staff · aa05 RRPP
--                  aa07 former owner (removed, active = false)
-- Org B: bb01 owner.  Org D: ff01 owner, suspended after its event is made.
-- dd01: platform admin, member of nothing.  ee01: a stranger, member of nothing.
--
-- Events (ids kept in settings set.*): all start 2026-12-05 22:00 UTC, end 2026-12-06 04:00 UTC, timezone
-- America/Asuncion, currency USD, and the table's default settings (hold 1440, proof on, max 10,
-- separate and group on, names optional, no override).
--   draft 'Draft Night' · published 'Published Night' · closed (sales_closed) 'Closed Night'
--   ended 'Ended Night' · cancelled 'Cancelled Night' (all org A) · b 'Other Night' (org B) · d (org D)
--
-- The payload used in most calls (only the value under test changes): hold 1440, proof on, max 10,
-- separate on, group on, names 'optional', no override (the table's defaults).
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
select set_config('set.draft', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Draft Night', 'pgtap-set-draft', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('set.published', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Published Night', 'pgtap-set-published', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('set.closed', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Closed Night', 'pgtap-set-closed', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('set.ended', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Ended Night', 'pgtap-set-ended', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('set.cancelled', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Cancelled Night', 'pgtap-set-cancelled', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select set_config('set.b', public.create_event('00000000-0000-0000-0000-0000000000b0', 'Other Night', 'pgtap-set-b', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('set.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'Suspended Night', 'pgtap-set-d', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published'   where id = current_setting('set.published')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('set.closed')::uuid;
update public.events set status = 'ended'        where id = current_setting('set.ended')::uuid;
update public.events set status = 'cancelled'    where id = current_setting('set.cancelled')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'permission denied for function update_event_settings', 'anon cannot change event settings');

-- ---------------------------------------------------------------------------
-- authenticated, but no signed-in user in the request
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot change event settings');

-- ---------------------------------------------------------------------------
-- Everybody who is not an owner or a manager of the event's organization is refused
-- ---------------------------------------------------------------------------
-- Reviewer (aa03): refused, and authority outranks both bad values and a locked status.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'a payment reviewer cannot change event settings');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 0, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'authority is checked before the values: a refused person with a bad hold time hears "not allowed"');
select throws_ok($$select public.update_event_settings(current_setting('set.ended')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'authority is checked before the status: a refused person on an ended event hears "not allowed"');

-- Door staff (aa04)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'door staff cannot change event settings');

-- RRPP (aa05)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'an RRPP cannot change event settings');

-- A stranger (ee01), a removed owner (aa07) and a platform admin (dd01), none of them a member
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'a stranger cannot change event settings');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'a removed owner cannot change event settings');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'a platform admin cannot change event settings through the function (admins use the server)');

-- The owner of a suspended organization (ff01), on that organization's own event
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.d')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot change event settings');

-- The owner of another organization (bb01) on org A's event, and an event that does not exist
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'the owner of another organization cannot change the settings of this event');
select throws_ok($$select public.update_event_settings('00000000-0000-0000-0000-000000000bad', 1440, true, 10, true, true, 'optional', null)$$, '42501',
  'not allowed', 'an unknown event answers "not allowed", so nobody can probe event ids');

-- None of those refusals changed anything or wrote an audit entry (read as the postgres role).
reset role;
select is((select hold_minutes = 1440 and proof_required and max_entries_per_order = 10 and allow_separate and allow_group
                  and recipient_names = 'optional' and bank_details_override is null
             from public.events where id = current_setting('set.draft')::uuid), true,
  'refused calls left the settings as they were');
select is((select count(*) from public.audit_log
            where action = 'event.settings_updated' and event_id in (select id from public.events where slug like 'pgtap-set-%')),
  0::bigint, 'refused calls wrote no audit entry');

-- ---------------------------------------------------------------------------
-- Owner (aa01): a change of a draft event, and what it stores and logs
-- (separate and group cannot both change from the defaults, because at least one must stay on)
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 90, false, 5, false, true, 'required', '{"bank":"Banco Itau","holder":"Ana Gomez","account":"123456","notes":"Pay at the door"}'::jsonb)$$,
  'an owner can change the settings of a draft event');
reset role;
select is((select hold_minutes = 90 and proof_required = false and max_entries_per_order = 5 and allow_separate = false
                  and allow_group = true and recipient_names = 'required'
             from public.events where id = current_setting('set.draft')::uuid), true,
  'the six plain settings are stored');
select is((select bank_details_override from public.events where id = current_setting('set.draft')::uuid),
  '{"bank":"Banco Itau","holder":"Ana Gomez","account":"123456","notes":"Pay at the door"}'::jsonb,
  'the bank details override is stored as sent');
select is((select count(*) from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid),
  1::bigint, 'a change writes exactly one audit entry');
select is((select metadata from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid order by id desc limit 1),
  '{"changed":["hold_minutes","proof_required","max_entries_per_order","allow_separate","recipient_names","bank_details_override"],"bank_fields":["bank","holder","account","notes"]}'::jsonb,
  'the audit entry names the changed settings in the order of the parameters (allow_group did not change), and the bank keys');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa01' and org_id = '00000000-0000-0000-0000-0000000000a0'
                  and entity = 'event' and entity_id = event_id
             from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid), true,
  'the audit entry has the actor, the organization, entity event and the event as entity_id');
select is((select metadata::text ~ 'Banco|Itau|Ana|Gomez|123456|Pay at'
             from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid), false,
  'no value appears in the audit metadata, names only');

-- Manager (aa02): changes one setting of a published event
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.published')::uuid, 1440, false, 10, true, true, 'optional', null)$$,
  'a manager can change the settings of a published event');
reset role;
select is((select count(*) from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.published')::uuid),
  1::bigint, 'the manager''s change wrote one audit entry');
select is((select metadata from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.published')::uuid order by id desc limit 1),
  '{"changed":["proof_required"]}'::jsonb,
  'only the setting that differs is named, and no bank_fields without a bank change');

-- Owner again: the entry options both change in one call (separate back on, group off).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 90, false, 5, true, false, 'required', '{"bank":"Banco Itau","holder":"Ana Gomez","account":"123456","notes":"Pay at the door"}'::jsonb)$$,
  'an owner can swap the entry options');
reset role;
select is((select metadata from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid order by id desc limit 1),
  '{"changed":["allow_separate","allow_group"]}'::jsonb,
  'both entry options are named, and nothing else');

-- ---------------------------------------------------------------------------
-- A no-op: the stored values sent again, and the three ways of saying "no override". No UPDATE, no audit entry.
-- ---------------------------------------------------------------------------
select set_config('set.ctid', (select ctid::text from public.events where id = current_setting('set.published')::uuid), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.published')::uuid, 1440, false, 10, true, true, 'optional', null)$$,
  'sending the stored settings again is accepted');
select lives_ok($$select public.update_event_settings(current_setting('set.published')::uuid, 1440, false, 10, true, true, 'optional', '{}'::jsonb)$$,
  'an empty object means "no override" and the stored override is already null');
select lives_ok($$select public.update_event_settings(current_setting('set.published')::uuid, 1440, false, 10, true, true, 'optional', 'null'::jsonb)$$,
  'a JSON null means "no override" too');
reset role;
select is((select ctid::text from public.events where id = current_setting('set.published')::uuid), current_setting('set.ctid'),
  'no UPDATE ran: the row is the same version');
select is((select count(*) from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.published')::uuid),
  1::bigint, 'and no audit entry was written');

-- ---------------------------------------------------------------------------
-- The override: clearing it, key order, and which keys are named (owner aa01, draft event)
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 90, false, 5, true, false, 'required', '{}'::jsonb)$$,
  'an empty object clears the override');
reset role;
select is((select bank_details_override is null from public.events where id = current_setting('set.draft')::uuid), true,
  'clearing stores null, not an empty object');
select is((select metadata from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid order by id desc limit 1),
  '{"changed":["bank_details_override"],"bank_fields":["bank","holder","account","notes"]}'::jsonb,
  'removing every key names all four');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 90, false, 5, true, false, 'required', '{"account":"1","bank":"B"}'::jsonb)$$,
  'a new override with two keys is accepted');
reset role;
select is((select metadata from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid order by id desc limit 1),
  '{"changed":["bank_details_override"],"bank_fields":["bank","account"]}'::jsonb,
  'adding two keys names those two, in the order bank, holder, account, notes');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 90, false, 5, true, false, 'required', '{"bank":"B","account":"1"}'::jsonb)$$,
  'the same override with its keys in another order is accepted');
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 90, false, 5, true, false, 'required', '{"bank":"B"}'::jsonb)$$,
  'removing one key is accepted');
reset role;
select is((select metadata from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid order by id desc limit 1),
  '{"changed":["bank_details_override"],"bank_fields":["account"]}'::jsonb,
  'removing one key names only that key');
select is((select count(*) from public.audit_log where action = 'event.settings_updated' and event_id = current_setting('set.draft')::uuid),
  5::bigint, 'key order alone is no change: five entries so far for the draft event');

-- ---------------------------------------------------------------------------
-- Statuses: sales_closed can be changed; ended and cancelled are locked, and a locked event outranks bad values
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.closed')::uuid, 60, true, 10, true, true, 'optional', null)$$,
  'an owner can change the settings of a sales-closed event');
select throws_ok($$select public.update_event_settings(current_setting('set.ended')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '55000',
  'event_locked', 'the settings of an ended event cannot be changed');
select throws_ok($$select public.update_event_settings(current_setting('set.cancelled')::uuid, 1440, true, 10, true, true, 'optional', null)$$, '55000',
  'event_locked', 'the settings of a cancelled event cannot be changed');
select throws_ok($$select public.update_event_settings(current_setting('set.ended')::uuid, 0, true, 10, true, true, 'optional', null)$$, '55000',
  'event_locked', 'a locked event outranks bad values: an ended event with a bad hold time hears event_locked');
reset role;
select is((select hold_minutes = 1440 from public.events where id = current_setting('set.ended')::uuid), true,
  'the locked events were not changed');

-- ---------------------------------------------------------------------------
-- Bad values (owner aa01, draft event). The first problem is the one reported; nothing is written.
-- ---------------------------------------------------------------------------
select set_config('set.snap', (select (to_jsonb(e))::text from public.events e where e.id = current_setting('set.draft')::uuid), true);
select set_config('set.audits', (select count(*)::text from public.audit_log where event_id = current_setting('set.draft')::uuid), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 0, true, 10, true, true, 'optional', null)$$, '22023',
  'hold_minutes_invalid', 'a hold time of 0 is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 10081, true, 10, true, true, 'optional', null)$$, '22023',
  'hold_minutes_invalid', 'a hold time of 10081 minutes (one past 7 days) is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, null, true, 10, true, true, 'optional', null)$$, '22023',
  'hold_minutes_invalid', 'a null hold time is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, null, 10, true, true, 'optional', null)$$, '22023',
  'proof_required_invalid', 'a null proof setting is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 0, true, true, 'optional', null)$$, '22023',
  'max_entries_invalid', '0 entries per order is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 101, true, true, 'optional', null)$$, '22023',
  'max_entries_invalid', '101 entries per order is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, null, true, true, 'optional', null)$$, '22023',
  'max_entries_invalid', 'a null maximum is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, false, false, 'optional', null)$$, '22023',
  'entry_options_invalid', 'both entry options off is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, null, true, 'optional', null)$$, '22023',
  'entry_options_invalid', 'a null separate option is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, null, 'optional', null)$$, '22023',
  'entry_options_invalid', 'a null group option is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'sometimes', null)$$, '22023',
  'recipient_names_invalid', 'an unknown recipient names word is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, '', null)$$, '22023',
  'recipient_names_invalid', 'an empty recipient names word is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, null, null)$$, '22023',
  'recipient_names_invalid', 'a null recipient names word is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'Optional', null)$$, '22023',
  'recipient_names_invalid', 'the word is case-sensitive');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', '{"pin":"1"}'::jsonb)$$, '22023',
  'bank_details_invalid', 'an override with an unknown key is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', '{"bank":5}'::jsonb)$$, '22023',
  'bank_details_invalid', 'an override with a value that is not text is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', '{"bank":"  "}'::jsonb)$$, '22023',
  'bank_details_invalid', 'an override with a blank value is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', jsonb_build_object('bank', repeat('x', 101)))$$, '22023',
  'bank_details_invalid', 'a bank name of 101 characters is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', jsonb_build_object('notes', repeat('x', 501)))$$, '22023',
  'bank_details_invalid', 'notes of 501 characters are refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', '[]'::jsonb)$$, '22023',
  'bank_details_invalid', 'an override that is a list is refused');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', '"x"'::jsonb)$$, '22023',
  'bank_details_invalid', 'an override that is a bare string is refused');

-- The order of the checks: each call below is wrong in the named value AND in every one after it.
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 0, null, 0, false, false, 'x', '[]'::jsonb)$$, '22023',
  'hold_minutes_invalid', 'everything wrong: the hold time is reported first');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, null, 0, false, false, 'x', '[]'::jsonb)$$, '22023',
  'proof_required_invalid', 'then the proof setting');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 0, false, false, 'x', '[]'::jsonb)$$, '22023',
  'max_entries_invalid', 'then the maximum per order');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, false, false, 'x', '[]'::jsonb)$$, '22023',
  'entry_options_invalid', 'then the entry options');
select throws_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'x', '[]'::jsonb)$$, '22023',
  'recipient_names_invalid', 'then the recipient names');
reset role;
select is((select to_jsonb(e)::text from public.events e where e.id = current_setting('set.draft')::uuid), current_setting('set.snap'),
  'none of the refused calls changed the event (not even updated_at)');
select is((select count(*)::text from public.audit_log where event_id = current_setting('set.draft')::uuid), current_setting('set.audits'),
  'and none of them wrote an audit entry');

-- The limits themselves are accepted (owner aa01, draft event).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1, true, 10, true, true, 'optional', null)$$,
  'a hold time of 1 minute is accepted');
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 10080, true, 10, true, true, 'optional', null)$$,
  'a hold time of 10080 minutes (7 days) is accepted');
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 1, true, true, 'optional', null)$$,
  '1 entry per order is accepted');
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 100, true, true, 'optional', null)$$,
  '100 entries per order are accepted');
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'off', null)$$,
  'recipient names off is accepted');
select lives_ok($$select public.update_event_settings(current_setting('set.draft')::uuid, 1440, true, 10, true, true, 'optional', jsonb_build_object('bank', repeat('x', 100), 'notes', repeat('y', 500)))$$,
  'a bank name of 100 characters and notes of 500 characters are accepted');
reset role;
select is((select length(bank_details_override ->> 'bank') = 100 and length(bank_details_override ->> 'notes') = 500
             from public.events where id = current_setting('set.draft')::uuid), true,
  'the long override was stored whole');

-- ---------------------------------------------------------------------------
-- update_event_settings leaves every other column alone (published event, full change by the owner)
-- ---------------------------------------------------------------------------
update public.events set listed_publicly = true, cover_image_path = 'covers/pgtap-set.jpg', capacity = 500, door_manual_admit = true
 where id = current_setting('set.published')::uuid;
select set_config('set.snap2', (select (to_jsonb(e) - array['hold_minutes','proof_required','max_entries_per_order','allow_separate','allow_group','recipient_names','bank_details_override','updated_at'])::text
                                 from public.events e where e.id = current_setting('set.published')::uuid), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_event_settings(current_setting('set.published')::uuid, 30, true, 2, true, false, 'off', '{"notes":"x"}'::jsonb)$$,
  'an owner can change every setting of a published event');
reset role;
select is((select to_jsonb(e) - array['hold_minutes','proof_required','max_entries_per_order','allow_separate','allow_group','recipient_names','bank_details_override','updated_at']
             from public.events e where e.id = current_setting('set.published')::uuid), current_setting('set.snap2')::jsonb,
  'every column outside the seven (and updated_at) is exactly as it was');
select is((select hold_minutes = 30 and max_entries_per_order = 2 and recipient_names = 'off' and allow_group = false
                  and slug = 'pgtap-set-published' and status = 'published' and currency = 'USD'
                  and listed_publicly = true and cover_image_path = 'covers/pgtap-set.jpg' and capacity = 500 and door_manual_admit = true
             from public.events where id = current_setting('set.published')::uuid), true,
  'the settings changed, while slug, status, currency, listed_publicly, cover_image_path, capacity and door_manual_admit did not');

-- ---------------------------------------------------------------------------
-- The revoked column grants: an owner cannot UPDATE any of the seven columns directly. The message is not
-- compared (Postgres words a column-level denial its own way); the SQLSTATE 42501 is what matters.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$update public.events set hold_minutes = 5 where id = current_setting('set.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE hold_minutes directly');
select throws_ok($$update public.events set proof_required = false where id = current_setting('set.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE proof_required directly');
select throws_ok($$update public.events set max_entries_per_order = 3 where id = current_setting('set.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE max_entries_per_order directly');
select throws_ok($$update public.events set allow_separate = true where id = current_setting('set.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE allow_separate directly');
select throws_ok($$update public.events set allow_group = true where id = current_setting('set.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE allow_group directly');
select throws_ok($$update public.events set recipient_names = 'off' where id = current_setting('set.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE recipient_names directly');
select throws_ok($$update public.events set bank_details_override = null where id = current_setting('set.draft')::uuid$$, '42501', null,
  'the browser cannot UPDATE bank_details_override directly');

-- What was NOT revoked still works for the owner: capacity and door_manual_admit keep their direct grants.
select lives_ok($$update public.events set capacity = 250 where id = current_setting('set.draft')::uuid$$,
  'the browser can still UPDATE capacity directly');
select lives_ok($$update public.events set door_manual_admit = true where id = current_setting('set.draft')::uuid$$,
  'the browser can still UPDATE door_manual_admit directly');
reset role;
select is((select capacity = 250 and door_manual_admit = true from public.events where id = current_setting('set.draft')::uuid), true,
  'both direct changes took effect (the row-level policy still lets the owner through)');

-- ---------------------------------------------------------------------------
-- Who may run the function at all
-- ---------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.update_event_settings(uuid, integer, boolean, integer, boolean, boolean, text, jsonb)', 'execute'), false, 'anon has no EXECUTE on update_event_settings');
select is(has_function_privilege('authenticated', 'public.update_event_settings(uuid, integer, boolean, integer, boolean, boolean, text, jsonb)', 'execute'), true, 'authenticated has EXECUTE on update_event_settings');

select * from finish();
rollback;
