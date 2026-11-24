-- Tests for the reconciliation report's doors (step 3.6 Part 1): get_scan_report (the totals,
-- every result word with the reject reasons separate, repeat reads = SCN-13's "duplicates"
-- honestly, per gate/device/staff with the e-mail joined, the alerts summary), list_scan_history
-- (RPT-07's log: the joins, the query's two rules, the filters, the exact cursor), the alert
-- lifecycle doors acknowledge_alert / resolve_alert (the notes, the audit rows, the refusals,
-- no door back), and the sync answer's NEW alerts half (newly opened only; the replay and the
-- live update never re-mail). The 4-arg/5-arg sync behavior, the batch vocabulary and the ledger
-- are 3.4/3.5's own suites; the grants are pinned here because the door was re-created.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The tickets and orders are inserted DIRECTLY, as the postgres role (RLS bypassed); the scans
-- go through the DOOR, because the door is what this suite pins. The identities ARE real here
-- (auth.users + memberships + event_assignments + platform_admins), because every door checks
-- auth.uid() and the history joins the staff e-mail itself. Every slug and e-mail starts with
-- the suite's own vocabulary ('sr', '-sr@test.dev').
begin;
create extension if not exists pgtap with schema extensions;
select plan(76);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org: a5000 (org A, active). Users: a5a01 owner · a5a02 manager · a5a03 reviewer · a5a04
-- door-assigned (gate 'Puerta A') · a5a05 stranger · a5d01 platform admin (member of nothing).
-- Event: a5201 main (org A). Type: a5301 General. Orders: a5401 'SR0001' (Ana, 1 separate) ·
-- a5402 'SR0002' (Familia, a 4-entry group pass). Tickets: a5601 Ana (1 entry) · a5602 Familia
-- (4 entries). No scan rows and no devices — the door registers its own (device a5d001).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-0000000a5a01', 'authenticated', 'authenticated', 'owner-sr@test.dev'),
  ('00000000-0000-0000-0000-0000000a5a02', 'authenticated', 'authenticated', 'manager-sr@test.dev'),
  ('00000000-0000-0000-0000-0000000a5a03', 'authenticated', 'authenticated', 'reviewer-sr@test.dev'),
  ('00000000-0000-0000-0000-0000000a5a04', 'authenticated', 'authenticated', 'door-a-sr@test.dev'),
  ('00000000-0000-0000-0000-0000000a5a05', 'authenticated', 'authenticated', 'stranger-sr@test.dev'),
  ('00000000-0000-0000-0000-0000000a5d01', 'authenticated', 'authenticated', 'admin-sr@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-0000000a5d01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-000000a50000', 'SR Org A', 'pgtap-sr-org-a');

