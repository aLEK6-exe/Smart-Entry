-- Tests for the event pack door (step 3.2 Part 1): public.get_event_pack — its grants (anon
-- is refused at the grant; the server, which Supabase's default privileges let reach every
-- door, is refused inside — it has no staff identity, the 2.9 Part 1 discovery pinned again),
-- the gate as the events read policy's own set for the three scan roles (owner/manager pack
-- any event of the organization, door staff only an ASSIGNED one — so the unassigned door
-- staff member of the same org is refused, and the reviewer, the RRPP, the removed member and
-- the stranger with them, while unknown, foreign and null ids all answer the same word), and
-- the pack's content: the event facts, ALL signing keys (a retired key still verifies the
-- tickets it signed), the types with their perks, the tickets issued AND voided (the
-- revocation list is tickets.status), and the admissions with time, gate and the staff
-- member's e-mail joined at read time.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The rows are inserted DIRECTLY, as the postgres role (RLS bypassed): what creates tickets
-- and scans is other steps' business (2.6/2.9 and 3.4); this suite pins the READ. The
-- identities ARE real here (auth.users + memberships + platform_admins + event_assignments),
-- because the door checks auth.uid() itself. Every slug starts with the suite's own
-- vocabulary ('pgtap-ep-').
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs: e000 (org A, active) · e010 (org B, foreign).
-- Users: ea01 owner-a · ea02 manager-a · ea03 reviewer-a · ea04 door-assigned-a · ea05
--   door-unassigned-a · ea06 rrpp-a · ea07 removed owner (active=false) · eb01 owner-b ·
--   ed01 platform admin · ee01 stranger.
-- Events: e201 main (org A, published) · e202 foreign (org B, published).
-- Assignment: ea04's membership (fa04) → e201, gate 'Puerta A'.
-- Types: e301 General · e302 VIP (perk 'bebida incluida').
-- Orders/items/tickets: one plain ticket (Ana, 1 entry), one group pass (Familia, 3 entries),
--   one voided ticket (Bo, 1 entry) — every ticket kid 1.
-- Keys: kid 1 active · kid 2 retired.
-- Scans: an admission on Ana's ticket by the owner (gate 'Puerta A'), a manual admission of 2
--   on the group pass by the assigned staff (gate 'Puerta B'), and a REJECTED read (entries 0)
--   that the pack must NOT carry.
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ea01', 'authenticated', 'authenticated', 'owner-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ea02', 'authenticated', 'authenticated', 'manager-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ea03', 'authenticated', 'authenticated', 'reviewer-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ea04', 'authenticated', 'authenticated', 'door-a-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ea05', 'authenticated', 'authenticated', 'door-u-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ea06', 'authenticated', 'authenticated', 'rrpp-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ea07', 'authenticated', 'authenticated', 'removed-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000eb01', 'authenticated', 'authenticated', 'owner-b-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ed01', 'authenticated', 'authenticated', 'admin-ep@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger-ep@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000ed01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000e000', 'EP Org A', 'pgtap-ep-org-a'),
  ('00000000-0000-0000-0000-00000000e010', 'EP Org B', 'pgtap-ep-org-b');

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
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e000', 'EP main', 'pgtap-ep-main', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30),
  ('00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e010', 'EP foreign', 'pgtap-ep-foreign', now() + interval '2 days', now() + interval '3 days', 'America/Asuncion', 'published', 'PYG', 30);

insert into public.event_assignments (event_id, membership_id, gate) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000fa04', 'Puerta A');

-- The pack ships ALL keys, so the demo stack's own key row (hand-demo.sql's kid 1) would ride
-- the list too; clear the table inside this rolled-back transaction and pin a known ring.
delete from public.signing_keys;
insert into public.signing_keys (kid, public_key, status, retired_at) values
  (1, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'active', null),
  (2, 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', 'retired', now());

insert into public.ticket_types (id, event_id, name, price_minor, quantity, perk_label, sort_order) values
  ('00000000-0000-0000-0000-00000000e301', '00000000-0000-0000-0000-00000000e201', 'General', 50000, 100, null, 0),
  ('00000000-0000-0000-0000-00000000e302', '00000000-0000-0000-0000-00000000e201', 'VIP', 90000, 50, 'bebida incluida', 1);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', 'EP0001', 'Ana EP', 'ana-ep@test.dev', '0971000001', 'approved', 50000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', 'EP0002', 'Familia EP', 'familia-ep@test.dev', '0971000002', 'approved', 150000, 'PYG'),
  ('00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e201', 'EP0003', 'Bo EP', 'bo-ep@test.dev', '0971000003', 'approved', 50000, 'PYG');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names) values
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 1, 50000, 'separate', array['Ana EP']),
  ('00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 3, 50000, 'group', array['Familia EP']),
  ('00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e302', 1, 90000, 'separate', array['Bo EP']);

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at, void_reason) values
  ('00000000-0000-0000-0000-00000000e601', '00000000-0000-0000-0000-00000000e401', '00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Ana EP', 1, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-00000000e602', '00000000-0000-0000-0000-00000000e402', '00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e301', 'Familia EP', 3, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-00000000e603', '00000000-0000-0000-0000-00000000e403', '00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e302', 'Bo EP', 1, 1, 'voided', now(), 'pgtap void');

