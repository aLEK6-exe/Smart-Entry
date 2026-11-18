-- Tests for the event cover storage side (step 1.9c Part 1.1): the public bucket `event-covers`, the object-name
-- rule and who may upload, read and delete (private.can_manage_cover_object and the three storage policies).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Event short addresses are unique across ALL organizations, so every address used here starts with
-- 'pgtap-cov-'. The events are made with create_event (as the postgres role, with the owner's claims set).
-- Files are inserted straight into storage.objects: the checks are about the policies, not about the
-- Storage API.
--
-- Not covered here: the Storage API itself (the upload and remove routes, the size and mime limits, which the
-- API enforces and the database only stores, and an upload with upsert). That is the Part 2 hand test.
-- A refused DELETE, SELECT or UPDATE is not an error in PostgreSQL, it just touches no row, so those checks
-- count the rows; a refused INSERT is an error (42501).
begin;
create extension if not exists pgtap with schema extensions;
select plan(52);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general): aa01 owner · aa02 manager · aa03 reviewer · aa04 door staff · aa05 RRPP
--                  aa07 former owner (removed, active = false)
-- Org B: bb01 owner.  Org D: ff01 owner, suspended after its event is made.
-- dd01: platform admin, member of nothing.  ee01: a stranger, member of nothing.
-- Events (ids kept in settings cov.a, cov.b, cov.d): a = org A, b = org B, d = org D (suspended).
-- One file already exists in each event's folder: settings cov.a1, cov.b1, cov.d1 hold the object names.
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
select set_config('cov.a', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Cover Night', 'pgtap-cov-a', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select set_config('cov.b', public.create_event('00000000-0000-0000-0000-0000000000b0', 'Other Night', 'pgtap-cov-b', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('cov.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'Suspended Night', 'pgtap-cov-d', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

-- This Storage version has a trigger, storage.protect_delete(), that rejects EVERY direct DELETE on
-- storage.objects (even one that would touch no row) unless this setting is 'true'. It lasts only for this
-- transaction, and a setting is not a privilege: the policies still decide which rows a role may delete.
select set_config('storage.allow_delete_query', 'true', true);

select set_config('cov.a1', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000001.jpg', true);
select set_config('cov.b1', current_setting('cov.b') || '/c0000000-0000-0000-0000-000000000002.jpg', true);
select set_config('cov.d1', current_setting('cov.d') || '/c0000000-0000-0000-0000-000000000003.jpg', true);
insert into storage.objects (bucket_id, name) values
  ('event-covers', current_setting('cov.a1')),
  ('event-covers', current_setting('cov.b1')),
  ('event-covers', current_setting('cov.d1'));

-- ---------------------------------------------------------------------------
-- The bucket and the policies (read as postgres)
-- ---------------------------------------------------------------------------
select is((select public from storage.buckets where id = 'event-covers'), true,
  'event-covers is a public bucket (the public page and the link preview load it without signing in)');
select is((select file_size_limit from storage.buckets where id = 'event-covers'), 5242880::bigint,
  'event-covers has a 5 MiB limit');
select is((select array_agg(m order by m) from storage.buckets b, unnest(b.allowed_mime_types) m where b.id = 'event-covers'),
  array['image/jpeg', 'image/png', 'image/webp'], 'event-covers accepts only jpeg, png and webp (no svg, no gif)');
select is((select array_agg(cmd order by cmd) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'event-covers: %'),
  array['DELETE', 'INSERT', 'SELECT'], 'event-covers has an insert, a delete and a select policy, and no update policy');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'event-covers: %' and roles <> array['authenticated']::name[]),
  0, 'every event-covers policy is for authenticated only');
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=%') from pg_proc where oid = 'private.can_manage_cover_object(text)'::regprocedure),
  'can_manage_cover_object is security definer with a fixed search path');

-- ---------------------------------------------------------------------------
-- anon: nothing
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'anon cannot upload a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 0, 'anon sees no cover files');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from d), 0, 'anon cannot delete a cover');

