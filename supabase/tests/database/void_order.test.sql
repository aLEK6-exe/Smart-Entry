-- Tests for the void door (step 2.9 Part 2): public.void_order — its grants (anon is refused
-- at the grant; the server, which Supabase's default privileges let reach every door, is
-- refused inside — it has no organizer identity, the Part 1 discovery pinned again), every
-- refusal rule in the migration header's order (authority, the approved-only gate, the
-- optional reason), the honest double press (a voided order answers order_not_voidable, never
-- a second write), what the door writes (the order's death, every ticket's death with
-- voided_at and the cleaned reason, the stock releasing itself) and what it refuses to write
-- (the review history, reject_reason, expires_at, e-mail rows, and the scan history a
-- partly-used group pass keeps).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The orders and their tickets are inserted DIRECTLY, as the postgres role (RLS bypassed),
-- with their statuses, reviews and voids set the same way: what leads a buyer's order into a
-- status is other steps' business. The identities ARE real here (auth.users + memberships +
-- platform_admins), because the door is the organizer's move and checks auth.uid() itself.
-- Every event address, order reference and holder starts with 'pgtap-vo-' / 'VO', the
-- suite's own.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261128120000_void_order.sql (the spec of this part; Part 4's error
-- map is what the drift pinner will pin against it).
--
-- Not covered here (and why): order_not_found after the lock (orders are never deleted from
-- the app, so the row cannot vanish between the two reads — the message exists so the
-- function is honest on its own), the mid-call authority race (the re-check under the lock
-- exists for it; one transaction cannot race itself), the scanner's reading of a voided
-- ticket (3.3/3.4's business — the revocation list is tickets.status, and this suite pins
-- the write it reads), and the buyer's ticket page copy (Part 4/7's business; the page
-- already renders a voided badge).
begin;
create extension if not exists pgtap with schema extensions;
select plan(61);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs: e000 (org A, active) · e010 (org B, foreign).
-- Users: ea01 owner-a · ea02 manager-a · ea03 reviewer-a · ea04 door-a · ea05 rrpp-a · ea07
--   removed owner (active=false) · eb01 owner-b · ed01 platform admin · ee01 stranger.
-- Events: e201 main (org A, published, hold 30) · e202 other (org B, published) · e203
--   cancelled (org A, cancelled — the 2.5 note's event).
-- Ticket types: e1a1 on e201 (General, 1000, quantity 20) · e1b1 on e202 (org B's) · e1c1 on
--   e203 (General, 1000, quantity 5).
-- Orders on e201 (a line on e1a1; created/updated an hour ago): e501 approved, reviewed by
--   ea01 at -1h, a separate line of 2 with two tickets · e502 approved, a group line of 3
--   with one pass, entries_used 2 (the partly-used case) · e503 pending_payment +30m · e504
--   proof_submitted +30m · e505 rejected +30m, reason 'Motivo anterior.', reviewed at -1h ·
--   e506 expired -5m · e507 VOIDED, reviewed at -2h, two tickets already voided at -2h with
--   reason 'Anterior.' (the double-press fixture) · e508 approved (the reason-rule order) ·
--   e509 approved (the 500-emoji order). e510 approved on e203 (cancelled event, line on
--   e1c1, one ticket). e519 approved on e202 (org B's, line on e1b1, one ticket).
-- Committed on e1a1: 10 (e501's 2 + e502's 3 + e503/e504/e505/e508/e509's 1 each; e507 is
--   voided and outside the set); on e1c1: 1.
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ea01', 'authenticated', 'authenticated', 'owner-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000ea02', 'authenticated', 'authenticated', 'manager-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000ea03', 'authenticated', 'authenticated', 'reviewer-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000ea04', 'authenticated', 'authenticated', 'door-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000ea05', 'authenticated', 'authenticated', 'rrpp-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000ea07', 'authenticated', 'authenticated', 'removed-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000eb01', 'authenticated', 'authenticated', 'owner-b-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000ed01', 'authenticated', 'authenticated', 'admin-vo@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger-vo@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000ed01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000e000', 'VO Org A', 'pgtap-vo-org-a'),
  ('00000000-0000-0000-0000-00000000e010', 'VO Org B', 'pgtap-vo-org-b');

insert into public.memberships (org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea01', 'owner', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea02', 'manager', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea03', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea04', 'door_staff', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea05', 'rrpp', true),
  ('00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000ea07', 'owner', false),
  ('00000000-0000-0000-0000-00000000e010', '00000000-0000-0000-0000-00000000eb01', 'owner', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e000', 'VO main', 'pgtap-vo-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e010', 'VO other', 'pgtap-vo-other', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000e203', '00000000-0000-0000-0000-00000000e000', 'VO cancelled', 'pgtap-vo-cancelled', now() + interval '2 days', now() + interval '3 days', 'cancelled', 'USD', 30);

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-00000000e1a1', '00000000-0000-0000-0000-00000000e201', 'General', 1000, 20),
  ('00000000-0000-0000-0000-00000000e1b1', '00000000-0000-0000-0000-00000000e202', 'Ajena', 1000, 10),
  ('00000000-0000-0000-0000-00000000e1c1', '00000000-0000-0000-0000-00000000e203', 'General', 1000, 5);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, expires_at, reject_reason, reviewed_by, reviewed_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e201', 'VOREF001', 'Ana Ríos', 'ana@vo.dev', '0981 111 001', 'approved', 2000, 'USD', null, null, '00000000-0000-0000-0000-00000000ea01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e201', 'VOREF002', 'Bo Bao', 'bo@vo.dev', '0981 111 002', 'approved', 3000, 'USD', null, null, '00000000-0000-0000-0000-00000000ea01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e201', 'VOREF003', 'Cai Coe', 'cai@vo.dev', '0981 111 003', 'pending_payment', 1000, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000e201', 'VOREF004', 'Dan Dua', 'dan@vo.dev', '0981 111 004', 'proof_submitted', 1000, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e505', '00000000-0000-0000-0000-00000000e201', 'VOREF005', 'Eva Ecu', 'eva@vo.dev', '0981 111 005', 'rejected', 1000, 'USD', now() + interval '30 minutes', 'Motivo anterior.', '00000000-0000-0000-0000-00000000ea01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e506', '00000000-0000-0000-0000-00000000e201', 'VOREF006', 'Fen Fao', 'fen@vo.dev', '0981 111 006', 'expired', 1000, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e507', '00000000-0000-0000-0000-00000000e201', 'VOREF007', 'Gia Gua', 'gia@vo.dev', '0981 111 007', 'voided', 2000, 'USD', null, null, '00000000-0000-0000-0000-00000000ea01', now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-00000000e508', '00000000-0000-0000-0000-00000000e201', 'VOREF008', 'Hug Hoc', 'hug@vo.dev', '0981 111 008', 'approved', 1000, 'USD', null, null, '00000000-0000-0000-0000-00000000ea01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e509', '00000000-0000-0000-0000-00000000e201', 'VOREF009', 'Ivo Iri', 'ivo@vo.dev', '0981 111 009', 'approved', 1000, 'USD', null, null, '00000000-0000-0000-0000-00000000ea01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e510', '00000000-0000-0000-0000-00000000e203', 'VOREF010', 'Jac Jua', 'jac@vo.dev', '0981 111 010', 'approved', 1000, 'USD', null, null, '00000000-0000-0000-0000-00000000ea01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000e519', '00000000-0000-0000-0000-00000000e202', 'VOREF019', 'Kai Ka', 'kai@vo.dev', '0981 111 019', 'approved', 1000, 'USD', null, null, '00000000-0000-0000-0000-00000000eb01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names) values
  ('00000000-0000-0000-0000-00000000e6a1', '00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 2, 1000, 'separate', ARRAY['Ana Ríos','Luz Ríos']),
  ('00000000-0000-0000-0000-00000000e6a2', '00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 3, 1000, 'group', ARRAY['Pandilla Bo']),
  ('00000000-0000-0000-0000-00000000e6a3', '00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 1, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6a4', '00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 1, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6a5', '00000000-0000-0000-0000-00000000e505', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 1, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6a6', '00000000-0000-0000-0000-00000000e506', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 1, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6a7', '00000000-0000-0000-0000-00000000e507', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 2, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6a8', '00000000-0000-0000-0000-00000000e508', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 1, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6a9', '00000000-0000-0000-0000-00000000e509', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 1, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6c1', '00000000-0000-0000-0000-00000000e510', '00000000-0000-0000-0000-00000000e203', '00000000-0000-0000-0000-00000000e1c1', 1, 1000, 'separate', '{}'),
  ('00000000-0000-0000-0000-00000000e6b1', '00000000-0000-0000-0000-00000000e519', '00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e1b1', 1, 1000, 'separate', '{}');

insert into public.tickets (order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, entries_used, kid) values
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e6a1', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 'Ana Ríos', 1, 0, 7),
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e6a1', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 'Luz Ríos', 1, 0, 7),
  ('00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000e6a2', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 'Pandilla Bo', 3, 2, 7),
  ('00000000-0000-0000-0000-00000000e508', '00000000-0000-0000-0000-00000000e6a8', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 'Hug Hoc', 1, 0, 7),
  ('00000000-0000-0000-0000-00000000e509', '00000000-0000-0000-0000-00000000e6a9', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 'Ivo Iri', 1, 0, 7),
  ('00000000-0000-0000-0000-00000000e510', '00000000-0000-0000-0000-00000000e6c1', '00000000-0000-0000-0000-00000000e203', '00000000-0000-0000-0000-00000000e1c1', 'Jac Jua', 1, 0, 7),
  ('00000000-0000-0000-0000-00000000e519', '00000000-0000-0000-0000-00000000e6b1', '00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e1b1', 'Kai Ka', 1, 0, 7);

-- e507's tickets: born issued, voided an hour before the suite by fixture surgery (the
-- double-press fixture), with their own reason and their own instant.
insert into public.tickets (order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at, void_reason) values
  ('00000000-0000-0000-0000-00000000e507', '00000000-0000-0000-0000-00000000e6a7', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 'Gia Gua', 1, 7, 'voided', now() - interval '2 hours', 'Anterior.'),
  ('00000000-0000-0000-0000-00000000e507', '00000000-0000-0000-0000-00000000e6a7', '00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e1a1', 'Hec Hea', 1, 7, 'voided', now() - interval '2 hours', 'Anterior.');

-- The baselines: every fixture row was inserted directly, so nothing has written anything yet.
select set_config('vo.orders_before', (select count(*)::text from public.orders), false);
select set_config('vo.audit_before', (select count(*)::text from public.audit_log), false);
select set_config('vo.email_before', (select count(*)::text from public.email_log), false);
select set_config('vo.tickets_before', (select count(*)::text from public.tickets), false);

-- ---------------------------------------------------------------------------
-- Grants: the organizer's browser client may call the door, nobody else
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'permission denied for function void_order',
  'anon (a browser with the publishable key) cannot call void_order');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '28000',
  'not authenticated',
  'a request without a signed-in user cannot call void_order');

set local role service_role;
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '28000',
  'not authenticated',
  'the server reaches every door through Supabase''s default privileges — and never passes this one: no signed-in organizer (the Part 1 discovery, pinned again)');

-- ---------------------------------------------------------------------------
-- Authority: exactly the owner and the manager of the order's event. The reviewer who may
-- APPROVE may not un-approve; the roles that can READ the queue cannot kill its orders.
-- ---------------------------------------------------------------------------
set local role authenticated;
-- a payment reviewer (the one who reviewed e501, even)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea03","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'not allowed', 'the payment_reviewer who approved an order may not un-approve it');
-- door staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea04","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'not allowed', 'door staff cannot void an order');
-- an RRPP
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea05","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'not allowed', 'an RRPP cannot void an order either');
-- a stranger
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'not allowed', 'a stranger cannot void an order');
-- a removed owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea07","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'not allowed', 'a removed owner cannot void orders anymore');
-- a platform admin (the matrix column is empty, and the server is refused inside anyway)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ed01","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'not allowed', 'a platform admin cannot void through the browser');
-- cross-organization, both directions: an order belongs to its own event's team only
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000eb01","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid)$$, '42501',
  'not allowed', 'org B''s owner cannot void org A''s order');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea01","role":"authenticated"}', true);
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e519'::uuid)$$, '42501',
  'not allowed', 'org A''s owner cannot void org B''s order');
