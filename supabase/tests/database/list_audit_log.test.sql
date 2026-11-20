-- Tests for the audit view's door (step 2.9 Part 6): public.list_audit_log — its grants (anon
-- is refused at the grant; the server, which Supabase's default privileges let reach every
-- door, is refused inside — it has no organizer identity, the Part 1 discovery pinned again),
-- the gate as the audit read policy's own set (platform admin or ORG-level owner/manager — so
-- an org owner reads every event's trail, while a reviewer, door staff, an RRPP, a removed
-- member and a stranger all answer not allowed, and unknown, foreign and null ids answer the
-- same word so nothing can be probed), the page itself (50 rows, newest first, the id cursor,
-- no overlap between pages), and the row's shape (the actor's e-mail joined at read time, a
-- null actor reading as null, and the metadata arriving as its KEYS only — never its values).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The audit rows are inserted DIRECTLY, as the postgres role (RLS bypassed): what writes the
-- log is the doors' business (Parts 1-2 added the two rows it was missing); this suite pins the
-- READ. The identities ARE real here (auth.users + memberships + platform_admins), because the
-- door checks auth.uid() itself. Every slug and action name starts with the suite's own
-- vocabulary ('pgtap-al-'), except the action words of the three pinning rows, which are the
-- log's real vocabulary (order.voided, order.approved, member.role_changed).
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs: e000 (org A, active) · e010 (org B, foreign).
-- Users: ea01 owner-a · ea02 manager-a · ea03 reviewer-a · ea04 door-a · ea05 rrpp-a · ea07
--   removed owner (active=false) · eb01 owner-b · ed01 platform admin · ee01 stranger.
-- Events: e201 main (org A, published) · e202 second (org A, published — the org-level read's
--   own example) · e203 foreign (org B, published).
-- Audit rows on e201: 57 × member.role_changed by the manager (the filler, ids 1..57 in the
--   log's own insertion order), then the three newest: event.published by the system,
--   order.approved by the manager with {source, tickets_issued}, order.voided by the system
--   with {} — 60 rows, so the first page is full and the cursor has work to do.
-- e202: 2 × event.suspended by ea01 (org A's other event). e203: 2 × event.cancelled by eb01
--   (org B's — the exclusion case).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ea01', 'authenticated', 'authenticated', 'owner-al@test.dev'),
  ('00000000-0000-0000-0000-00000000ea02', 'authenticated', 'authenticated', 'manager-al@test.dev'),
  ('00000000-0000-0000-0000-00000000ea03', 'authenticated', 'authenticated', 'reviewer-al@test.dev'),
  ('00000000-0000-0000-0000-00000000ea04', 'authenticated', 'authenticated', 'door-al@test.dev'),
  ('00000000-0000-0000-0000-00000000ea05', 'authenticated', 'authenticated', 'rrpp-al@test.dev'),
  ('00000000-0000-0000-0000-00000000ea07', 'authenticated', 'authenticated', 'removed-al@test.dev'),
  ('00000000-0000-0000-0000-00000000eb01', 'authenticated', 'authenticated', 'owner-b-al@test.dev'),
  ('00000000-0000-0000-0000-00000000ed01', 'authenticated', 'authenticated', 'admin-al@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger-al@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000ed01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000e000', 'AL Org A', 'pgtap-al-org-a'),
  ('00000000-0000-0000-0000-00000000e010', 'AL Org B', 'pgtap-al-org-b');

insert into public.memberships (org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea01', 'owner', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea02', 'manager', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea03', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea04', 'door_staff', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea05', 'rrpp', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea07', 'owner', false),
  ('00000000-0000-0000-0000-00000000e010', '00000000-0000-0000-0000-00000000eb01', 'owner', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e000', 'AL main', 'pgtap-al-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e000', 'AL second', 'pgtap-al-second', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000e203', '00000000-0000-0000-0000-00000000e010', 'AL foreign', 'pgtap-al-foreign', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30);

-- 60 rows on e201: 57 filler, then the three the row-shape tests name (the insertion order is
-- the id order, so the three newest are the last three inserted).
insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
select '00000000-0000-0000-0000-00000000ea02'::uuid,
       '00000000-0000-0000-0000-00000000e000'::uuid,
       '00000000-0000-0000-0000-00000000e201'::uuid,
       'member.role_changed', 'membership', null,
       jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000ea01'::uuid, 'from', 'owner', 'to', 'manager')
  from generate_series(1, 57) g;

insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata) values
  (null, '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000e201', 'event.published', 'event', null, '{"status":"published"}'::jsonb),
  ('00000000-0000-0000-0000-00000000ea02', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000e201', 'order.approved', 'order', null, '{"tickets_issued":2,"source":"comp"}'::jsonb),
  (null, '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000e201', 'order.voided', 'order', null, '{}'::jsonb);

insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata) values
  ('00000000-0000-0000-0000-00000000ea01', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000e202', 'event.suspended', 'event', null, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000ea01', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000e202', 'event.suspended', 'event', null, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000eb01', '00000000-0000-0000-0000-00000000e010', '00000000-0000-0000-0000-00000000e203', 'event.cancelled', 'event', null, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000eb01', '00000000-0000-0000-0000-00000000e010', '00000000-0000-0000-0000-00000000e203', 'event.cancelled', 'event', null, '{}'::jsonb);

-- ---------------------------------------------------------------------------
-- Grants: the organizer's browser client may call the door, nobody else

select is(
  (select has_function_privilege('anon', 'public.list_audit_log(uuid,bigint)', 'execute')),
  false,
  'anon cannot execute list_audit_log (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.list_audit_log(uuid,bigint)', 'execute')),
  true,
  'authenticated may execute list_audit_log (the organizer''s browser client)'
);

