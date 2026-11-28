-- Tests for setting, replacing and removing an event cover (step 1.9c Part 1.2): set_event_cover.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Event short addresses are unique across ALL organizations, so every address and e-mail used here starts
-- with 'pgtap-cvs-'. The events are made with create_event (as the postgres role, with the owner's claims
-- set), the same way events_update.test.sql does it. Cover files are fake rows inserted into storage.objects.
-- "No UPDATE ran" is proved with ctid: an UPDATE that changes nothing still writes a new row version.
--
-- Not covered here: two calls at the same instant (the organization and event row locks) and the Storage
-- API itself (Part 2). cover_image_path keeps its direct UPDATE grant until Part 1.3.

begin;
create extension if not exists pgtap with schema extensions;
select plan(63);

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
select set_config('cvs.draft', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Draft Night', 'pgtap-cvs-draft', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvs.published', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Published Night', 'pgtap-cvs-published', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvs.closed', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Closed Night', 'pgtap-cvs-closed', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvs.ended', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Ended Night', 'pgtap-cvs-ended', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvs.cancelled', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Cancelled Night', 'pgtap-cvs-cancelled', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select set_config('cvs.b', public.create_event('00000000-0000-0000-0000-0000000000b0', 'Other Night', 'pgtap-cvs-b', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('cvs.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'Suspended Night', 'pgtap-cvs-d', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published'   where id = current_setting('cvs.published')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('cvs.closed')::uuid;
update public.events set status = 'ended'        where id = current_setting('cvs.ended')::uuid;
update public.events set status = 'cancelled'    where id = current_setting('cvs.cancelled')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

-- ---------------------------------------------------------------------------
-- Cover files: fake rows in storage.objects (as postgres, so no storage policy is involved)
-- ---------------------------------------------------------------------------
select set_config('cvs.f1', current_setting('cvs.draft')     || '/c1000000-0000-0000-0000-000000000001.jpg',  true);
select set_config('cvs.f2', current_setting('cvs.draft')     || '/c1000000-0000-0000-0000-000000000002.png',  true);
select set_config('cvs.f3', current_setting('cvs.draft')     || '/c1000000-0000-0000-0000-000000000003.webp', true);
select set_config('cvs.fp', current_setting('cvs.published') || '/c1000000-0000-0000-0000-000000000010.jpg',  true);
select set_config('cvs.fc', current_setting('cvs.closed')    || '/c1000000-0000-0000-0000-000000000011.jpg',  true);
select set_config('cvs.fe', current_setting('cvs.ended')     || '/c1000000-0000-0000-0000-000000000012.jpg',  true);
select set_config('cvs.fx', current_setting('cvs.cancelled') || '/c1000000-0000-0000-0000-000000000013.jpg',  true);
select set_config('cvs.fb', current_setting('cvs.b')         || '/c1000000-0000-0000-0000-000000000014.jpg',  true);
select set_config('cvs.fd', current_setting('cvs.d')         || '/c1000000-0000-0000-0000-000000000015.jpg',  true);
-- Same shape as a real cover, but the object lives in another bucket: it must not count.
select set_config('cvs.f9', current_setting('cvs.draft')     || '/c1000000-0000-0000-0000-0000000000f9.jpg',  true);

insert into storage.objects (bucket_id, name) values
  ('event-covers', current_setting('cvs.f1')), ('event-covers', current_setting('cvs.f2')),
  ('event-covers', current_setting('cvs.f3')), ('event-covers', current_setting('cvs.fp')),
  ('event-covers', current_setting('cvs.fc')), ('event-covers', current_setting('cvs.fe')),
  ('event-covers', current_setting('cvs.fx')), ('event-covers', current_setting('cvs.fb')),
  ('event-covers', current_setting('cvs.fd')),
  ('payment-proofs', current_setting('cvs.f9'));

-- ---------------------------------------------------------------------------
-- Facts about the function (as postgres)
-- ---------------------------------------------------------------------------
select is((select prosecdef from pg_proc where oid = 'public.set_event_cover(uuid,text)'::regprocedure), true,
  'set_event_cover is security definer');
select ok(exists (select 1 from pg_proc where oid = 'public.set_event_cover(uuid,text)'::regprocedure and 'search_path=""' = any(proconfig)),
  'set_event_cover has a fixed, empty search_path');
select is((select prorettype::regtype::text from pg_proc where oid = 'public.set_event_cover(uuid,text)'::regprocedure), 'text',
  'set_event_cover returns text (the previous path)');
select ok(not has_function_privilege('anon', 'public.set_event_cover(uuid,text)', 'execute'),
  'anon cannot execute set_event_cover');
select ok(has_function_privilege('authenticated', 'public.set_event_cover(uuid,text)', 'execute'),
  'authenticated can execute set_event_cover');

-- ---------------------------------------------------------------------------
-- anon, and authenticated without a signed-in user
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'permission denied for function set_event_cover', 'anon cannot set a cover');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '28000', 'not authenticated', 'a request without a signed-in user cannot set a cover');