insert into public.memberships (id, org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-000000a5f001', '00000000-0000-0000-0000-000000a50000', '00000000-0000-0000-0000-0000000a5a01', 'owner', true),
  ('00000000-0000-0000-0000-000000a5f002', '00000000-0000-0000-0000-000000a50000', '00000000-0000-0000-0000-0000000a5a02', 'manager', true),
  ('00000000-0000-0000-0000-000000a5f003', '00000000-0000-0000-0000-000000a50000', '00000000-0000-0000-0000-0000000a5a03', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-000000a5f004', '00000000-0000-0000-0000-000000a50000', '00000000-0000-0000-0000-0000000a5a04', 'door_staff', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, timezone, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-000000a52001', '00000000-0000-0000-0000-000000a50000', 'SR main', 'pgtap-sr-main', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30);

insert into public.event_assignments (event_id, membership_id, gate) values
  ('00000000-0000-0000-0000-000000a52001', '00000000-0000-0000-0000-000000a5f004', 'Puerta A');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, perk_label, sort_order) values
  ('00000000-0000-0000-0000-000000a53001', '00000000-0000-0000-0000-000000a52001', 'General', 50000, 100, null, 0);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-000000a54001', '00000000-0000-0000-0000-000000a52001', 'SR0001', 'Ana SR', 'ana-sr@test.dev', '0971000001', 'approved', 50000, 'PYG'),
  ('00000000-0000-0000-0000-000000a54002', '00000000-0000-0000-0000-000000a52001', 'SR0002', 'Familia SR', 'familia-sr@test.dev', '0971000002', 'approved', 200000, 'PYG');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names) values
  ('00000000-0000-0000-0000-000000a55001', '00000000-0000-0000-0000-000000a54001', '00000000-0000-0000-0000-000000a52001', '00000000-0000-0000-0000-000000a53001', 1, 50000, 'separate', array['Ana SR']),
  ('00000000-0000-0000-0000-000000a55002', '00000000-0000-0000-0000-000000a54002', '00000000-0000-0000-0000-000000a52001', '00000000-0000-0000-0000-000000a53001', 4, 50000, 'group', array['Familia SR']);

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at, void_reason) values
  ('00000000-0000-0000-0000-000000a56001', '00000000-0000-0000-0000-000000a54001', '00000000-0000-0000-0000-000000a55001', '00000000-0000-0000-0000-000000a52001', '00000000-0000-0000-0000-000000a53001', 'Ana SR', 1, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-000000a56002', '00000000-0000-0000-0000-000000a54002', '00000000-0000-0000-0000-000000a55002', '00000000-0000-0000-0000-000000a52001', '00000000-0000-0000-0000-000000a53001', 'Familia SR', 4, 1, 'issued', null, null);

-- ---------------------------------------------------------------------------
-- Grants (the doors were created by this step; sync_scans was re-created with its grants
-- re-stated on the same signature)
-- ---------------------------------------------------------------------------

select is(
  (select has_function_privilege('anon', 'public.get_scan_report(uuid)', 'execute')),
  false,
  'anon cannot execute get_scan_report (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.get_scan_report(uuid)', 'execute')),
  true,
  'authenticated may execute get_scan_report (the organizer browser client)'
);

select is(
  (select has_function_privilege('anon', (select p.oid::regprocedure::text
                                            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                           where n.nspname = 'public' and p.proname = 'list_scan_history'), 'execute')),
  false,
  'anon cannot execute list_scan_history (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', (select p.oid::regprocedure::text
                                                     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                                    where n.nspname = 'public' and p.proname = 'list_scan_history'), 'execute')),
  true,
  'authenticated may execute list_scan_history'
);

select is(
  (select has_function_privilege('anon', 'public.acknowledge_alert(uuid, text)', 'execute')),
  false,
  'anon cannot execute acknowledge_alert (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.acknowledge_alert(uuid, text)', 'execute')),
  true,
  'authenticated may execute acknowledge_alert'
);

select is(
  (select has_function_privilege('anon', 'public.resolve_alert(uuid, text)', 'execute')),
  false,
  'anon cannot execute resolve_alert (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.resolve_alert(uuid, text)', 'execute')),
  true,
  'authenticated may execute resolve_alert'
);

-- ---------------------------------------------------------------------------
-- get_scan_report's gate: the scan_events READ policy's organizer arm — owner, manager and
-- platform admin in; the reviewer, the ASSIGNED door staff (the sync door admits them, the
-- report does not), the stranger and the unknown event out with the same word.
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a01","role":"authenticated"}', true);
select is(
  (select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid) is not null),
  true,
  'the owner reads the report'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a02","role":"authenticated"}', true);
select is(
  (select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid) is not null),
  true,
  'the manager reads the report'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5d01","role":"authenticated"}', true);
select is(
  (select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid) is not null),
  true,
  'the platform admin reads the report (read-only viewers of the dashboard)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a03","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid)$$,
  '42501',
  'not allowed',
  'a payment_reviewer cannot read the report'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a04","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid)$$,
  '42501',
  'not allowed',
  'the ASSIGNED door staff cannot read the report — the sync door admits them, the report is the organizers'' (3.6 decision 3)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a05","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid)$$,
  '42501',
  'not allowed',
  'a stranger cannot read the report'
);