-- unknown and missing ids answer "not allowed", so nobody can probe which orders exist
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000ebad'::uuid)$$, '42501',
  'not allowed', 'an unknown order answers "not allowed", so ids cannot be probed');
select throws_ok($$select public.void_order(null)$$, '42501',
  'not allowed', 'a missing order id answers "not allowed" as well');

-- ---------------------------------------------------------------------------
-- The approved-only gate: every other status answers order_not_voidable, a voided order
-- included (the honest double press)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e503'::uuid)$$, 'P0001',
  'order_not_voidable', 'a pending order has a live hold and no tickets: its doors are its own');
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e504'::uuid)$$, 'P0001',
  'order_not_voidable', 'a proof_submitted order belongs to the review, not to the void');
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e505'::uuid)$$, 'P0001',
  'order_not_voidable', 'a rejected order still holds its hold: 2.8''s job releases it, not this door');
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e506'::uuid)$$, 'P0001',
  'order_not_voidable', 'an expired order is dead already; reopen is its only door');
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e507'::uuid)$$, 'P0001',
  'order_not_voidable', 'a voided order answers the same word: the double press is honest');

-- ---------------------------------------------------------------------------
-- The reason, LAST of the rules and only when one was given (on e508, an approved order)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e508'::uuid, repeat('😀', 501))$$, '22023',
  'reason_invalid', 'a reason of 501 emoji is over the limit — refused whole, never cut short');
