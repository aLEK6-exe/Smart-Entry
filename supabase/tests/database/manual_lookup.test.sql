-- Tests for the manual lookup doors (step 3.5 Part 1): the sync door's own growth — the
-- manual_admitted outcome (SCN-09's manual admission landing as schema v0's own enum word,
-- exactly 'admitted's own entry rules, the ledger/over_limit/alert treating it as any
-- admission, idempotency holding), the fifth p_pending argument (the phone's own report
-- stamped onto devices.pending_scans, null and absent leaving it alone, the bounds refused),
-- and the order_ref handle on BOTH the pack's and the delta's tickets (3.5 decision 3 — one
-- reader, one rule). The 4-arg call still resolving is pinned by the first batch, which goes
-- through the door exactly the way a 3.4 phone does. The grants are re-made on the new
-- signature, so they are pinned here again; the gate matrices live in the 3.2/3.4 suites.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The tickets and orders are inserted DIRECTLY, as the postgres role (RLS bypassed); the
-- scans go through the DOOR, because the door is what this suite pins. The identities ARE
-- real here (auth.users + memberships + event_assignments), because the door checks
-- auth.uid() and resolves the rows' staff e-mails itself. Every slug and e-mail starts with
-- the suite's own vocabulary ('ml', '-ml@test.dev').
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org: e000 (org A, active). Users: ea01 owner · ea04 door-assigned (gate 'Puerta A').
-- Event: e201 main (org A). Type: e301 General. Orders: e401 'ML0001' (Ana, 1 separate) ·
-- e402 'ML0002' (Familia, a 4-entry group pass). Tickets: e601 Ana (1 entry) · e602 Familia
-- (4 entries). No scan rows and no devices — the door registers its own.
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ea01', 'authenticated', 'authenticated', 'owner-ml@test.dev'),
  ('00000000-0000-0000-0000-00000000ea04', 'authenticated', 'authenticated', 'door-a-ml@test.dev');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000e000', 'ML Org A', 'pgtap-ml-org-a');

insert into public.memberships (id, org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000fa01', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea01', 'owner', true),
  ('00000000-0000-0000-0000-00000000fa04', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea04', 'door_staff', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, timezone, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e000', 'ML main', 'pgtap-ml-main', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30);

insert into public.event_assignments (event_id, membership_id, gate) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000fa04', 'Puerta A');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, perk_label, sort_order) values
  ('00000000-0000-0000-0000-00000000e301', '00000000-0000-0000-0000-00000000e201', 'General', 50000, 100, null, 0);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', 'ML0001', 'Ana ML', 'ana-ml@test.dev', '0971000001', 'approved', 50000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', 'ML0002', 'Familia ML', 'familia-ml@test.dev', '0971000002', 'approved', 200000, 'PYG');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names) values
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 1, 50000, 'separate', array['Ana ML']),
  ('00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 4, 50000, 'group', array['Familia ML']);

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at, void_reason) values
  ('00000000-0000-0000-0000-00000000e601', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Ana ML', 1, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-00000000e602', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Familia ML', 4, 1, 'issued', null, null);

-- The phone's first batch: ONE manual admission of Ana's ticket, sent through the door the way
-- a 3.4 phone still calls it — four arguments, the fifth left to its default.
create temporary table batch1 on commit drop as select (
  '[' ||
  '{"id":"00000000-0000-0000-0000-000000009c01","scannedAt":1764000000000,"outcome":"manual_admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e601","gate":"Puerta A","staff":"door-a-ml@test.dev"}' ||
  ']'
)::jsonb as batch;

-- The door calls below run as the authenticated staff (the phone's own role), so the batch
-- temp table must let them read it.
grant select on batch1 to authenticated;

-- ---------------------------------------------------------------------------
-- Grants: re-made on the new signature (the drop took the old ones with it)

select is(
  (select has_function_privilege('anon', 'public.sync_scans(uuid, uuid, text, jsonb, integer)', 'execute')),
  false,
  'anon cannot execute sync_scans on its new signature (revoked again at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.sync_scans(uuid, uuid, text, jsonb, integer)', 'execute')),
  true,
  'authenticated may execute sync_scans on its new signature (the staff browser client)'
);

-- ---------------------------------------------------------------------------
-- The first batch, through the 4-arg call a 3.4 phone makes

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

create temporary table ret1 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', batch) as body from batch1;

select is(
  (select (body -> 'scans' -> 0 ->> 'stored')::boolean from ret1),
  true,
  'a 4-arg call still resolves and stores — the default argument keeps every 3.4 phone working'
);

reset role;

select is(
  (select result::text = 'manual_admitted' and reject_reason is null and entries = 1
     and ticket_id = '00000000-0000-0000-0000-00000000e601' and gate = 'Puerta A'
     from public.scan_events where id = '00000000-0000-0000-0000-000000009c01'),
  true,
  'a manual admission lands as its own result word, no reason, with its count and its ticket (3.5 decision 2)'
);

select is(
  (select staff_user_id = '00000000-0000-0000-0000-00000000ea04' from public.scan_events where id = '00000000-0000-0000-0000-000000009c01'),
  true,
  'the manual admission''s staff e-mail resolves through auth.users like any row'
);

select is(
  (select entries_used from public.tickets where id = '00000000-0000-0000-0000-00000000e601'),
  1,
  'the ledger counts a manual admission exactly as an admission'
);

select is(
  (select (user_id, gate, pending_scans) from public.devices where id = '00000000-0000-0000-0000-00000000d001'),
  ('00000000-0000-0000-0000-00000000ea04'::uuid, 'Puerta A'::text, 0),
  'the first sync registers the device with pending 0 — a phone that reports nothing writes the column''s own default'
);

-- ---------------------------------------------------------------------------
-- Idempotency: the same manual batch again stores nothing and changes nothing

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