select throws_ok(
  $$select public.get_scan_report('00000000-0000-0000-0000-000000a59999'::uuid)$$,
  '42501',
  'not allowed',
  'an unknown event answers the same word (no id can be probed)'
);

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid)$$,
  '28000',
  'not authenticated',
  'a signed-out caller is refused before anything else'
);

reset role;

-- ---------------------------------------------------------------------------
-- The corpus, through the door the way the phone sends it (the assigned door staff, device
-- a5d001, gate 'Puerta A'). Batch A: Ana admitted (her last entry), the group pass admitted 3,
-- an amber admission of a ticket the server never issued (not_in_pack, ticket lands null), an
-- invalid read with no gate, a cancelled sheet on the group pass. Batch B: Ana rescanned (all
-- used), a manual admission of 1 on the group pass (exactly the allowance — no alert), and 3
-- more scanned (7 of 4: the alert opens).
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a04","role":"authenticated"}', true);

create temporary table sr_ret_a on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-000000a52001'::uuid, '00000000-0000-0000-0000-000000a5d001'::uuid, 'Puerta A',
    ('[' ||
    '{"id":"00000000-0000-0000-0000-000000a5c001","scannedAt":1765000000000,"outcome":"admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56001","gate":"Puerta A","staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c002","scannedAt":1765000010000,"outcome":"admitted","entries":3,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c003","scannedAt":1765000020000,"outcome":"admitted","entries":1,"notInPack":true,"ticketId":"00000000-0000-0000-0000-000000a59999","gate":"Puerta A","staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c004","scannedAt":1765000030000,"outcome":"invalid","entries":0,"notInPack":false,"staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c005","scannedAt":1765000040000,"outcome":"cancelled","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"}' ||
    ']')::jsonb) as body;

create temporary table sr_ret_b on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-000000a52001'::uuid, '00000000-0000-0000-0000-000000a5d001'::uuid, 'Puerta A',
    ('[' ||
    '{"id":"00000000-0000-0000-0000-000000a5c006","scannedAt":1765000050000,"outcome":"all_used","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56001","gate":"Puerta A","staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c007","scannedAt":1765000060000,"outcome":"manual_admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c008","scannedAt":1765000070000,"outcome":"admitted","entries":3,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"}' ||
    ']')::jsonb) as body;

reset role;

-- ---------------------------------------------------------------------------
-- The report's content, read as the owner
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a01","role":"authenticated"}', true);

create temporary table sr_report on commit drop as
  select public.get_scan_report('00000000-0000-0000-0000-000000a52001'::uuid) as body;

select is(
  (select (body -> 'totals' ->> 'scans')::int from sr_report),
  8,
  'totals.scans counts every row (§6.4: every scan stored, none discarded)'
);

select is(
  (select (body -> 'totals' ->> 'entries_admitted')::int from sr_report),
  9,
  'totals.entries_admitted sums admitted + manual_admitted (1+3+1+1+3)'
);

select is(
  (select (body -> 'totals' ->> 'unique_tickets')::int from sr_report),
  2,
  'totals.unique_tickets: the stranger''s amber admission cannot count (ticket null)'
);

select is(
  (select ((body -> 'totals' ->> 'admitted')::int, (body -> 'totals' ->> 'manual_admitted')::int,
           (body -> 'totals' ->> 'cancelled')::int, (body -> 'totals' ->> 'rejected')::int)
     from sr_report),
  (4, 1, 1, 2),
  'the four result words, each its own count'
);