select is((select status::text from public.orders where id = '00000000-0000-0000-0000-00000000e508'),
  'approved', 'the refused reason left the order exactly as it was');
select is((select count(*) from public.tickets
            where order_id = '00000000-0000-0000-0000-00000000e508'
              and status = 'issued' and voided_at is null), 1::bigint,
  'and its ticket is still alive and un-voided');

-- ---------------------------------------------------------------------------
-- Every refusal so far wrote nothing
-- ---------------------------------------------------------------------------
set local role postgres;  -- the censuses count every row, RLS included
select is((select count(*)::text from public.audit_log), current_setting('vo.audit_before'),
  'no refused call wrote an audit entry');
select is((select count(*)::text from public.email_log), current_setting('vo.email_before'),
  'and no call so far, refused or not, wrote an e-mail row');
select is((select count(*)::text from public.tickets), current_setting('vo.tickets_before'),
  'no ticket row was added, removed or flipped by any refusal');
select is((select reject_reason from public.orders where id = '00000000-0000-0000-0000-00000000e505'),
  'Motivo anterior.', 'the rejected order keeps its reason: the void never touches it');
select is((select reviewed_at < now() - interval '115 minutes' from public.orders where id = '00000000-0000-0000-0000-00000000e507'),
  true, 'the voided order keeps its own reviewed_at: a refused press rewrites no history');
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000e1a1'::uuid)), 10::bigint,
  'the baseline committed: the fixtures'' holding and approved entries (e507''s voided 2 do not count)');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Success 1: the owner voids e501 WITH a reason — the messy, multi-line one, cleaned by the
