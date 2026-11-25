-- Tests for the sync doors (step 3.4 Part 1): public.sync_scans — its grants (anon is refused
-- at the grant; the server, which Supabase's default privileges let reach every door, is refused
-- inside — it has no staff identity, the 2.9 Part 1 discovery pinned again), the gate as the pack
-- door's own set for the three scan roles (so the reviewer, the RRPP, the UNASSIGNED door staff
-- member, the removed member and the stranger answer not allowed, and unknown, foreign and null
-- event ids answer the same word), the batch's own rules (the device row, the shape words, the
-- outcome vocabulary of schema v0, the FK's honesty about foreign and stranger tickets, the
-- staff e-mail resolution), idempotency (a replayed batch stores nothing and changes nothing),
-- the ledger (entries_used totals over ALL rows, the boundary at exactly the allowance, the
-- over-limit flags, the one-live-row alert, FRD-06/FRD-09), and the pack's double-count line
-- (used pinned 0 while the scans list carries every admission).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The tickets, orders and devices are inserted DIRECTLY, as the postgres role (RLS bypassed):
-- what issues tickets is other steps' business (2.6/2.9). The scans themselves go through the
-- DOOR, because the door is what this suite pins. The identities ARE real here (auth.users +
-- memberships + platform_admins + event_assignments), because the door checks auth.uid() and
-- resolves the rows' staff e-mails itself. Every slug and e-mail starts with the suite's own
-- vocabulary ('sc', '-sc@test.dev').
begin;
create extension if not exists pgtap with schema extensions;
select plan(61);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs: e000 (org A, active) · e010 (org B, foreign).
-- Users: ea01 owner-a · ea02 manager-a · ea03 reviewer-a · ea04 door-assigned-a · ea05
--   door-unassigned-a · ea06 rrpp-a · ea07 removed owner (active=false) · eb01 owner-b ·
--   ed01 platform admin · ee01 stranger.
-- Events: e201 main (org A) · e202 foreign (org B).
-- Assignment: ea04's membership (fa04) → e201, gate 'Puerta A'.
-- Types: e301 General (e201) · e302 VIP (e201) · e303 General (e202).
-- Orders/items/tickets: Ana SC (1 entry, issued), Familia SC (a 4-entry group pass, issued),
--   Bo SC (1 entry, VOIDED — the revocation list is tickets.status, not deletion), Foreign SC
--   (1 entry, of the FOREIGN event e202 — the wrong-event row's own ticket).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ea01', 'authenticated', 'authenticated', 'owner-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ea02', 'authenticated', 'authenticated', 'manager-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ea03', 'authenticated', 'authenticated', 'reviewer-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ea04', 'authenticated', 'authenticated', 'door-a-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ea05', 'authenticated', 'authenticated', 'door-u-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ea06', 'authenticated', 'authenticated', 'rrpp-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ea07', 'authenticated', 'authenticated', 'removed-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000eb01', 'authenticated', 'authenticated', 'owner-b-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ed01', 'authenticated', 'authenticated', 'admin-sc@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger-sc@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000ed01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000e000', 'SC Org A', 'pgtap-sc-org-a'),
  ('00000000-0000-0000-0000-00000000e010', 'SC Org B', 'pgtap-sc-org-b');