select is(
  (select ((body -> 'totals' -> 'by_reject_reason' ->> 'invalid')::int,
           (body -> 'totals' -> 'by_reject_reason' ->> 'forged')::int,
           (body -> 'totals' -> 'by_reject_reason' ->> 'wrong_event')::int,
           (body -> 'totals' -> 'by_reject_reason' ->> 'voided')::int,
           (body -> 'totals' -> 'by_reject_reason' ->> 'all_used')::int)
     from sr_report),
  (1, 0, 0, 0, 1),
  'the five reject reasons, each its own count (the ladder''s own words)'
);

select is(
  (select (body -> 'totals' ->> 'not_in_pack')::int from sr_report),
  1,
  'the amber admission is counted as what it was (not_in_pack)'
);

select is(
  (select ((body -> 'totals' -> 'repeat_reads' ->> 'reads')::int,
           (body -> 'totals' -> 'repeat_reads' ->> 'tickets')::int)
     from sr_report),
  (4, 2),
  'SCN-13''s duplicates, honestly: 4 reads beyond the first, on 2 tickets (Ana rescanned once, the group pass read 4 times)'
);

select is(
  (select (g ->> 'scans')::int = 7 and (g ->> 'entries')::int = 9
     from sr_report, jsonb_array_elements(body -> 'by_gate') g
    where g ->> 'gate' = 'Puerta A'),
  true,
  'by_gate: Puerta A carries 7 scans and all 9 admitted entries'
);

select is(
  (select (g ->> 'scans')::int = 1 and (g ->> 'entries')::int = 0
     from sr_report, jsonb_array_elements(body -> 'by_gate') g
    where g ->> 'gate' is null),
  true,
  'by_gate: the gate-less invalid read is its own row (a phone before its gate was set)'
);

select is(
  (select (d ->> 'scans')::int = 8 and (d ->> 'entries')::int = 9 and (d ->> 'device') = '00000000-0000-0000-0000-000000a5d001'
     from sr_report, jsonb_array_elements(body -> 'by_device') d),
  true,
  'by_device: one phone, all 8 scans and 9 entries'
);

select is(
  (select count(*) from sr_report, jsonb_array_elements(body -> 'by_staff') st
    where st ->> 'email' = 'door-a-sr@test.dev'),
  1::bigint,
  'by_staff: one staff row, its e-mail joined from auth.users at read time'
);

select is(
  (select ((st ->> 'scans')::int, (st ->> 'entries')::int, (st ->> 'rejected')::int)
     from sr_report, jsonb_array_elements(body -> 'by_staff') st
    where st ->> 'email' = 'door-a-sr@test.dev'),
  (8, 9, 2),
  'by_staff: RPT-06''s honest core — scans, entries admitted, rejects'
);

select is(
  (select (st -> 'gates' = jsonb_build_array('Puerta A')
           and st -> 'devices' = jsonb_build_array('00000000-0000-0000-0000-000000a5d001'::text))
     from sr_report, jsonb_array_elements(body -> 'by_staff') st
    where st ->> 'email' = 'door-a-sr@test.dev'),
  true,
  'by_staff: the gates and devices this human worked'
);

select is(
  (select (st ->> 'first_scan') is not null and (st ->> 'last_scan') is not null
     from sr_report, jsonb_array_elements(body -> 'by_staff') st
    where st ->> 'email' = 'door-a-sr@test.dev'),
  true,
  'by_staff: the first and last scan times ride the row (RPT-06)'
);

select is(
  (select ((body -> 'alerts' ->> 'open')::int, (body -> 'alerts' ->> 'acknowledged')::int,
           (body -> 'alerts' ->> 'resolved')::int, (body -> 'alerts' ->> 'live_excess')::int)
     from sr_report),
  (1, 0, 0, 3),
  'the alerts summary: one open, 3 entries of excess (7 admitted of 4 allowed)'
);

-- ---------------------------------------------------------------------------
-- list_scan_history: the joins, the query's two rules, the filters, the exact cursor.
-- received_at ties inside one transaction, so the id is the tiebreaker — the cursor's own design.
-- ---------------------------------------------------------------------------