-- database before it is stored or counted
-- ---------------------------------------------------------------------------
select is(
  (select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid, E'  Se vendió\r\nfuera de la\r\n\r\n\r\nplataforma.  ')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000e501'::uuid, 'status', 'voided', 'tickets_voided', 2),
  'the owner voids with a reason: the return says the order died and how many tickets went with it');
select is((select status::text from public.orders where id = '00000000-0000-0000-0000-00000000e501'),
  'voided', 'the order row is voided');
select is((select reviewed_by::text from public.orders where id = '00000000-0000-0000-0000-00000000e501'),
  '00000000-0000-0000-0000-00000000ea01', 'reviewed_by is still the approver: the approval''s history is the approval''s');
select is((select reviewed_at < now() - interval '55 minutes' from public.orders where id = '00000000-0000-0000-0000-00000000e501'),
  true, 'reviewed_at too: the void records itself in the audit log, never as a review');
select is((select reject_reason is null from public.orders where id = '00000000-0000-0000-0000-00000000e501'),
  true, 'reject_reason is untouched');
select is((select expires_at is null from public.orders where id = '00000000-0000-0000-0000-00000000e501'),
  true, 'expires_at is untouched: an approved order never had a hold, and the void adds none');
select is((select count(*) from public.tickets
            where order_id = '00000000-0000-0000-0000-00000000e501'
              and status = 'voided'
              and void_reason = E'Se vendió\nfuera de la\n\nplataforma.'), 2::bigint,
  'both tickets are voided, each carrying the CLEANED reason (trimmed, \r\n normalized, blanks collapsed)');