insert into public.memberships (id, org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000fa01', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea01', 'owner', true),
  ('00000000-0000-0000-0000-00000000fa02', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea02', 'manager', true),
  ('00000000-0000-0000-0000-00000000fa03', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea03', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-00000000fa04', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea04', 'door_staff', true),
  ('00000000-0000-0000-0000-00000000fa05', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea05', 'door_staff', true),
  ('00000000-0000-0000-0000-00000000fa06', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea06', 'rrpp', true),
  ('00000000-0000-0000-0000-00000000fa07', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea07', 'owner', false),
  ('00000000-0000-0000-0000-00000000fb01', '00000000-0000-0000-0000-00000000e010', '00000000-0000-0000-0000-00000000eb01', 'owner', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, timezone, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e000', 'SC main', 'pgtap-sc-main', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30),
  ('00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e010', 'SC foreign', 'pgtap-sc-foreign', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30);

insert into public.event_assignments (event_id, membership_id, gate) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000fa04', 'Puerta A');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, perk_label, sort_order) values
  ('00000000-0000-0000-0000-00000000e301', '00000000-0000-0000-0000-00000000e201', 'General', 50000, 100, null, 0),
  ('00000000-0000-0000-0000-00000000e302', '00000000-0000-0000-0000-00000000e201', 'VIP', 90000, 50, 'bebida incluida', 1),
  ('00000000-0000-0000-0000-00000000e303', '00000000-0000-0000-0000-00000000e202', 'General', 50000, 100, null, 0);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', 'SC0001', 'Ana SC', 'ana-sc@test.dev', '0971000001', 'approved', 50000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', 'SC0002', 'Familia SC', 'familia-sc@test.dev', '0971000002', 'approved', 200000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e201', 'SC0003', 'Bo SC', 'bo-sc@test.dev', '0971000003', 'approved', 90000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e404', '00000000-0000-0000-0000-00000000e202', 'SC0004', 'Foreign SC', 'foreign-sc@test.dev', '0971000004', 'approved', 50000, 'PYG');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names) values
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 1, 50000, 'separate', array['Ana SC']),
  ('00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 4, 50000, 'group', array['Familia SC']),
  ('00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e302', 1, 90000, 'separate', array['Bo SC']),
  ('00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000e404', '00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e303', 1, 50000, 'separate', array['Foreign SC']);

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at, void_reason) values
  ('00000000-0000-0000-0000-00000000e601', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Ana SC', 1, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-00000000e602', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Familia SC', 4, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-00000000e603', '00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e302', 'Bo SC', 1, 1, 'voided', now(), 'pgtap void'),
  ('00000000-0000-0000-0000-00000000e604', '00000000-0000-0000-0000-00000000e404', '00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e303', 'Foreign SC', 1, 1, 'issued', null, null);

-- The batch of the FIRST phone (device d001, the assigned staff ea04): ten rows that walk the
-- whole vocabulary — two admissions, a cancelled sheet, the three reds that carry a ticket, a
-- wrong-event row whose ticket is the FOREIGN event's own, an amber admission of a ticket the
-- server never issued, an admission signed by an unknown e-mail, and a bare cancelled read
-- written signed out.
create temporary table batch1 on commit drop as select (
  '[' ||
  '{"id":"00000000-0000-0000-0000-000000009c01","scannedAt":1764000000000,"outcome":"admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e601","gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c02","scannedAt":1764000010000,"outcome":"cancelled","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c03","scannedAt":1764000020000,"outcome":"all_used","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c04","scannedAt":1764000030000,"outcome":"voided","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e603","gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c05","scannedAt":1764000040000,"outcome":"forged","entries":0,"notInPack":false,"gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c06","scannedAt":1764000050000,"outcome":"invalid","entries":0,"notInPack":false,"gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c07","scannedAt":1764000060000,"outcome":"wrong_event","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e604","gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c08","scannedAt":1764000070000,"outcome":"admitted","entries":1,"notInPack":true,"ticketId":"00000000-0000-0000-0000-00000000e999","gate":"Puerta A","staff":"door-a-sc@test.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c09","scannedAt":1764000080000,"outcome":"admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta A","staff":"ghost-sc@nowhere.dev"},' ||
  '{"id":"00000000-0000-0000-0000-000000009c10","scannedAt":1764000090000,"outcome":"cancelled","entries":0,"notInPack":false}]'
)::jsonb as batch;

-- The door calls below run as the authenticated staff (the phone's own role), so the batch
-- temp table must let them read it.
grant select on batch1 to authenticated;

-- ---------------------------------------------------------------------------
-- Grants: the staff browser client may call the door, nobody else

select is(
  (select has_function_privilege('anon', 'public.sync_scans(uuid, uuid, text, jsonb, integer)', 'execute')),
  false,
  'anon cannot execute sync_scans (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.sync_scans(uuid, uuid, text, jsonb, integer)', 'execute')),
  true,
  'authenticated may execute sync_scans (the staff browser client)'
);

-- ---------------------------------------------------------------------------
-- Refusals, in the migration header's order (authority inside the door)

set local role anon;
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'permission denied for function sync_scans',
  'anon is refused at the grant'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '28000',
  'not authenticated',
  'a session with no identity is not authenticated'
);

set local role service_role;
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '28000',
  'not authenticated',
  'the server has no staff identity (the 2.9 Part 1 discovery, pinned again)'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea03","role":"authenticated"}', true);
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'the payment_reviewer does not sync the door'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea05","role":"authenticated"}', true);
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'an UNASSIGNED door staff member of the same org does not sync the event'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea06","role":"authenticated"}', true);
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'an RRPP does not sync the door'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea07","role":"authenticated"}', true);
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'a removed member does not sync the door'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'a stranger does not sync the door'
);