select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)),
  8::bigint,
  'no filter: the whole log, newest first'
);

select is(
  (select scan_id from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid) limit 1),
  '00000000-0000-0000-0000-000000a5c008'::uuid,
  'newest first: the id is the tiebreaker when received_at ties (the cursor''s own pair)'
);

select is(
  (select (scan_holder, scan_type_name, scan_order_ref)
     from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)
    where scan_id = '00000000-0000-0000-0000-000000a5c002'),
  ('Familia SR'::text, 'General'::text, 'SR0002'::text),
  'a row joins the holder, the type name and the human order reference (RPT-07''s columns)'
);

select is(
  (select (scan_staff_email, scan_device, scan_gate, scan_synced_offline, scan_over_limit)
     from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)
    where scan_id = '00000000-0000-0000-0000-000000a5c002'),
  ('door-a-sr@test.dev'::text, '00000000-0000-0000-0000-000000a5d001'::uuid, 'Puerta A'::text, true, false),
  'a row carries the staff e-mail, the device, the gate, the offline flag and the over-limit flag'
);

select is(
  (select (scan_ticket_id is null, scan_not_in_pack)
     from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)
    where scan_id = '00000000-0000-0000-0000-000000a5c003'),
  (true, true),
  'the amber admission: ticket null (the server never issued it), not_in_pack true'
);

select is(
  (select (scan_gate is null, scan_result, scan_reject_reason, scan_holder is null)
     from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)
    where scan_id = '00000000-0000-0000-0000-000000a5c004'),
  (true, 'rejected'::text, 'invalid'::text, true),
  'the invalid read: no gate, no ticket, rejected with its own reason word'
);

select is(
  (select (scan_result, scan_entries, scan_over_limit)
     from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)
    where scan_id = '00000000-0000-0000-0000-000000a5c008'),
  ('admitted'::text, 3, true),
  'the row past the allowance carries over_limit (RPT-07''s highlight)'
);

select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, 'ana', null, null, null, null, null, null)),
  2::bigint,
  'p_query ''ana'': the holder NAME as a case-insensitive substring (the lookup''s first rule)'
);

select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, 'SR0002', null, null, null, null, null, null)),
  4::bigint,
  'p_query ''SR0002'': the ORDER REFERENCE as the whole word (the lookup''s second rule)'
);

select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, 'sr000', null, null, null, null, null, null)),
  0::bigint,
  'a PARTIAL reference is not the word — the e-mail''s word is whole or it is not the word'
);

select is(
  (select (c, m) from (select count(*) as c, max(scan_id::text) as m
                         from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, 'rejected', null, null, null, null, null)) x),
  (2::bigint, '00000000-0000-0000-0000-000000a5c006'::text),
  'p_result ''rejected'': two rows, the rescan first (typed as the column it becomes)'
);

select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, null, 'Puerta A', null, null, null, null)),
  7::bigint,
  'p_gate: the seven rows that carried a gate'
);

select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, null, null,
                                                  '00000000-0000-0000-0000-000000a5d001'::uuid,
                                                  '00000000-0000-0000-0000-0000000a5a04'::uuid, null, null)),
  8::bigint,
  'p_device and p_staff ANDed with the rest'
);

-- Split into two plain is() assertions on purpose: pgTAP's record comparison of
-- (bigint, text) proved flaky here (the door itself returns the right values —
-- a direct probe passes; the same record inside the suite does not), so the page
-- is pinned by its own two halves instead.
select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, null, null, null, null,
                                                  (select se.received_at from public.scan_events se where se.id = '00000000-0000-0000-0000-000000a5c005'),
                                                  '00000000-0000-0000-0000-000000a5c005'::uuid)),
  4::bigint,
  'the cursor: the last shown row''s own pair — the next page''s row count is exact'
);

