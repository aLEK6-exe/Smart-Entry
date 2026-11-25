-- Tests for the scan delta door (step 3.4 Part 1): public.get_scan_delta — its grants, the same
-- gate as the pack door (pinned here in its short form: the pack and sync suites carry the full
-- matrix), and the cursor's own rules: only tickets issued after the cursor, only voids after
-- it (a void already in the pack does not ride again), only other devices' admissions received
-- after it — each with the scan's own id so the phone's merge dedupes exactly — `used` pinned 0
-- on every ticket (the pack's own double-count line), and a null cursor answering everything
-- (a phone with no cursor reads a full delta on top of its pack).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The rows are inserted DIRECTLY, as the postgres role (RLS bypassed): what issues tickets and
-- scans is other steps' business (2.6/2.9 and the sync door). The identities ARE real here,
-- because the door checks auth.uid() itself. Every slug and e-mail starts with the suite's own
-- vocabulary ('sd', '-sd@test.dev').
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- ---------------------------------------------------------------------------
-- Fixtures: one org (A) with a foreign twin (B), one event, four tickets around a cursor at
-- now() - 30 minutes, and two scans around the same cursor.
--   t1 issued 2 h ago (in the pack) · t2 issued 10 min ago (NEW) · t3 issued 2 h ago, VOIDED
--   10 min ago (a new void) · t4 issued 2 h ago, voided 1 h ago (already in the pack).
--   r1 received 2 h ago (in the pack) · r2 received 10 min ago (NEW, 2 entries, gate Puerta A).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ea01', 'authenticated', 'authenticated', 'owner-sd@test.dev'),
  ('00000000-0000-0000-0000-00000000ea03', 'authenticated', 'authenticated', 'reviewer-sd@test.dev'),
  ('00000000-0000-0000-0000-00000000ea04', 'authenticated', 'authenticated', 'door-a-sd@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger-sd@test.dev'),
  ('00000000-0000-0000-0000-00000000eb01', 'authenticated', 'authenticated', 'owner-b-sd@test.dev');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000e000', 'SD Org A', 'pgtap-sd-org-a'),
  ('00000000-0000-0000-0000-00000000e010', 'SD Org B', 'pgtap-sd-org-b');

insert into public.memberships (id, org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000fa01', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea01', 'owner', true),
  ('00000000-0000-0000-0000-00000000fa03', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea03', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-00000000fa04', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea04', 'door_staff', true),
  ('00000000-0000-0000-0000-00000000fb01', '00000000-0000-0000-0000-00000000e010', '00000000-0000-0000-0000-00000000eb01', 'owner', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, timezone, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e000', 'SD main', 'pgtap-sd-main', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30),
  ('00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e010', 'SD foreign', 'pgtap-sd-foreign', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30);

insert into public.event_assignments (event_id, membership_id, gate) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000fa04', 'Puerta A');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, perk_label, sort_order) values
  ('00000000-0000-0000-0000-00000000e301', '00000000-0000-0000-0000-00000000e201', 'General', 50000, 100, null, 0);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', 'SD0001', 'Ana SD', 'ana-sd@test.dev', '0971000001', 'approved', 50000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', 'SD0002', 'Nueva SD', 'nueva-sd@test.dev', '0971000002', 'approved', 50000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e201', 'SD0003', 'Bo SD', 'bo-sd@test.dev', '0971000003', 'approved', 50000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e404', '00000000-0000-0000-0000-00000000e201', 'SD0004', 'Vieja SD', 'vieja-sd@test.dev', '0971000004', 'approved', 50000, 'PYG');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names) values
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 1, 50000, 'separate', array['Ana SD']),
  ('00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 1, 50000, 'separate', array['Nueva SD']),
  ('00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 1, 50000, 'separate', array['Bo SD']),
  ('00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000e404', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 1, 50000, 'separate', array['Vieja SD']);

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, issued_at, voided_at, void_reason) values
  ('00000000-0000-0000-0000-00000000e601', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Ana SD', 1, 1, 'issued', now() - interval '2 hours', null, null),
  ('00000000-0000-0000-0000-00000000e602', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Nueva SD', 1, 1, 'issued', now() - interval '10 minutes', null, null),
  ('00000000-0000-0000-0000-00000000e603', '00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Bo SD', 1, 1, 'voided', now() - interval '2 hours', now() - interval '10 minutes', 'pgtap void'),
  ('00000000-0000-0000-0000-00000000e604', '00000000-0000-0000-0000-00000000e404', '00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Vieja SD', 1, 1, 'voided', now() - interval '2 hours', now() - interval '1 hour', 'pgtap old void');

insert into public.scan_events (id, event_id, ticket_id, staff_user_id, gate, scanned_at, received_at, result, reject_reason, entries) values
  ('00000000-0000-0000-0000-00000000e701', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e601', '00000000-0000-0000-0000-00000000ea04', 'Puerta A', now() - interval '2 hours', now() - interval '2 hours', 'admitted', null, 1),
  ('00000000-0000-0000-0000-00000000e702', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e602', '00000000-0000-0000-0000-00000000ea04', 'Puerta A', now() - interval '10 minutes', now() - interval '10 minutes', 'admitted', null, 2);

-- ---------------------------------------------------------------------------
-- Grants: the staff browser client may call the door, nobody else

select is(
  (select has_function_privilege('anon', 'public.get_scan_delta(uuid, timestamptz)', 'execute')),
  false,
  'anon cannot execute get_scan_delta (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.get_scan_delta(uuid, timestamptz)', 'execute')),
  true,
  'authenticated may execute get_scan_delta (the staff browser client)'
);

-- ---------------------------------------------------------------------------
-- Refusals (the pack and sync suites carry the full matrix; this is the short form)

set local role anon;
select throws_ok(
  $q$select public.get_scan_delta('00000000-0000-0000-0000-00000000e201'::uuid, null)$q$,
  '42501',
  'permission denied for function get_scan_delta',
  'anon is refused at the grant'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $q$select public.get_scan_delta('00000000-0000-0000-0000-00000000e201'::uuid, null)$q$,
  '28000',
  'not authenticated',
  'a session with no identity is not authenticated'
);

-- From here on the caller is the ASSIGNED door staff (the phone's own world).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea03","role":"authenticated"}', true);
select throws_ok(
  $q$select public.get_scan_delta('00000000-0000-0000-0000-00000000e201'::uuid, null)$q$,
  '42501',
  'not allowed',
  'the payment_reviewer does not read the delta'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok(
  $q$select public.get_scan_delta('00000000-0000-0000-0000-00000000e201'::uuid, null)$q$,
  '42501',
  'not allowed',
  'a stranger does not read the delta'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);
select throws_ok(
  $q$select public.get_scan_delta('00000000-0000-0000-0000-00000000e202'::uuid, null)$q$,
  '42501',
  'not allowed',
  'a foreign event answers the same not allowed'
);

select throws_ok(
  $q$select public.get_scan_delta('00000000-0000-0000-0000-00000000e888'::uuid, null)$q$,
  '42501',
  'not allowed',
  'an unknown id answers the same not allowed'
);

select throws_ok(
  $q$select public.get_scan_delta(null, null)$q$,
  '42501',
  'not allowed',
  'a null id answers the same not allowed'
);

-- ---------------------------------------------------------------------------
-- SCN-14: version 2 replays the complete authoritative ledger even with a cursor.
-- Assert membership by identity instead of depending on array position.

create temporary table delta on commit drop as
  select public.get_scan_delta('00000000-0000-0000-0000-00000000e201'::uuid, now() - interval '30 minutes') as body;

select is(
  (select jsonb_array_length(body -> 'tickets') from delta),
  4,
  'complete reconciliation includes every event ticket despite the cursor'
);

select is(
  (select count(*) from delta d cross join lateral jsonb_array_elements(d.body -> 'tickets') t(value) where t.value ->> 'holder' = 'Nueva SD'),
  1::bigint,
  'the new ticket arrives exactly once in the authoritative snapshot'
);

select is(
  (select jsonb_array_length(body -> 'voided') from delta),
  2,
  'complete reconciliation includes both old and new voids'
);

select ok(
  (select (body -> 'voided') ? '00000000-0000-0000-0000-00000000e603' from delta),
  'the new void is identified by its ticket UUID'
);

select is(
  (select jsonb_array_length(body -> 'scans') from delta),
  2,
  'complete reconciliation includes both historical admissions'
);

select is(
  (select count(*) from delta d cross join lateral jsonb_array_elements(d.body -> 'scans') s(value) where s.value ->> 'id' = '00000000-0000-0000-0000-00000000e702'),
  1::bigint,
  'each admission retains its unique scan identity for deduplication'
);

select is(
  (select s.value ->> 'staff' from delta d cross join lateral jsonb_array_elements(d.body -> 'scans') s(value) where s.value ->> 'id' = '00000000-0000-0000-0000-00000000e702'),
  'door-a-sd@test.dev',
  'the staff e-mail is joined at read time (the pack''s own rule)'
);

select is(
  (select (body -> 'tickets' -> 0 ->> 'used')::integer from delta),
  0,
  'a delta ticket ships used pinned 0 (the double-count line holds on the delta too)'
);

select is(
  (select (body ->> 'next') is not null from delta),
  true,
  'next rides the delta as the phone''s next cursor'
);

-- ---------------------------------------------------------------------------
-- A null cursor answers everything (a phone with no cursor reads a full delta)

create temporary table full_delta on commit drop as
  select public.get_scan_delta('00000000-0000-0000-0000-00000000e201'::uuid, null) as body;

select is(
  (select jsonb_array_length(body -> 'tickets') from full_delta),
  4,
  'a null cursor answers every ticket'
);

select is(
  (select jsonb_array_length(body -> 'voided') from full_delta),
  2,
  'a null cursor answers every void'
);

select is(
  (select jsonb_array_length(body -> 'scans') from full_delta),
  2,
  'a null cursor answers every admission'
);

select * from finish();
rollback;