-- ---------------------------------------------------------------------------
-- Everybody who is not an owner or a manager of the event's organization is refused: not allowed
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'not allowed', 'a reviewer cannot set a cover');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'not allowed', 'door staff cannot set a cover');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'not allowed', 'an RRPP cannot set a cover');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'not allowed', 'a stranger cannot set a cover');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'not allowed', 'a removed owner cannot set a cover');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'not allowed', 'a platform admin cannot set a cover from the app (they go through the server)');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.d')::uuid, current_setting('cvs.fd'))$$,
  '42501', 'not allowed', 'the owner of a suspended organization cannot set a cover');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1'))$$,
  '42501', 'not allowed', 'the owner of another organization cannot set the cover of this event');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover('00000000-0000-0000-0000-00000000dead', '00000000-0000-0000-0000-00000000dead/c1000000-0000-0000-0000-000000000001.jpg')$$,
  '42501', 'not allowed', 'an unknown event answers not allowed, so event ids cannot be probed');

-- ---------------------------------------------------------------------------
-- Authority is checked before the status and before the input
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, 'garbage')$$,
  '42501', 'not allowed', 'a reviewer with a bad path hears not allowed, not cover_invalid');
select throws_ok($$select public.set_event_cover(current_setting('cvs.ended')::uuid, current_setting('cvs.fe'))$$,
  '42501', 'not allowed', 'a reviewer on an ended event hears not allowed, not event_locked');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, null)$$,
  '42501', 'not allowed', 'a stranger cannot remove a cover either');

-- ---------------------------------------------------------------------------
-- Nothing was written by any refusal
-- ---------------------------------------------------------------------------
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvs.draft')::uuid), null,
  'after the refusals the draft event still has no cover');
-- "created_at = now()" means "written by this file": now() is the transaction's own time, every
-- audit row takes it as its default, and this file is one transaction. Without it these
-- assertions read the whole table, and fail on a database that already holds data.
select is((select count(*) from public.audit_log where action = 'event.cover_changed' and created_at = now()), 0::bigint,
  'after the refusals there is no cover audit entry');

-- ---------------------------------------------------------------------------
-- The real changes on the draft event. Calls run as the owner or the manager; what they wrote is read back
-- as postgres (reset role), so no policy gets in the way of the checks.
-- ---------------------------------------------------------------------------

-- Add (owner): nothing was there before, so nothing comes back to delete
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select is(public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f1')), null,
  'adding a cover returns null: there was no previous file');
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvs.draft')::uuid), current_setting('cvs.f1'),
  'the event now points at the added file');
select is((select count(*) from public.audit_log where action = 'event.cover_changed' and event_id = current_setting('cvs.draft')::uuid), 1::bigint,
  'adding a cover writes exactly one audit entry');