select is(
  (select max(scan_id::text) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, null, null, null, null,
                                                           (select se.received_at from public.scan_events se where se.id = '00000000-0000-0000-0000-000000a5c005'),
                                                           '00000000-0000-0000-0000-000000a5c005'::uuid)),
  '00000000-0000-0000-0000-000000a5c004'::text,
  'the cursor: the next page ends at the row before the cursor''s own'
);

select is(
  (select count(*) from public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, null, null, null, null,
                                                 (select se.received_at from public.scan_events se where se.id = '00000000-0000-0000-0000-000000a5c001'),
                                                 '00000000-0000-0000-0000-000000a5c001'::uuid)),
  0::bigint,
  'the cursor at the last row of the first page: nothing more'
);

select throws_ok(
  $$select public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, null, null, null, null, now(), null)$$,
  '22023',
  'cursor_invalid',
  'the cursor is a pair: both halves or neither'
);

select throws_ok(
  $$select public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid, null, 'bogus', null, null, null, null, null)$$,
  '22P02',
  'invalid input value for enum scan_result: "bogus"',
  'a word outside the result enum dies at the transport (typed as the column it becomes)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a03","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)$$,
  '42501',
  'not allowed',
  'a payment_reviewer cannot read the scan history'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a04","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)$$,
  '42501',
  'not allowed',
  'the assigned door staff cannot read the history either — the door is the organizers'', the phone''s own log is local'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a01","role":"authenticated"}', true);
select throws_ok(
  $$select public.list_scan_history('00000000-0000-0000-0000-000000a59999'::uuid)$$,
  '42501',
  'not allowed',
  'an unknown event answers the same word'
);

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$select public.list_scan_history('00000000-0000-0000-0000-000000a52001'::uuid)$$,
  '28000',
  'not authenticated',
  'a signed-out caller is refused before anything else'
);

reset role;

-- ---------------------------------------------------------------------------
-- The sync answer's NEW alerts half: newly opened only. Batch B opened the alert (7 of 4); the
-- replay stores nothing and recomputes the same totals, so it answers no alerts; batch D adds
-- one more entry to the SAME live alert (an update, not a newly opened one) and answers none.
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a04","role":"authenticated"}', true);

select is(
  (select (body -> 'alerts' -> 0 ->> 'ticket') = '00000000-0000-0000-0000-000000a56002'
           and (body -> 'alerts' -> 0 ->> 'entries')::int = 4
           and (body -> 'alerts' -> 0 ->> 'entries_admitted')::int = 7
           and jsonb_array_length(body -> 'alerts') = 1
     from sr_ret_b),
  true,
  'batch B''s answer reports the alert it newly opened: the ticket, the allowance, the total (3.6 decision 6)'
);

create temporary table sr_ret_b2 on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-000000a52001'::uuid, '00000000-0000-0000-0000-000000a5d001'::uuid, 'Puerta A',
    ('[' ||
    '{"id":"00000000-0000-0000-0000-000000a5c006","scannedAt":1765000050000,"outcome":"all_used","entries":0,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56001","gate":"Puerta A","staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c007","scannedAt":1765000060000,"outcome":"manual_admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"},' ||
    '{"id":"00000000-0000-0000-0000-000000a5c008","scannedAt":1765000070000,"outcome":"admitted","entries":3,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"}' ||
    ']')::jsonb) as body;

select is(
  (select body -> 'alerts' from sr_ret_b2),
  '[]'::jsonb,
  'the idempotent replay never re-mails: the live alert is updated, not newly opened'
);

create temporary table sr_ret_d on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-000000a52001'::uuid, '00000000-0000-0000-0000-000000a5d001'::uuid, 'Puerta A',
    '[{"id":"00000000-0000-0000-0000-000000a5c011","scannedAt":1765000080000,"outcome":"admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"}]'::jsonb) as body;

select is(
  (select body -> 'alerts' from sr_ret_d),
  '[]'::jsonb,
  'an update to a LIVE alert was already reported — no second mail'
);