-- From here on the caller is the ASSIGNED door staff (the phone's own world).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e202'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'a foreign event answers the same not allowed'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e888'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'an unknown id answers the same not allowed'
);

select throws_ok(
  $q$select public.sync_scans(null, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[]'::jsonb)$q$,
  '42501',
  'not allowed',
  'a null id answers the same not allowed'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, null, null, '[]'::jsonb)$q$,
  '22023',
  'device_invalid',
  'a null device is refused (the phone must know its own UUID)'
);

-- ---------------------------------------------------------------------------
-- The batch's own rules

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '{}'::jsonb)$q$,
  '22023',
  'scans_invalid',
  'the batch must be an array'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null,
     (select jsonb_agg(jsonb_build_object('junk', g) order by g) from generate_series(1, 501) g))$q$,
  '22023',
  'scans_invalid',
  'the batch is bounded at five hundred rows (the app pages)'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null, '[42]'::jsonb)$q$,
  '22023',
  'scan_row_invalid',
  'a row must be an object'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null,
     '[{"id":"00000000-0000-0000-0000-000000009c01","scannedAt":1764000000000,"outcome":"admitted","entries":1}]'::jsonb)$q$,
  '22023',
  'scan_row_invalid',
  'a row without the amber flag is refused (the record has one shape)'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null,
     '[{"id":"xyz","scannedAt":1764000000000,"outcome":"admitted","entries":1,"notInPack":false}]'::jsonb)$q$,
  '22023',
  'scan_row_invalid',
  'an id that is not a uuid is refused'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null,
     '[{"id":"00000000-0000-0000-0000-000000009c01","scannedAt":"yesterday","outcome":"admitted","entries":1,"notInPack":false}]'::jsonb)$q$,
  '22023',
  'scan_row_invalid',
  'a scan time that is not a whole epoch in milliseconds is refused'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null,
     '[{"id":"00000000-0000-0000-0000-000000009c01","scannedAt":1764000000000,"outcome":"weird","entries":1,"notInPack":false}]'::jsonb)$q$,
  '22023',
  'outcome_invalid',
  'an outcome outside the phone''s own vocabulary is refused'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null,
     '[{"id":"00000000-0000-0000-0000-000000009c01","scannedAt":1764000000000,"outcome":"admitted","entries":0,"notInPack":false}]'::jsonb)$q$,
  '22023',
  'entries_invalid',
  'an admission admits at least one'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, null,
     '[{"id":"00000000-0000-0000-0000-000000009c01","scannedAt":1764000000000,"outcome":"voided","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e603"}]'::jsonb)$q$,
  '22023',
  'entries_invalid',
  'a read that admitted nobody carries zero'
);

-- ---------------------------------------------------------------------------
-- The first batch: ten rows, the whole vocabulary, one transaction

create temporary table ret1 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', batch) as body from batch1;

select is(
  (select jsonb_array_length(body -> 'scans') from ret1),
  10,
  'the door answers every row of the batch (§6.4: none is discarded)'
);

select is(
  (select count(*) from ret1, jsonb_array_elements(ret1.body -> 'scans') e where (e ->> 'stored')::boolean),
  10::bigint,
  'a first batch stores all ten rows'
);

reset role;

select is(
  (select count(*) from public.scan_events where event_id = '00000000-0000-0000-0000-00000000e201'),
  10::bigint,
  'ten rows land in scan_events'
);

select is(
  (select result::text from public.scan_events where id = '00000000-0000-0000-0000-000000009c01'),
  'admitted',
  'an admission lands with its own result word'
);

select is(
  (select entries = 1 and gate = 'Puerta A' and not not_in_pack and synced_offline from public.scan_events where id = '00000000-0000-0000-0000-000000009c01'),
  true,
  'the admission carries its count, its gate, the offline mark and no amber flag'
);

select is(
  (select staff_user_id = '00000000-0000-0000-0000-00000000ea04' from public.scan_events where id = '00000000-0000-0000-0000-000000009c01'),
  true,
  'the staff e-mail resolves through auth.users'
);

select is(
  (select extract(epoch from scanned_at) * 1000 = 1764000000000 from public.scan_events where id = '00000000-0000-0000-0000-000000009c01'),
  true,
  'the phone''s epoch-millisecond clock lands as scanned_at'
);