insert into public.scan_events (id, event_id, ticket_id, staff_user_id, gate, scanned_at, result, reject_reason, entries) values
  ('00000000-0000-0000-0000-00000000e701', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e601', '00000000-0000-0000-0000-00000000ea01', 'Puerta A', now() - interval '10 minutes', 'admitted', null, 1),
  ('00000000-0000-0000-0000-00000000e702', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e602', '00000000-0000-0000-0000-00000000ea04', 'Puerta B', now() - interval '5 minutes', 'manual_admitted', null, 2),
  ('00000000-0000-0000-0000-00000000e703', '00000000-0000-0000-0000-00000000e201', null, '00000000-0000-0000-0000-00000000ea04', 'Puerta B', now() - interval '4 minutes', 'rejected', 'forged', 0);

-- ---------------------------------------------------------------------------
-- Grants: the staff browser client may call the door, nobody else

select is(
  (select has_function_privilege('anon', 'public.get_event_pack(uuid)', 'execute')),
  false,
  'anon cannot execute get_event_pack (revoked at the grant)'
);

select is(
  (select has_function_privilege('authenticated', 'public.get_event_pack(uuid)', 'execute')),
  true,
  'authenticated may execute get_event_pack (the staff browser client)'
);

-- ---------------------------------------------------------------------------
-- Refusals, in the migration header's order (authority inside the door)

set local role anon;
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'permission denied for function get_event_pack',
  'anon is refused at the grant'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '28000',
  'not authenticated',
  'a session with no identity is not authenticated'
);

set local role service_role;
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '28000',
  'not authenticated',
  'the server has no staff identity (the 2.9 Part 1 discovery, pinned again)'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea03","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'the payment_reviewer who may approve money does not pack the door'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea05","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'an UNASSIGNED door staff member of the same org does not pack the event'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea06","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'an RRPP does not pack the door'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea07","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'a removed member does not pack the door'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid)$$,
  '42501',
  'not allowed',
  'a stranger does not pack the door'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea01","role":"authenticated"}', true);
select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e202'::uuid)$$,
  '42501',
  'not allowed',
  'a foreign event answers the same not allowed'
);

select throws_ok(
  $$select public.get_event_pack('00000000-0000-0000-0000-00000000e999'::uuid)$$,
  '42501',
  'not allowed',
  'an unknown id answers the same not allowed'
);

select throws_ok(
  $$select public.get_event_pack(null)$$,
  '42501',
  'not allowed',
  'a null id answers the same not allowed'
);

-- ---------------------------------------------------------------------------
-- The door opens for the three scan roles and the platform admin

select ok(
  (select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid) is not null),
  'the owner packs the event'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea02","role":"authenticated"}', true);
select ok(
  (select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid) is not null),
  'the manager packs the event'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);
select ok(
  (select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid) is not null),
  'the ASSIGNED door staff member packs the event'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ed01","role":"authenticated"}', true);
select ok(
  (select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid) is not null),
  'the platform admin packs the event'
);

-- ---------------------------------------------------------------------------
-- The pack's content (as the owner)

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea01","role":"authenticated"}', true);

create temporary table pack on commit drop as
  select public.get_event_pack('00000000-0000-0000-0000-00000000e201'::uuid) as body;

select is((select (body ->> 'version')::integer from pack), 2, 'version is the reversal-aware pack format version 2');

select ok((select (body -> 'created_at') is not null from pack), 'created_at rides the pack (server time)');

select is((select body -> 'event' ->> 'title' from pack), 'EP main', 'the event facts ride the pack');

select is((select body -> 'event' ->> 'org_name' from pack), 'EP Org A', 'the organization name rides the pack');

select is((select body -> 'event' ->> 'timezone' from pack), 'America/Asuncion', 'the event timezone rides the pack');

select is((select jsonb_array_length(body -> 'keys') from pack)::bigint, 2::bigint, 'ALL keys ride the pack, the retired one included');

select is((select body -> 'keys' -> 0 ->> 'public_key' from pack), 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'kid 1 first, with its public key');

select is((select body -> 'keys' -> 1 ->> 'status' from pack), 'retired', 'kid 2 arrives marked retired');

select is((select jsonb_array_length(body -> 'types') from pack)::bigint, 2::bigint, 'both types ride the pack');

select is((select body -> 'types' -> 0 ->> 'name' from pack), 'General', 'types come in the list order');

select is((select body -> 'types' -> 1 ->> 'perk' from pack), 'bebida incluida', 'the perk rides its type');

select is((select jsonb_array_length(body -> 'tickets') from pack)::bigint, 3::bigint, 'every ticket rides the pack, issued and voided');

select is((select (body -> 'tickets' -> 2 ->> 'voided')::boolean from pack), true, 'the voided ticket is the revocation list');

select is((select (body -> 'tickets' -> 1 ->> 'entries')::integer from pack), 3, 'the group pass carries its allowance');

select is((select (body -> 'tickets' -> 1 ->> 'used')::integer from pack), 0, 'used stays pinned 0 — the scans list carries every admission (the double-count line, 3.4 decision 3)');

select is((select body -> 'tickets' -> 0 ->> 'holder' from pack), 'Ana EP', 'the holder name rides the ticket (the door checks it against an ID)');

select is((select jsonb_array_length(body -> 'scans') from pack)::bigint, 2::bigint, 'only entries > 0 ride the scans list — the rejected read stays out');

select is((select body -> 'scans' -> 0 ->> 'staff' from pack), 'owner-ep@test.dev', 'the staff e-mail is joined at read time');

select is((select body -> 'scans' -> 1 ->> 'gate' from pack), 'Puerta B', 'the gate rides the scan');

select is((select (body -> 'scans' -> 1 ->> 'entries')::integer from pack), 2, 'a manual admission carries its count');

select * from finish();
rollback;