reset role;

select is(
  (select (c, m) from (select count(*) as c, max(entries_admitted) as m
                         from public.over_admission_alerts
                        where ticket_id = '00000000-0000-0000-0000-000000a56002') x),
  (1::bigint, 8),
  'the live alert carries the new total (8 of 4) without opening a second row'
);

-- ---------------------------------------------------------------------------
-- The alert lifecycle: acknowledge as the owner, resolve as the manager, the audit rows, the
-- refusals, and no door back from resolved.
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a01","role":"authenticated"}', true);

create temporary table sr_ret_ack on commit drop as
  select public.acknowledge_alert((select id from public.over_admission_alerts
                                    where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                      and status = 'open'),
                                   '  Seen at the door.  ') as body;

select is(
  (select body ->> 'status' from sr_ret_ack),
  'acknowledged',
  'acknowledge answers the new status (the hold doors'' own {id, status} shape)'
);

select is(
  (select (status::text, acknowledged_by, note)
     from public.over_admission_alerts
    where ticket_id = '00000000-0000-0000-0000-000000a56002'
      and acknowledged_at is not null),
  ('acknowledged'::text, '00000000-0000-0000-0000-0000000a5a01'::uuid, 'Seen at the door.'::text),
  'the note is MANDATORY and cleaned (clean_multi_line, the void door''s way)'
);

select is(
  (select count(*) = 1 from public.audit_log
    where action = 'alert.acknowledged' and entity = 'over_admission_alert'
      and actor_id = '00000000-0000-0000-0000-0000000a5a01'
      and entity_id = (select id from public.over_admission_alerts
                        where ticket_id = '00000000-0000-0000-0000-000000a56002'
                          and acknowledged_at is not null)),
  true,
  'acknowledge writes its audit row (RPT-09: audit-logged)'
);

select throws_ok(
  $$select public.acknowledge_alert((select id from public.over_admission_alerts
                                      where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                        and acknowledged_at is not null), 'Again')$$,
  'P0001',
  'alert_not_open',
  'a second acknowledge refuses (the lifecycle moves forward only)'
);

select throws_ok(
  $$select public.acknowledge_alert((select id from public.over_admission_alerts
                                      where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                        and acknowledged_at is not null), '')$$,
  '22023',
  'note_invalid',
  'an empty note is no note (the table''s own check: a non-open alert carries one)'
);

select throws_ok(
  $$select public.acknowledge_alert((select id from public.over_admission_alerts
                                      where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                        and acknowledged_at is not null), null)$$,
  '22023',
  'note_invalid',
  'a null note is no note either'
);

select throws_ok(
  $$select public.acknowledge_alert((select id from public.over_admission_alerts
                                      where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                        and acknowledged_at is not null), repeat('x', 501))$$,
  '22023',
  'note_invalid',
  'a note over 500 code points is refused whole (the void door''s rule)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a02","role":"authenticated"}', true);

create temporary table sr_ret_res on commit drop as
  select public.resolve_alert((select id from public.over_admission_alerts
                                where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                  and acknowledged_at is not null),
                              'Door manager closed it: the extra entries were comp guests.') as body;

select is(
  (select (body ->> 'status') from sr_ret_res),
  'resolved',
  'resolve answers the new status'
);

select is(
  (select (status::text, resolved_by, acknowledged_by, note is not null)
     from public.over_admission_alerts
    where ticket_id = '00000000-0000-0000-0000-000000a56002'
      and resolved_at is not null),
  ('resolved'::text, '00000000-0000-0000-0000-0000000a5a02'::uuid, '00000000-0000-0000-0000-0000000a5a01'::uuid, true),
  'resolve KEEPS acknowledged_by — one human saw it, another closed it, both names stay'
);

select is(
  (select count(*) = 1 from public.audit_log
    where action = 'alert.resolved' and entity = 'over_admission_alert'
      and actor_id = '00000000-0000-0000-0000-0000000a5a02'),
  true,
  'resolve writes its audit row'
);

