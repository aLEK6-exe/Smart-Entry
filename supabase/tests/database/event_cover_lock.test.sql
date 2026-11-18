-- Tests for the column lock on events.cover_image_path (step 1.9c Part 1.3).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The migration 20261113140000_event_cover_lock.sql revokes the direct UPDATE grant on cover_image_path from
-- authenticated, so set_event_cover (security definer) is the only way to change it. These tests show that
-- the browser role has lost the grant, that a direct UPDATE by an owner and by a manager is refused,
-- that other columns keep their grant, and that set_event_cover still works after the lock.
--
-- Event short addresses are unique across ALL organizations, so every address and e-mail used here starts
-- with 'pgtap-cvl-'. The events are made with create_event (as the postgres role, with the owner's claims
-- set), the same way event_cover_set.test.sql does it. Cover files are fake rows inserted into storage.objects.
--
-- Not covered here: the refusal rules of set_event_cover themselves (event_cover_set.test.sql) and the
-- Storage API (Part 2). The refused UPDATEs are checked by SQLSTATE 42501 only, not by the message.

begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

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
select set_config('cvl.draft', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Draft Night', 'pgtap-cvl-draft', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvl.published', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Published Night', 'pgtap-cvl-published', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvl.closed', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Closed Night', 'pgtap-cvl-closed', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvl.ended', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Ended Night', 'pgtap-cvl-ended', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('cvl.cancelled', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Cancelled Night', 'pgtap-cvl-cancelled', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select set_config('cvl.b', public.create_event('00000000-0000-0000-0000-0000000000b0', 'Other Night', 'pgtap-cvl-b', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('cvl.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'Suspended Night', 'pgtap-cvl-d', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published'   where id = current_setting('cvl.published')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('cvl.closed')::uuid;
update public.events set status = 'ended'        where id = current_setting('cvl.ended')::uuid;
update public.events set status = 'cancelled'    where id = current_setting('cvl.cancelled')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

-- ---------------------------------------------------------------------------
-- Cover files: fake rows in storage.objects (as postgres, so no storage policy is involved)
-- ---------------------------------------------------------------------------
select set_config('cvl.f1', current_setting('cvl.draft')     || '/c1000000-0000-0000-0000-000000000001.jpg',  true);
select set_config('cvl.f2', current_setting('cvl.draft')     || '/c1000000-0000-0000-0000-000000000002.png',  true);
select set_config('cvl.f3', current_setting('cvl.draft')     || '/c1000000-0000-0000-0000-000000000003.webp', true);
select set_config('cvl.fp', current_setting('cvl.published') || '/c1000000-0000-0000-0000-000000000010.jpg',  true);
select set_config('cvl.fc', current_setting('cvl.closed')    || '/c1000000-0000-0000-0000-000000000011.jpg',  true);
select set_config('cvl.fe', current_setting('cvl.ended')     || '/c1000000-0000-0000-0000-000000000012.jpg',  true);
select set_config('cvl.fx', current_setting('cvl.cancelled') || '/c1000000-0000-0000-0000-000000000013.jpg',  true);
select set_config('cvl.fb', current_setting('cvl.b')         || '/c1000000-0000-0000-0000-000000000014.jpg',  true);
select set_config('cvl.fd', current_setting('cvl.d')         || '/c1000000-0000-0000-0000-000000000015.jpg',  true);
-- Same shape as a real cover, but the object lives in another bucket: it must not count.
select set_config('cvl.f9', current_setting('cvl.draft')     || '/c1000000-0000-0000-0000-0000000000f9.jpg',  true);

insert into storage.objects (bucket_id, name) values
  ('event-covers', current_setting('cvl.f1')), ('event-covers', current_setting('cvl.f2')),
  ('event-covers', current_setting('cvl.f3')), ('event-covers', current_setting('cvl.fp')),
  ('event-covers', current_setting('cvl.fc')), ('event-covers', current_setting('cvl.fe')),
  ('event-covers', current_setting('cvl.fx')), ('event-covers', current_setting('cvl.fb')),
  ('event-covers', current_setting('cvl.fd')),
  ('payment-proofs', current_setting('cvl.f9'));

-- ---------------------------------------------------------------------------
-- Column privileges (as postgres): the lock is on cover_image_path only
-- ---------------------------------------------------------------------------
select ok(not has_column_privilege('authenticated', 'public.events', 'cover_image_path', 'update'),
  'authenticated has no UPDATE privilege on events.cover_image_path');
select ok(has_column_privilege('authenticated', 'public.events', 'capacity', 'update'),
  'authenticated still has UPDATE privilege on events.capacity (no part of 1.10 locks it)');

-- ---------------------------------------------------------------------------
-- A direct UPDATE of cover_image_path is refused for the owner and for a manager (SQLSTATE only).
-- The column privilege is checked before the row-level policy, so the policy never gets a say.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$update public.events set cover_image_path = current_setting('cvl.f1') where id = current_setting('cvl.draft')::uuid$$,
  '42501', null, 'an owner cannot UPDATE cover_image_path directly');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select throws_ok($$update public.events set cover_image_path = current_setting('cvl.f1') where id = current_setting('cvl.draft')::uuid$$,
  '42501', null, 'a manager cannot UPDATE cover_image_path directly');
select throws_ok($$update public.events set cover_image_path = null where id = current_setting('cvl.draft')::uuid$$,
  '42501', null, 'a manager cannot remove a cover with a direct UPDATE either');

reset role;
select is((select cover_image_path from public.events where id = current_setting('cvl.draft')::uuid), null,
  'after the refused updates the draft event still has no cover');

-- ---------------------------------------------------------------------------
-- What was not locked still works: capacity keeps its direct grant (and the owner passes the row policy).
-- (status lost its grant in step 1.10 Part 2.1, and this file stopped using it as the witness then.)
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$update public.events set capacity = 120 where id = current_setting('cvl.ended')::uuid$$,
  'the browser can still UPDATE capacity directly');
reset role;
select is((select capacity from public.events where id = current_setting('cvl.ended')::uuid), 120,
  'the direct capacity change took effect');

-- ---------------------------------------------------------------------------
-- set_event_cover still works after the lock (security definer: it does not use the caller's column grants)
-- ---------------------------------------------------------------------------

-- Add (owner)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select is(public.set_event_cover(current_setting('cvl.draft')::uuid, current_setting('cvl.f1')), null,
  'after the lock set_event_cover still adds a cover (no previous file)');
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvl.draft')::uuid), current_setting('cvl.f1'),
  'the event points at the added file');

-- Remove (manager): the previous path comes back
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select is(public.set_event_cover(current_setting('cvl.draft')::uuid, null), current_setting('cvl.f1'),
  'after the lock set_event_cover still removes a cover and returns the previous path');
reset role;
select is((select cover_image_path from public.events where id = current_setting('cvl.draft')::uuid), null,
  'the event has no cover again');

select * from finish();
rollback;