select is((select count(*) from public.tickets
            where order_id = '00000000-0000-0000-0000-00000000e501'
              and voided_at between now() - interval '5 seconds' and now() + interval '5 seconds'), 2::bigint,
  'and each carrying the void''s own instant');
select is((select metadata from public.audit_log
            where action = 'order.voided' and entity_id = '00000000-0000-0000-0000-00000000e501'::uuid),
  '{"status": {"from": "approved", "to": "voided"}, "tickets_voided": 2, "reason": "set"}'::jsonb,
  'the audit metadata: the transition every status row carries, the count, and whether a reason was written — never the reason''s text');
select is((select actor_id::text from public.audit_log
            where action = 'order.voided' and entity_id = '00000000-0000-0000-0000-00000000e501'::uuid),
  '00000000-0000-0000-0000-00000000ea01', 'the owner is the actor of the void');
select is((select actor_id = '00000000-0000-0000-0000-00000000ea01'
             and org_id = '00000000-0000-0000-0000-00000000e000'
             and event_id = '00000000-0000-0000-0000-00000000e201'
           from public.audit_log
           where action = 'order.voided' and entity_id = '00000000-0000-0000-0000-00000000e501'::uuid),
  true,
  'the audit entry names the organizer, the organization, the event and the order');
set local role postgres;  -- the committed reader is private
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000e1a1'::uuid)), 8::bigint,
  'the void released e501''s two entries by itself: voided is outside the committed set');
set local role authenticated;

-- The double press on the order the suite itself just voided — with a too-long reason, to
-- prove the state outranks the reason exactly as the header says
select throws_ok($$select public.void_order('00000000-0000-0000-0000-00000000e501'::uuid, repeat('😀', 501))$$, 'P0001',
  'order_not_voidable', 'the second press answers order_not_voidable even with an invalid reason: the state outranks it');

-- ---------------------------------------------------------------------------
-- Success 2: the MANAGER voids e502 with NO reason at all (the single-argument call), and
-- the partly-used group pass keeps its history
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea02","role":"authenticated"}', true);
select is(
  (select public.void_order('00000000-0000-0000-0000-00000000e502'::uuid)),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000e502'::uuid, 'status', 'voided', 'tickets_voided', 1),
  'the manager voids without a reason: ORD-12 asks for none, so none is demanded');
select is((select jsonb_build_object('vr', void_reason is null,
                                     'va', voided_at between now() - interval '5 seconds' and now() + interval '5 seconds',
                                     'st', status::text)
            from public.tickets where order_id = '00000000-0000-0000-0000-00000000e502'),
  '{"st": "voided", "va": true, "vr": true}'::jsonb,
  'the pass is voided at the void''s instant, with NO reason written (null, not an empty string)');
select is((select jsonb_build_object('entries', entries, 'used', entries_used, 'holder', holder_name)
            from public.tickets where order_id = '00000000-0000-0000-0000-00000000e502'),
  '{"entries": 3, "holder": "Pandilla Bo", "used": 2}'::jsonb,
  'the partly-used pass keeps its entries and its entries_used: ORD-12''s admitted-stay-admitted');
select is((select reviewed_by::text from public.orders where id = '00000000-0000-0000-0000-00000000e502'),
  '00000000-0000-0000-0000-00000000ea01', 'the approver keeps the review record even when the manager voids');
select is((select metadata from public.audit_log
            where action = 'order.voided' and entity_id = '00000000-0000-0000-0000-00000000e502'::uuid),
  '{"status": {"from": "approved", "to": "voided"}, "tickets_voided": 1, "reason": "unset"}'::jsonb,
  'no reason given: the metadata says unset');