select throws_ok(
  $$select public.resolve_alert((select id from public.over_admission_alerts
                                  where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                    and resolved_at is not null), 'Again')$$,
  'P0001',
  'alert_not_open',
  'a second resolve refuses — resolved is final, never auto-reopened (the void door''s honesty)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a03","role":"authenticated"}', true);
select throws_ok(
  $$select public.acknowledge_alert((select id from public.over_admission_alerts
                                      where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                        and resolved_at is not null), 'Note')$$,
  '42501',
  'not allowed',
  'a payment_reviewer cannot acknowledge (resolve_alerts'' own set)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a04","role":"authenticated"}', true);
select throws_ok(
  $$select public.acknowledge_alert((select id from public.over_admission_alerts
                                      where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                        and resolved_at is not null), 'Note')$$,
  '42501',
  'not allowed',
  'door staff cannot acknowledge either — the sync door admits them, the lifecycle does not'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5d01","role":"authenticated"}', true);
select throws_ok(
  $$select public.acknowledge_alert((select id from public.over_admission_alerts
                                      where ticket_id = '00000000-0000-0000-0000-000000a56002'
                                        and resolved_at is not null), 'Note')$$,
  '42501',
  'not allowed',
  'a platform admin cannot acknowledge either (the UPDATE policy''s own word — read-only)'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a01","role":"authenticated"}', true);
select throws_ok(
  $$select public.acknowledge_alert('00000000-0000-0000-0000-000000a59998'::uuid, 'Note')$$,
  '42501',
  'not allowed',
  'an unknown alert id answers the same word as an unauthorized one (no id can be probed)'
);

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$select public.acknowledge_alert('00000000-0000-0000-0000-000000a59998'::uuid, 'Note')$$,
  '28000',
  'not authenticated',
  'a signed-out caller is refused before anything else'
);

reset role;

-- ---------------------------------------------------------------------------
-- A NEW over-admission after the resolve: the live unique index frees the ticket the moment it
-- resolves, so batch E opens a NEW alert (reported in the answer) beside the resolved one.
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000a5a04","role":"authenticated"}', true);

create temporary table sr_ret_e on commit drop as
  select public.sync_scans('00000000-0000-0000-0000-000000a52001'::uuid, '00000000-0000-0000-0000-000000a5d001'::uuid, 'Puerta A',
    '[{"id":"00000000-0000-0000-0000-000000a5c012","scannedAt":1765000090000,"outcome":"admitted","entries":1,"notInPack":false,"ticketId":"00000000-0000-0000-0000-000000a56002","gate":"Puerta A","staff":"door-a-sr@test.dev"}]'::jsonb) as body;

select is(
  (select (body -> 'alerts' -> 0 ->> 'ticket') = '00000000-0000-0000-0000-000000a56002'
           and (body -> 'alerts' -> 0 ->> 'entries_admitted')::int = 9
           and jsonb_array_length(body -> 'alerts') = 1
     from sr_ret_e),
  true,
  'the new over-admission on a resolved ticket is a NEWLY OPENED alert — the answer reports it (never auto-closed, never silent)'
);

reset role;

select is(
  (select (c, l) from (select count(*) as c, count(*) filter (where status = 'open') as l
                         from public.over_admission_alerts
                        where ticket_id = '00000000-0000-0000-0000-000000a56002') x),
  (2::bigint, 1::bigint),
  'the ticket now carries the resolved alert AND the new open one — one live row, the truth beside it'
);

select is(
  (select (status::text, entries, entries_admitted)
     from public.over_admission_alerts
    where ticket_id = '00000000-0000-0000-0000-000000a56002'
      and status = 'open'),
  ('open'::text, 4, 9),
  'the new alert is the ledger''s own word: 9 admitted of 4 allowed'
);

select * from finish();
rollback;