select is((select count(*) from public.audit_log where action = 'event.cover_changed' and entity = 'event'
    and entity_id = current_setting('cvs.draft')::uuid and event_id = current_setting('cvs.draft')::uuid), 1::bigint,
  'the audit entry is about this event (entity, entity_id and event_id)');
select is((select count(*) from public.audit_log where action = 'event.cover_changed' and event_id = current_setting('cvs.draft')::uuid
    and org_id = '00000000-0000-0000-0000-0000000000a0' and actor_id = '00000000-0000-0000-0000-00000000aa01'), 1::bigint,
  'the audit entry carries the organization and the owner who made the change');
select is((select metadata from public.audit_log where action = 'event.cover_changed' and event_id = current_setting('cvs.draft')::uuid),
  '{"change": "added"}'::jsonb, 'the audit metadata is exactly {"change": "added"}');

-- Replace (manager): the previous path comes back so the app can delete that file
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select is(public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f2')), current_setting('cvs.f1'),
  'replacing a cover returns the previous path');
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvs.draft')::uuid), current_setting('cvs.f2'),
  'the event now points at the replacement');
select is((select count(*) from public.audit_log where event_id = current_setting('cvs.draft')::uuid
    and action = 'event.cover_changed' and metadata = '{"change": "replaced"}'::jsonb), 1::bigint,
  'replacing a cover writes one audit entry with change replaced');

-- Remove (owner): null removes the cover and the old path comes back
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select is(public.set_event_cover(current_setting('cvs.draft')::uuid, null), current_setting('cvs.f2'),
  'removing a cover returns the path it had');
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvs.draft')::uuid), null,
  'the event has no cover after the removal');
select is((select count(*) from public.audit_log where event_id = current_setting('cvs.draft')::uuid
    and action = 'event.cover_changed' and metadata = '{"change": "removed"}'::jsonb), 1::bigint,
  'removing a cover writes one audit entry with change removed');

-- Remove again, on an event that has no cover: nothing to do, nothing to log
set local role authenticated;
select is(public.set_event_cover(current_setting('cvs.draft')::uuid, null), null,
  'removing a cover that is not there returns null');
reset role;
select is((select count(*) from public.audit_log where action = 'event.cover_changed' and event_id = current_setting('cvs.draft')::uuid), 3::bigint,
  'removing a cover that is not there writes no audit entry');

-- The same path twice: the second call must not tell the app to delete the file the event still shows
set local role authenticated;
select is(public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f3')), null,
  'adding a third cover to the event works');
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvs.draft')::uuid), current_setting('cvs.f3'),
  'the event points at the third file');
select set_config('cvs.ctid', (select ctid::text from public.events where id = current_setting('cvs.draft')::uuid), true);
set local role authenticated;
select is(public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f3')), null,
  'setting the path the event already has returns null, so the live file is never deleted');
reset role;
select is((select count(*) from public.audit_log where action = 'event.cover_changed' and event_id = current_setting('cvs.draft')::uuid), 4::bigint,
  'setting the same path again writes no audit entry');
select is((select ctid::text from public.events where id = current_setting('cvs.draft')::uuid), current_setting('cvs.ctid'),
  'setting the same path again ran no UPDATE (the row version is unchanged)');

-- A manager can change the cover while the event is published or sales are closed
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select is(public.set_event_cover(current_setting('cvs.published')::uuid, current_setting('cvs.fp')), null,
  'a manager adds a cover to a published event');
select is(public.set_event_cover(current_setting('cvs.closed')::uuid, current_setting('cvs.fc')), null,
  'a manager adds a cover to an event whose sales are closed');
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvs.published')::uuid), current_setting('cvs.fp'),
  'the published event stored its cover');
select is((select cover_image_path from public.events where id = current_setting('cvs.closed')::uuid), current_setting('cvs.fc'),
  'the sales_closed event stored its cover');

-- The log never holds a path, and the call touches nothing but the cover
select ok(not exists (select 1 from public.audit_log where action = 'event.cover_changed' and created_at = now() and metadata::text like '%/%'),
  'no cover audit entry contains a path');