select is((select actor_id::text from public.audit_log
            where action = 'order.voided' and entity_id = '00000000-0000-0000-0000-00000000e502'::uuid),
  '00000000-0000-0000-0000-00000000ea02', 'the manager is the actor of this void');
set local role postgres;
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000e1a1'::uuid)), 5::bigint,
  'the group pass''s three entries are released too (8 - 3)');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- The reason''s edges: whitespace-only is NO reason (never a refusal — the one branch not
-- copied from reject_order), and 500 emoji are 500 characters
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ea01","role":"authenticated"}', true);
select is(
  (select public.void_order('00000000-0000-0000-0000-00000000e508'::uuid, E'   \n\n   ')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000e508'::uuid, 'status', 'voided', 'tickets_voided', 1),
  'a reason that cleans to empty is an empty optional field: accepted, no refusal (reject_order''s empty-refuses branch deliberately not copied)');
select is((select void_reason is null from public.tickets where order_id = '00000000-0000-0000-0000-00000000e508'),
  true, 'and nothing is stored as the reason: null, not an empty string');
select is((select metadata from public.audit_log
            where action = 'order.voided' and entity_id = '00000000-0000-0000-0000-00000000e508'::uuid),
  '{"status": {"from": "approved", "to": "voided"}, "tickets_voided": 1, "reason": "unset"}'::jsonb,
  'the metadata says unset: nothing was written, so nothing is claimed');
select is(
  (select public.void_order('00000000-0000-0000-0000-00000000e509'::uuid, repeat('😀', 500))),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000e509'::uuid, 'status', 'voided', 'tickets_voided', 1),
  'a reason of exactly 500 emoji is exactly the limit');
select is((select length(void_reason)::bigint from public.tickets where order_id = '00000000-0000-0000-0000-00000000e509'),
  500::bigint, '500 emoji are 500 characters: length() counts code points (the 2.5 finding, pinned again)');
select is((select metadata from public.audit_log
            where action = 'order.voided' and entity_id = '00000000-0000-0000-0000-00000000e509'::uuid),
  '{"status": {"from": "approved", "to": "voided"}, "tickets_voided": 1, "reason": "set"}'::jsonb,
  'and the metadata says set, without ever carrying the reason''s text');
set local role postgres;
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000e1a1'::uuid)), 3::bigint,
  'the two reason-edge voids released their entries too (5 - 1 - 1)');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- The cancelled event: 2.5''s open note closes here. The door reads NO event status — an
-- approved order on a cancelled event is voided by hand, exactly what the note asked for
-- ---------------------------------------------------------------------------
select is(
  (select public.void_order('00000000-0000-0000-0000-00000000e510'::uuid, null)),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000e510'::uuid, 'status', 'voided', 'tickets_voided', 1),
  'an approved order on a cancelled event is voidable: the door reads no event status');
set local role postgres;
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000e1c1'::uuid)), 0::bigint,
  'and the cancelled event''s stock is released the same way');

-- ---------------------------------------------------------------------------
-- What the whole suite wrote, and what it never wrote
-- ---------------------------------------------------------------------------
select is((select count(*)::text from public.email_log), current_setting('vo.email_before'),
  'no void wrote an e-mail row: ORD-12 asks for none, the tickets simply stop working');
select is((select count(*)::text from public.audit_log), (current_setting('vo.audit_before')::bigint + 5)::text,
  'five voids, five audit entries: e501, e502, e508, e509 and e510 — and nothing else wrote one');
select is((select count(*)::text from public.tickets), current_setting('vo.tickets_before'),
  'no ticket row was added or removed: the revocation list is tickets.status, flipped in place');
select is((select count(*)::text from public.orders), current_setting('vo.orders_before'),
  'and no order row was added: void is a status, not a new order');
select is((select count(*) from public.tickets
            where order_id in ('00000000-0000-0000-0000-00000000e501'::uuid, '00000000-0000-0000-0000-00000000e502'::uuid,
                               '00000000-0000-0000-0000-00000000e508'::uuid, '00000000-0000-0000-0000-00000000e509'::uuid,
                               '00000000-0000-0000-0000-00000000e510'::uuid)
              and status = 'voided'), 6::bigint,
  'every ticket of every voided order is voided: 2 + 1 + 1 + 1 + 1');

select finish();
rollback;