select is(
  (select result::text = 'cancelled' and reject_reason is null from public.scan_events where id = '00000000-0000-0000-0000-000000009c02'),
  true,
  'a cancelled sheet is its own result word with no reject reason (SCN-25)'
);

select is(
  (select result::text = 'rejected' and reject_reason::text = 'all_used' from public.scan_events where id = '00000000-0000-0000-0000-000000009c03'),
  true,
  'an all-used read is rejected with the enum''s own word'
);

select is(
  (select result::text = 'rejected' and reject_reason::text = 'voided' and ticket_id = '00000000-0000-0000-0000-00000000e603' from public.scan_events where id = '00000000-0000-0000-0000-000000009c04'),
  true,
  'a voided read still names its ticket (the revocation list is tickets.status, not deletion)'
);

select is(
  (select result::text = 'rejected' and reject_reason::text = 'forged' and ticket_id is null from public.scan_events where id = '00000000-0000-0000-0000-000000009c05'),
  true,
  'a forged read carries no ticket'
);

select is(
  (select reject_reason::text = 'wrong_event' and ticket_id is null from public.scan_events where id = '00000000-0000-0000-0000-000000009c07'),
  true,
  'a wrong-event ticket rides NULL — the (ticket, event) pair is the FK''s own honesty'
);

select is(
  (select ticket_id is null and not_in_pack and result::text = 'admitted' from public.scan_events where id = '00000000-0000-0000-0000-000000009c08'),
  true,
  'an amber admission of a ticket the server never issued lands NULL with the flag (SCN-12)'
);

select is(
  (select staff_user_id is null from public.scan_events where id = '00000000-0000-0000-0000-000000009c09'),
  true,
  'an unknown staff e-mail lands null — the door never guesses a person'
);

select is(
  (select gate is null and staff_user_id is null from public.scan_events where id = '00000000-0000-0000-0000-000000009c10'),
  true,
  'a row written signed out carries neither gate nor staff'
);

select is(
  (select (entries_used, over_limit) from public.tickets where id = '00000000-0000-0000-0000-00000000e601'),
  (1, false::boolean),
  'the ledger counts Ana''s single admission, nothing over'
);

select is(
  (select (entries_used, over_limit) from public.tickets where id = '00000000-0000-0000-0000-00000000e602'),
  (1, false::boolean),
  'the group pass counts its one admission so far, nothing over'
);

select is(
  (select count(*) = 0 from public.over_admission_alerts where event_id = '00000000-0000-0000-0000-00000000e201'),
  true,
  'no alert while everything is inside the allowance'
);

select is(
  (select (user_id, gate, pending_scans) from public.devices where id = '00000000-0000-0000-0000-00000000d001'),
  ('00000000-0000-0000-0000-00000000ea04'::uuid, 'Puerta A'::text, 0),
  'the first sync registers the device (SCN-11), the caller at the gate, pending never guessed'
);

-- ---------------------------------------------------------------------------
-- Idempotency: the same batch again stores nothing and changes nothing

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

create temporary table ret2 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', batch) as body from batch1;

select is(
  (select bool_and(not (e ->> 'stored')::boolean) from ret2, jsonb_array_elements(ret2.body -> 'scans') e),
  true,
  'a replayed batch answers stored false everywhere (the server already held them)'
);

reset role;

select is(
  (select count(*) from public.scan_events where event_id = '00000000-0000-0000-0000-00000000e201'),
  10::bigint,
  'the replay inserted nothing'
);

select is(
  (select entries_used from public.tickets where id = '00000000-0000-0000-0000-00000000e601'),
  1,
  'the ledger is unchanged by the replay'
);