-- ---------------------------------------------------------------------------
-- Everybody who is not an owner or a manager of the event's organization is refused: upload, delete and read.
-- The owner of a suspended organization is tried on its OWN event's folder (d), a platform admin on org A's.
-- ---------------------------------------------------------------------------
set local role authenticated;
-- a payment reviewer
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a payment reviewer cannot upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from d), 0, 'a payment reviewer cannot delete a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 0, 'a payment reviewer sees no cover files');
-- door staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'door staff cannot upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from d), 0, 'door staff cannot delete a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 0, 'door staff sees no cover files');
-- an RRPP
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'an RRPP cannot upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from d), 0, 'an RRPP cannot delete a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 0, 'an RRPP sees no cover files');
-- a stranger
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a stranger cannot upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from d), 0, 'a stranger cannot delete a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 0, 'a stranger sees no cover files');
-- a removed owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a removed owner cannot upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from d), 0, 'a removed owner cannot delete a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 0, 'a removed owner sees no cover files');
-- a platform admin
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a platform admin cannot upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from d), 0, 'a platform admin cannot delete a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 0, 'a platform admin sees no cover files');
-- the owner of a suspended organization
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.d') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'the owner of a suspended organization cannot upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.d1') returning 1) select is((select count(*)::int from d), 0, 'the owner of a suspended organization cannot delete a cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.d') || '/%'), 0, 'the owner of a suspended organization sees no cover files');

-- ---------------------------------------------------------------------------
-- Owner of org A (aa01)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000011.jpg')$$, 'the owner can upload a jpg cover to the folder of the event');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000012.png')$$, 'the owner can upload a png cover');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000013.webp')$$, 'the owner can upload a webp cover');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 4, 'the owner sees the files of the event (the first one and the three just uploaded)');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.b') || '/%'), 0, 'the owner sees nothing in the folder of an event of another organization');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000011.jpg' returning 1) select is((select count(*)::int from d), 1, 'the owner can delete a cover of the event');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.b') || '/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'the owner cannot upload into the folder of an event of another organization');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.b1') returning 1) select is((select count(*)::int from d), 0, 'the owner cannot delete a file in the folder of an event of another organization');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', 'ffffffff-ffff-ffff-ffff-ffffffffffff/c0000000-0000-0000-0000-000000000031.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a folder named after an event that does not exist is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', 'not-a-uuid/c0000000-0000-0000-0000-000000000041.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a folder that is not a uuid is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/sub/c0000000-0000-0000-0000-000000000041.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a nested path is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', 'c0000000-0000-0000-0000-000000000041.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a name with no folder is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/cover.jpg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a file name that is not a uuid is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000041.gif')$$, '42501', 'new row violates row-level security policy for table "objects"', 'a gif is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000041.svg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'an svg is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000041.jpeg')$$, '42501', 'new row violates row-level security policy for table "objects"', 'the extension jpeg is refused (only jpg, png and webp)');
with u as (update storage.objects set metadata = '{}'::jsonb where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from u), 0, 'nobody can update an existing object: no row changes');
with u as (update storage.objects set name = current_setting('cov.b') || '/c0000000-0000-0000-0000-000000000049.jpg' where bucket_id = 'event-covers' and name = current_setting('cov.a1') returning 1) select is((select count(*)::int from u), 0, 'an existing object cannot be renamed into another folder: no row changes');

-- ---------------------------------------------------------------------------
-- Manager of org A (aa02)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('event-covers', current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000021.jpg')$$, 'a manager can upload a cover');
with d as (delete from storage.objects where bucket_id = 'event-covers' and name = current_setting('cov.a') || '/c0000000-0000-0000-0000-000000000021.jpg' returning 1) select is((select count(*)::int from d), 1, 'a manager can delete a cover');

-- ---------------------------------------------------------------------------
-- Afterwards (as postgres): the refused calls changed nothing, the allowed ones did exactly what they said
-- ---------------------------------------------------------------------------
reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name in (current_setting('cov.a1'), current_setting('cov.b1'), current_setting('cov.d1'))), 3, 'the three files that existed before are all still there under their own names');
select is((select count(*)::int from storage.objects where bucket_id = 'event-covers' and name like current_setting('cov.a') || '/%'), 3, 'the folder of the event holds the first file and two uploads: one delete and nothing else was removed or renamed');

select * from finish();
rollback;