create temporary table ret2 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', batch) as body from batch1;

select is(
  (select bool_and(not (e ->> 'stored')::boolean) from ret2, jsonb_array_elements(ret2.body -> 'scans') e),
  true,
  'a replayed manual batch answers stored false (idempotency is the door''s own arithmetic)'
);

reset role;

select is(
  (select count(*) from public.scan_events where event_id = '00000000-0000-0000-0000-00000000e201'),
  1::bigint,
  'the replay inserted nothing'
);

select is(
  (select entries_used from public.tickets where id = '00000000-0000-0000-0000-00000000e601'),
  1,
  'the ledger is unchanged by the replay'
);

-- ---------------------------------------------------------------------------
-- Over-admission by manual admissions alone: 2 + 3 over the 4-entry group pass

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

create temporary table ret3 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A',
    ('[' ||
    '{"id":"00000000-0000-0000-0000-000000009c11","scannedAt":1764000100000,"outcome":"manual_admitted","entries":2,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta A","staff":"door-a-ml@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000009c12","scannedAt":1764000110000,"outcome":"manual_admitted","entries":3,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e602","gate":"Puerta A","staff":"door-a-ml@test.dev"}' ||
    ']')::jsonb) as body;

reset role;

select is(
  (select (entries_used, over_limit) from public.tickets where id = '00000000-0000-0000-0000-00000000e602'),
  (5, true::boolean),
  'manual admissions of 2 + 3 over the 4-entry group pass: the ledger says 5 of 4 and flags it'
);

select is(
  (select (entries, entries_admitted, status::text) from public.over_admission_alerts where event_id = '00000000-0000-0000-0000-00000000e201'),
  (4, 5, 'open'::text),
  'the alert opens on manual admissions exactly as on scanned ones (FRD-09)'
);

select is(
  (select not over_limit from public.scan_events where id = '00000000-0000-0000-0000-000000009c11')
  and (select over_limit from public.scan_events where id = '00000000-0000-0000-0000-000000009c12'),
  true,
  'the running total flags only the row past the allowance — the 2 inside, the 3 over (indicative; the alert is the truth)'
);

-- ---------------------------------------------------------------------------
-- The vocabulary stays closed: a manual admission admits at least one, an unknown word is refused

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A',
     '[{"id":"00000000-0000-0000-0000-000000009c21","scannedAt":1764000200000,"outcome":"manual_admitted","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e601","gate":"Puerta A","staff":"door-a-ml@test.dev"}]'::jsonb)$q$,
  '22023',
  'entries_invalid',
  'a manual admission admits at least one (exactly ''admitted''s own rule)'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A',
     '[{"id":"00000000-0000-0000-0000-000000009c22","scannedAt":1764000200000,"outcome":"looked_up","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-00000000e601","gate":"Puerta A","staff":"door-a-ml@test.dev"}]'::jsonb)$q$,
  '22023',
  'outcome_invalid',
  'an outcome outside the vocabulary is still refused — manual lookup adds a word, not a hole'
);

-- ---------------------------------------------------------------------------
-- The pending report (3.5 decision 5): stamped when it rides, alone when it does not

select is(
  (select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', '[]'::jsonb, 3) is not null),
  true,
  'a 5-arg call with a pending report lands (the empty batch is the timer''s own call)'
);

reset role;

select is(
  (select pending_scans from public.devices where id = '00000000-0000-0000-0000-00000000d001'),
  3,
  'the phone''s report is stamped onto devices.pending_scans (RPT-10''s own column)'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select is(
  (select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', '[]'::jsonb, null) is not null),
  true,
  'an explicit null report is a valid call (the phone chose not to speak)'
);

reset role;

select is(
  (select pending_scans from public.devices where id = '00000000-0000-0000-0000-00000000d001'),
  3,
  'an explicit null leaves the column alone — the phone''s last word stands'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select is(
  (select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', '[]'::jsonb) is not null),
  true,
  'an absent report (the 4-arg call) is still a valid call'
);

reset role;

select is(
  (select pending_scans from public.devices where id = '00000000-0000-0000-0000-00000000d001'),
  3,
  'an absent report leaves the column alone too (every 3.4 phone relies on exactly this)'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select is(
  (select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', '[]'::jsonb, 0) is not null),
  true,
  'a zero report is honest — the queue drained'
);

reset role;

select is(
  (select pending_scans from public.devices where id = '00000000-0000-0000-0000-00000000d001'),
  0,
  'a zero report overwrites the last word (the counter never lies by staleness)'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', '[]'::jsonb, -1)$q$,
  '22023',
  'pending_invalid',
  'a negative pending report is refused'
);

select throws_ok(
  $q$select public.sync_scans('00000000-0000-0000-0000-00000000e201'::uuid, '00000000-0000-0000-0000-00000000d001'::uuid, 'Puerta A', '[]'::jsonb, 100000)$q$,
  '22023',
  'pending_invalid',
  'a pending report over 99999 is refused (the counter''s own bounds)'
);

-- ---------------------------------------------------------------------------
-- The order_ref handle: the human reference on BOTH doors' tickets (one reader, one rule)

create temporary table ml_pack on commit drop as
  select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid) as body;

select is(
  (select body -> 'tickets' -> 0 ->> 'order_ref' from ml_pack),
  'ML0001',
  'the pack''s tickets carry the human order reference (the lookup''s second handle)'
);

create temporary table ml_delta on commit drop as
  select public.get_scan_delta('00000000-0000-0000-0000-00000000e201'::uuid, null) as body;

select is(
  (select body -> 'tickets' -> 0 ->> 'order_ref' from ml_delta),
  'ML0001',
  'the delta''s tickets carry it too — one reader, one rule'
);

select * from finish();
rollback;