-- ---------------------------------------------------------------------------
-- The empty batch: the timer's sync of an all-synced phone still stamps the device

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select is(
  (select jsonb_array_length(public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', '[]'::jsonb) -> 'scans')),
  0,
  'an empty batch is valid and answers no rows (the ~15 s auto-sync costs one call)'
);

-- ---------------------------------------------------------------------------
-- Over-admission (FRD-03/06/09, §6.5): the split group pass across two devices

-- Device 2 at Puerta B (the manager's phone) admits 3 of the 4 left: 1 + 3 = exactly the
-- allowance — the boundary is NOT over.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea02","role":"authenticated"}', true);

create temporary table ret3 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d002'::uuid, 'Puerta B',
    '[{"id":"00000000-0000-0000-0000-000000002c01","scannedAt":1764000100000,"outcome":"admitted","entries":3,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta B","staff":"manager-sc@test.dev"}]'::jsonb) as body;

select is(
  (select (body -> 'scans' -> 0 ->> 'over_limit')::boolean from ret3),
  false,
  'admitted exactly the allowance: not over (the boundary is honest)'
);

reset role;

select is(
  (select (entries_used, over_limit) from public.tickets where id = '00000000-0000-0000-0000-00000000e602'),
  (4, false::boolean),
  'the ledger says 4 of 4, nothing over'
);

select is(
  (select count(*) = 0 from public.over_admission_alerts where event_id = '00000000-0000-0000-0000-00000000e201'),
  true,
  'no alert at exactly the allowance'
);

-- Device 1 comes back online and admits 2 more: 6 > 4 → over-limit, one live alert.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

create temporary table ret4 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A',
    '[{"id":"00000000-0000-0000-0000-000000003c01","scannedAt":1764000200000,"outcome":"admitted","entries":2,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta A","staff":"door-a-sc@test.dev"}]'::jsonb) as body;

select is(
  (select (body -> 'scans' -> 0 ->> 'over_limit')::boolean from ret4),
  true,
  'the phone sees its own row went over (the amber conflict banner''s own fact)'
);

reset role;

select is(
  (select (entries_used, over_limit) from public.tickets where id = '00000000-0000-0000-0000-00000000e602'),
  (6, true::boolean),
  'the ledger says 6 of 4 and the ticket is flagged over-limit'
);

select is(
  (select over_limit from public.scan_events where id = '00000000-0000-0000-0000-000000002c01'),
  false,
  'the row inside the allowance is not flagged (the running total reached exactly 4)'
);

select is(
  (select over_limit from public.scan_events where id = '00000000-0000-0000-0000-000000003c01'),
  true,
  'the row past the allowance is flagged — indicative, by the server''s received_at'
);

select is(
  (select (entries, entries_admitted, status::text) from public.over_admission_alerts where event_id = '00000000-0000-0000-0000-00000000e201'),
  (4, 6, 'open'::text),
  'the alert is open with the allowance and the total (FRD-09)'
);

-- A replay of the over batch: nothing new, the alert not duplicated.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select is(
  (select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A',
    '[{"id":"00000000-0000-0000-0000-000000003c01","scannedAt":1764000200000,"outcome":"admitted","entries":2,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta A","staff":"door-a-sc@test.dev"}]'::jsonb) is not null),
  true,
  'the over batch replays without error (idempotency is free)'
);

reset role;

select is(
  (select count(*) from public.over_admission_alerts where event_id = '00000000-0000-0000-0000-00000000e201'),
  1::bigint,
  'the replay does not duplicate the alert (the one-live-row index)'
);

-- One more admission (7 total): the SAME live alert is updated, never duplicated.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea02","role":"authenticated"}', true);

select is(
  (select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d002'::uuid, 'Puerta B',
    '[{"id":"00000000-0000-0000-0000-000000004c01","scannedAt":1764000300000,"outcome":"admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta B","staff":"manager-sc@test.dev"}]'::jsonb) is not null),
  true,
  'the fourth sync lands its row'
);

reset role;

select is(
  (select count(*) = 1 and bool_or(entries_admitted = 7) from public.over_admission_alerts where event_id = '00000000-0000-0000-0000-00000000e201'),
  true,
  'the same live alert carries the new total (never auto-closed, never duplicated)'
);

-- ---------------------------------------------------------------------------
-- The pack's double-count line, live: used pinned 0, every admission riding the scans list

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

create temporary table sc_pack on commit drop as
  select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid) as body;

select is(
  (select (body -> 'tickets' -> 1 ->> 'used')::integer from sc_pack),
  0,
  'the group pass ships used pinned 0 — the scans list carries the truth (the double-count line)'
);

select is(
  (select jsonb_array_length(body -> 'scans') from sc_pack),
  6,
  'every admission rides the pack''s scans list, the amber one included'
);

select is(
  (select coalesce(sum((s ->> 'entries')::integer), 0)
     from sc_pack, jsonb_array_elements(sc_pack.body -> 'scans') s
    where s ->> 'ticket' = '00000000-0000-0000-0000-00000000e602'),
  7::bigint,
  'the ladder''s arithmetic — used 0 plus the pack''s scans — equals the server''s ledger of 7, no double count'
);

select * from finish();
rollback;