-- ---------------------------------------------------------------------------
-- Refusals, in the migration header's order (authority inside the door)

set local role anon;
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'permission denied for function list_audit_log',
  'anon is refused at the grant'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '28000',
  'not authenticated',
  'a session with no identity is not authenticated'
);

set local role service_role;
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '28000',
  'not authenticated',
  'the server has no organizer identity (the Part 1 discovery, pinned again)'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea03","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'the payment_reviewer who may APPROVE does not hold the audit trail'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'door staff does not hold the audit trail'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea05","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'an RRPP does not hold the audit trail'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'a stranger does not hold the audit trail'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea07","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'a removed owner does not hold the audit trail'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000eb01","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'another organization''s owner is refused: the gate is org-level, not platform-wide'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea01","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_audit_log('00000000-0000-0000-0000-00000000f201'::uuid)$$,
  '42501',
  'not allowed',
  'an unknown event id answers the same word, so ids cannot be probed'
);

select throws_ok(
  $$select public.list_audit_log(null::uuid)$$,
  '42501',
  'not allowed',
  'a null event id answers the same word'
);

-- ---------------------------------------------------------------------------
-- The page, as the owner: 50 rows, newest first, the cursor

select is(
  (select count(*) from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null)),
  50::bigint,
  'the first page carries exactly 50 rows of the event''s 60'
);

select is(
  (select audit_id from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) limit 1),
  (select max(id) from public.audit_log where event_id = '00000000-0000-0000-0000-00000000e201'::uuid),
  'newest first: the first row is the highest id'
);

select is(
  (select audit_action from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) limit 1),
  'order.voided',
  'the newest row is the last one inserted'
);

select is(
  (select audit_actor_email from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) limit 1),
  null,
  'a system row (null actor) reads as a null e-mail'
);

select is(
  (select audit_actor_email from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) where audit_action = 'order.approved'),
  'manager-al@test.dev',
  'the actor''s e-mail is joined from auth.users at read time'
);

select is(
  (select audit_metadata_keys from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) where audit_action = 'order.approved'),
  ARRAY['source', 'tickets_issued']::text[],
  'the metadata arrives as its KEYS, sorted — never its values'
);

select is(
  (select audit_metadata_keys from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) where audit_action = 'order.voided'),
  ARRAY[]::text[],
  'empty metadata arrives as an empty key list'
);

select is(
  (select audit_metadata_keys from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) where audit_action = 'member.role_changed' limit 1),
  ARRAY['from', 'to', 'user_id']::text[],
  'the filler rows'' keys come out sorted too'
);

select is(
  (select count(*) from public.list_audit_log(
     '00000000-0000-0000-0000-00000000e201'::uuid,
     (select audit_id from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) offset 49 limit 1))),
  10::bigint,
  'the second page, before the 50th id, carries the remaining 10'
);

select ok(
  (select max(audit_id) from public.list_audit_log(
     '00000000-0000-0000-0000-00000000e201'::uuid,
     (select audit_id from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null) offset 49 limit 1)))
  < (select min(audit_id) from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null)),
  'no overlap: every id of the second page is older than every id of the first'
);

select is(
  (select count(*) from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null)
   where audit_action in ('event.suspended', 'event.cancelled')),
  0::bigint,
  'the door lists one event only: the other events'' rows never appear'
);

-- ---------------------------------------------------------------------------
-- The gate's own set: manager, platform admin, and the org owner's other event

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea02","role":"authenticated"}', true);
select is(
  (select count(*) from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null)),
  50::bigint,
  'a manager reads the trail (the policy''s set, not a per-event one)'
);

select is(
  (select count(*) from public.list_audit_log('00000000-0000-0000-0000-00000000e202'::uuid, null)),
  2::bigint,
  'the gate is ORG level: the same manager reads the organization''s other event too'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea01","role":"authenticated"}', true);
select is(
  (select count(*) from public.list_audit_log('00000000-0000-0000-0000-00000000e202'::uuid, null)),
  2::bigint,
  'the org owner reads every event''s trail (the DECISIONS'' own example)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ed01","role":"authenticated"}', true);
select is(
  (select count(*) from public.list_audit_log('00000000-0000-0000-0000-00000000e201'::uuid, null)),
  50::bigint,
  'a platform admin reads the trail (the read policy''s own third member)'
);

select * from finish();
rollback;