select ok((select title = 'Draft Night' and slug = 'pgtap-cvs-draft' and status = 'draft' and org_id = '00000000-0000-0000-0000-0000000000a0'
    from public.events where id = current_setting('cvs.draft')::uuid),
  'changing the cover left the title, address, status and organization alone');

-- ---------------------------------------------------------------------------
-- The owner of the event's organization, but the request is wrong
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);

-- cover_invalid: the path must be exactly {event id}/{uuid}.jpg|png|webp
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.fb'))$$,
  '22023', 'cover_invalid', 'another event''s folder is refused, even though that object exists');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.draft') || '/x/c1000000-0000-0000-0000-000000000001.jpg')$$,
  '22023', 'cover_invalid', 'a nested path is refused');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.draft') || '/c1000000-0000-0000-0000-000000000001.gif')$$,
  '22023', 'cover_invalid', 'a .gif is refused');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.draft') || '/c1000000-0000-0000-0000-000000000001.svg')$$,
  '22023', 'cover_invalid', 'a .svg is refused');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.draft') || '/c1000000-0000-0000-0000-000000000001.JPG')$$,
  '22023', 'cover_invalid', 'an upper-case extension is refused');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.draft') || '/cover.jpg')$$,
  '22023', 'cover_invalid', 'a file name that is not a uuid is refused');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, 'c1000000-0000-0000-0000-000000000001.jpg')$$,
  '22023', 'cover_invalid', 'a bare file name with no folder is refused');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, '')$$,
  '22023', 'cover_invalid', 'an empty string is refused (null is the way to remove a cover)');

-- cover_missing: the shape is right but there is no such file in the bucket event-covers
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.draft') || '/c1000000-0000-0000-0000-0000000000aa.jpg')$$,
  '22023', 'cover_missing', 'a path with no uploaded file is refused');
select throws_ok($$select public.set_event_cover(current_setting('cvs.draft')::uuid, current_setting('cvs.f9'))$$,
  '22023', 'cover_missing', 'a file of that name in another bucket does not count');

-- event_locked: ended and cancelled events keep the cover they have. A locked event outranks a bad path.
select throws_ok($$select public.set_event_cover(current_setting('cvs.ended')::uuid, current_setting('cvs.fe'))$$,
  '55000', 'event_locked', 'the cover of an ended event cannot be set');
select throws_ok($$select public.set_event_cover(current_setting('cvs.cancelled')::uuid, current_setting('cvs.fx'))$$,
  '55000', 'event_locked', 'the cover of a cancelled event cannot be set');
select throws_ok($$select public.set_event_cover(current_setting('cvs.ended')::uuid, null)$$,
  '55000', 'event_locked', 'the cover of an ended event cannot be removed either');
select throws_ok($$select public.set_event_cover(current_setting('cvs.cancelled')::uuid, 'garbage')$$,
  '55000', 'event_locked', 'a locked event with a bad path says event_locked, not cover_invalid');

-- ---------------------------------------------------------------------------
-- After all of that
-- ---------------------------------------------------------------------------
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvs.draft')::uuid), current_setting('cvs.f3'),
  'after the refusals the draft event still has the cover it had');
select is((select count(*) from public.audit_log where action = 'event.cover_changed'
    and event_id in (current_setting('cvs.draft')::uuid, current_setting('cvs.published')::uuid, current_setting('cvs.closed')::uuid)),
  6::bigint, 'one audit entry per real change: add, replace, remove and add on the draft, one add each on published and closed');
select is((select count(*) from public.audit_log where action = 'event.cover_changed'
    and event_id in (current_setting('cvs.ended')::uuid, current_setting('cvs.cancelled')::uuid, current_setting('cvs.b')::uuid, current_setting('cvs.d')::uuid)),
  0::bigint, 'the ended, cancelled and other organizations'' events have no cover audit entry');

select * from finish();
rollback;
