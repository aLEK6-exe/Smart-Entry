-- Tests for reviewing a buyer's payment (steps 2.5 and 2.6 Part 2): public.approve_order and
-- public.reject_order, their grants (authenticated only: the organizer's browser client, never
-- anon), every refusal rule in the migration headers' order, the reason's cleaning and limits (the
-- database's own, never the action's word), what they write (status, the cleared or overwritten
-- reason, reviewed_by/at, and — for the approval — the TICKETS of ORD-22, issued in the same
-- transaction), what they refuse to write (expires_at, e-mails), and the audit entries.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The orders are inserted DIRECTLY, as the postgres role (RLS bypassed), with their statuses, holds
-- and stale reasons set the same way: what leads a buyer's order into each status is other steps'
-- business. The identities ARE real here (auth.users + memberships + platform_admins), because the
-- review is the organizer's move and the function checks auth.uid() itself. Every event address and
-- order reference starts with 'pgtap-rv-' / 'RV', the suite's own.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261119120000_review_orders.sql (the spec of this step; src/lib/review.ts
-- writes the friendly map, review-orders-sql.test.ts pins the drift).
--
-- Not covered here (and why): order_not_found after the lock (orders are never deleted from the app,
-- so the row cannot vanish between the two reads — the message exists so the function is honest on
-- its own), the e-mails of approval (2.7's plumbing), and what the QUEUE looks like (2.5 Part 3, the
-- page). Concurrency: both functions share one row lock with attach_payment_proof and 2.8's job;
-- the lock itself is not re-proved here (the create_order concurrency suite owns that machinery).
begin;
create extension if not exists pgtap with schema extensions;
select plan(81);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs: c000 (active, org A) · c010 (org B, foreign).
-- Users: ca01 owner-a · ca02 manager-a · ca03 reviewer-a · ca04 door-a · ca05 rrpp-a · ca07 removed
--   owner (active=false) · cb01 owner-b · cd01 platform admin · ce01 stranger.
-- Events: c201 main (org A, published) · c202 other (org B, published).
-- Orders on c201 (updated_at an hour in the past, so a moved updated_at proves the write):
--   c301 proof_submitted +30m (owner approves) · c302 proof_submitted +30m (reviewer rejects) ·
--   c303 proof_submitted +30m, reject_reason 'Motivo anterior.' (approve clears it) ·
--   c304 proof_submitted +30m, reject_reason 'Motivo anterior.' (reject overwrites it) ·
--   c305 pending_payment · c306 rejected · c307 approved · c308 expired · c309 voided ·
--   c30a proof_submitted, hold -5m · c30b proof_submitted, expires null ·
--   c30d proof_submitted +30m (manager approves) · c30e proof_submitted +30m (reviewer approves) ·
--   c30f proof_submitted +30m (the messy reason) · c310 proof_submitted +30m (the 500-emoji reason).
-- On c202: c30c proof_submitted +30m (the cross-org order).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ca01', 'authenticated', 'authenticated', 'owner-rv@test.dev'),
  ('00000000-0000-0000-0000-00000000ca02', 'authenticated', 'authenticated', 'manager-rv@test.dev'),
  ('00000000-0000-0000-0000-00000000ca03', 'authenticated', 'authenticated', 'reviewer-rv@test.dev'),
  ('00000000-0000-0000-0000-00000000ca04', 'authenticated', 'authenticated', 'door-rv@test.dev'),
  ('00000000-0000-0000-0000-00000000ca05', 'authenticated', 'authenticated', 'rrpp-rv@test.dev'),
  ('00000000-0000-0000-0000-00000000ca07', 'authenticated', 'authenticated', 'removed-rv@test.dev'),
  ('00000000-0000-0000-0000-00000000cb01', 'authenticated', 'authenticated', 'owner-b@test.dev'),
  ('00000000-0000-0000-0000-00000000cd01', 'authenticated', 'authenticated', 'admin-rv@test.dev'),
  ('00000000-0000-0000-0000-00000000ce01', 'authenticated', 'authenticated', 'stranger-rv@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000cd01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-000000000c00', 'RV Org A', 'pgtap-rv-org-a'),
  ('00000000-0000-0000-0000-000000000c10', 'RV Org B', 'pgtap-rv-org-b');

insert into public.memberships (org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-000000000c00', '00000000-0000-0000-0000-00000000ca01', 'owner', true, null),
  ('00000000-0000-0000-0000-000000000c00', '00000000-0000-0000-0000-00000000ca02', 'manager', true, null),
  ('00000000-0000-0000-0000-000000000c00', '00000000-0000-0000-0000-00000000ca03', 'payment_reviewer', true, null),
  ('00000000-0000-0000-0000-000000000c00', '00000000-0000-0000-0000-00000000ca04', 'door_staff', true, null),
  ('00000000-0000-0000-0000-000000000c00', '00000000-0000-0000-0000-00000000ca05', 'rrpp', true, 'RVCODE1'),
  ('00000000-0000-0000-0000-000000000c00', '00000000-0000-0000-0000-00000000ca07', 'owner', false, null),
  ('00000000-0000-0000-0000-000000000c10', '00000000-0000-0000-0000-00000000cb01', 'owner', true, null);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-000000000c00', 'RV main', 'pgtap-rv-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 45),
  ('00000000-0000-0000-0000-00000000c202', '00000000-0000-0000-0000-000000000c10', 'RV other', 'pgtap-rv-other', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 45);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, expires_at, reject_reason, created_at, updated_at) values
  ('00000000-0000-0000-0000-00000000c301', '00000000-0000-0000-0000-00000000c201', 'RVREF001', 'Ana', 'ana@rv.dev', '0981 111 001', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c302', '00000000-0000-0000-0000-00000000c201', 'RVREF002', 'Bo', 'bo@rv.dev', '0981 111 002', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c303', '00000000-0000-0000-0000-00000000c201', 'RVREF003', 'Cai', 'cai@rv.dev', '0981 111 003', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', 'Motivo anterior.', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c304', '00000000-0000-0000-0000-00000000c201', 'RVREF004', 'Dan', 'dan@rv.dev', '0981 111 004', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', 'Motivo anterior.', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c305', '00000000-0000-0000-0000-00000000c201', 'RVREF005', 'Ela', 'ela@rv.dev', '0981 111 005', 'pending_payment', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c306', '00000000-0000-0000-0000-00000000c201', 'RVREF006', 'Fe', 'fe@rv.dev', '0981 111 006', 'rejected', 10000, 'USD', now() + interval '30 minutes', 'Viejo.', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c307', '00000000-0000-0000-0000-00000000c201', 'RVREF007', 'Gil', 'gil@rv.dev', '0981 111 007', 'approved', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c308', '00000000-0000-0000-0000-00000000c201', 'RVREF008', 'Hugo', 'hugo@rv.dev', '0981 111 008', 'expired', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c309', '00000000-0000-0000-0000-00000000c201', 'RVREF009', 'Ivy', 'ivy@rv.dev', '0981 111 009', 'voided', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c30a', '00000000-0000-0000-0000-00000000c201', 'RVREF010', 'Juan', 'juan@rv.dev', '0981 111 010', 'proof_submitted', 10000, 'USD', now() - interval '5 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c30b', '00000000-0000-0000-0000-00000000c201', 'RVREF011', 'Kil', 'kil@rv.dev', '0981 111 011', 'proof_submitted', 10000, 'USD', null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c30c', '00000000-0000-0000-0000-00000000c202', 'RVREF012', 'Lia', 'lia@rv.dev', '0981 111 012', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c30d', '00000000-0000-0000-0000-00000000c201', 'RVREF013', 'Mia', 'mia@rv.dev', '0981 111 013', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c30e', '00000000-0000-0000-0000-00000000c201', 'RVREF014', 'Nia', 'nia@rv.dev', '0981 111 014', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c30f', '00000000-0000-0000-0000-00000000c201', 'RVREF015', 'Ola', 'ola@rv.dev', '0981 111 015', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c310', '00000000-0000-0000-0000-00000000c201', 'RVREF016', 'Pia', 'pia@rv.dev', '0981 111 016', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes', null, now() - interval '1 hour', now() - interval '1 hour');

-- 2.6 Part 2 fixtures: two ticket types on the main event and four orders WITH LINES, so the
-- approvals issue real tickets — c311 three separate tickets with names · c312 one group pass ·
-- c313 a LEGACY line with no names (the defensive default) · c314 two lines, one per mode.
insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-00000000c2b1', '00000000-0000-0000-0000-00000000c201', 'RV General', 1000, 100),
  ('00000000-0000-0000-0000-00000000c2b2', '00000000-0000-0000-0000-00000000c201', 'RV VIP', 2000, 100);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, expires_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-00000000c311', '00000000-0000-0000-0000-00000000c201', 'RVREF017', 'Zoe', 'zoe@rv.dev', '0981 111 017', 'proof_submitted', 3000, 'USD', now() + interval '30 minutes', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c312', '00000000-0000-0000-0000-00000000c201', 'RVREF018', 'Paz', 'paz@rv.dev', '0981 111 018', 'proof_submitted', 8000, 'USD', now() + interval '30 minutes', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c313', '00000000-0000-0000-0000-00000000c201', 'RVREF019', 'Rocio', 'roci@rv.dev', '0981 111 019', 'proof_submitted', 2000, 'USD', now() + interval '30 minutes', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c314', '00000000-0000-0000-0000-00000000c201', 'RVREF020', 'Tito', 'tito@rv.dev', '0981 111 020', 'proof_submitted', 6000, 'USD', now() + interval '30 minutes', now() - interval '1 hour', now() - interval '1 hour');

insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names) values
  ('00000000-0000-0000-0000-00000000c311', '00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c2b1', 3, 1000, 'separate', array['Luz', 'Bo', 'Cai']),
  ('00000000-0000-0000-0000-00000000c312', '00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c2b2', 4, 2000, 'group', array['Familia Paz']),
  ('00000000-0000-0000-0000-00000000c313', '00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c2b1', 2, 1000, 'separate', '{}'::text[]),
  ('00000000-0000-0000-0000-00000000c314', '00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c2b1', 2, 1000, 'separate', array['Ana', 'Bo']),
  ('00000000-0000-0000-0000-00000000c314', '00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c2b2', 2, 2000, 'group', array['Pareja Tito']);

-- Capture baselines with the same owner visibility as the subsequent assertions.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select set_config('rv.tickets_before', (select count(*)::text from public.tickets), true);

select set_config('rv.audit_before', (select count(*)::text from public.audit_log), true);
select set_config('rv.email_before', (select count(*)::text from public.email_log), true);
reset role;
select set_config('request.jwt.claims', '{}', true);
select set_config('rv.c301_expires', (select expires_at::text from public.orders where id = '00000000-0000-0000-0000-00000000c301'), true);

-- ---------------------------------------------------------------------------
-- Grants: the organizer's browser client may call them, nobody else
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '42501',
  'permission denied for function approve_order',
  'anon (a browser with the publishable key) cannot call approve_order');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c301', 'no')$$, '42501',
  'permission denied for function reject_order',
  'anon cannot call reject_order either');
-- One door, one shape (2.6 Part 2): the 2.5 single-argument signature was DROPPED, not overloaded —
-- an old approve_order that issues no tickets is exactly the drift a single door exists to prevent.
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301'::uuid)$$, '42883',
  'function public.approve_order(uuid) does not exist',
  'the one-argument approve_order is gone: one door, one shape');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '28000',
  'not authenticated',
  'a request without a signed-in user cannot call approve_order');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c301', 'no')$$, '28000',
  'not authenticated',
  'a request without a signed-in user cannot call reject_order');

-- ---------------------------------------------------------------------------
-- Authority: everybody who is not an owner, manager or payment_reviewer of the order's event.
-- The roles that can READ the queue (door staff, RRPP) are exactly the ones that must not WRITE it.
-- ---------------------------------------------------------------------------
-- door staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca04","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '42501',
  'not allowed', 'door staff cannot approve an order');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c301', 'no')$$, '42501',
  'not allowed', 'door staff cannot reject an order either');
-- an RRPP
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca05","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '42501',
  'not allowed', 'an RRPP cannot approve an order');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c301', 'no')$$, '42501',
  'not allowed', 'an RRPP cannot reject an order either');
-- a stranger
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ce01","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '42501',
  'not allowed', 'a stranger cannot approve an order');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c301', 'no')$$, '42501',
  'not allowed', 'a stranger cannot reject an order either');
-- a removed owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca07","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '42501',
  'not allowed', 'a removed owner cannot approve an order');
-- a platform admin (admins use the server, and the matrix gives them no review power anyway)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cd01","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '42501',
  'not allowed', 'a platform admin cannot approve an order through the browser');
-- cross-organization, both directions: an order belongs to its own event's team only
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cb01","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$, '42501',
  'not allowed', 'org B''s owner cannot approve org A''s order');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30c', 1::smallint)$$, '42501',
  'not allowed', 'org A''s owner cannot approve org B''s order');
-- unknown and missing ids answer "not allowed", so nobody can probe which orders exist
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000cbad', 1::smallint)$$, '42501',
  'not allowed', 'an unknown order answers "not allowed" for approve_order');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000cbad', 'no')$$, '42501',
  'not allowed', 'an unknown order answers "not allowed" for reject_order too');
select throws_ok($$select public.approve_order(null, 1::smallint)$$, '42501',
  'not allowed', 'a missing order id answers "not allowed" as well');

-- ---------------------------------------------------------------------------
-- The status: exactly proof_submitted (authority outranks it, so these run as the owner)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c305', 1::smallint)$$, 'P0001',
  'order_not_reviewable', 'pending_payment has no proof to judge: not reviewable');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c305', 'no')$$, 'P0001',
  'order_not_reviewable', 'pending_payment cannot be rejected either');
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c306', 1::smallint)$$, 'P0001',
  'order_not_reviewable', 'a rejected order waits on the buyer''s new proof: not reviewable');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c306', 'no')$$, 'P0001',
  'order_not_reviewable', 'a rejected order cannot be rejected again');
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c307', 1::smallint)$$, 'P0001',
  'order_not_reviewable', 'an approved order is closed');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c307', 'no')$$, 'P0001',
  'order_not_reviewable', 'an approved order cannot be rejected');
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c308', 1::smallint)$$, 'P0001',
  'order_not_reviewable', 'an expired order is closed');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c308', 'no')$$, 'P0001',
  'order_not_reviewable', 'an expired order cannot be rejected');
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c309', 1::smallint)$$, 'P0001',
  'order_not_reviewable', 'a voided order is closed');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c309', 'no')$$, 'P0001',
  'order_not_reviewable', 'a voided order cannot be rejected');

-- The hold: the same refusal attach_payment_proof makes, so "still alive" has one definition
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30a', 1::smallint)$$, 'P0001',
  'hold_expired', 'the deadline passed: approving an expired hold is hold_expired');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30a', 'no')$$, 'P0001',
  'hold_expired', 'rejecting an expired hold is hold_expired too');
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30b', 1::smallint)$$, 'P0001',
  'hold_expired', 'an order that was never given a deadline fails the same way');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30b', 'no')$$, 'P0001',
  'hold_expired', 'and so does rejecting it');

-- The signing kid (2.6 Part 2): last of the rules, exactly where the reason's rule sits in reject —
-- authority, state and hold outrank it — and BEFORE the first write, so a refused kid changes nothing.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30f', 0::smallint)$$, '22023',
  'kid_invalid', 'a kid of 0 is kid_invalid (the ids run 1..255)');
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30f', 256::smallint)$$, '22023',
  'kid_invalid', 'a kid of 256 is kid_invalid too');
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30f', null)$$, '22023',
  'kid_invalid', 'a missing kid is kid_invalid: the row records which key minted the QR, and no row may guess');

-- ---------------------------------------------------------------------------
-- The reason: required, cleaned by the database, counted in characters, refused whole
-- ---------------------------------------------------------------------------
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30f', null)$$, '22023',
  'reason_invalid', 'a missing reason is reason_invalid: the buyer is owed the why');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30f', '')$$, '22023',
  'reason_invalid', 'an empty reason is reason_invalid');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30f', '   ' || chr(10) || '  ')$$, '22023',
  'reason_invalid', 'a spaces-and-newlines-only reason cleans to nothing: reason_invalid');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30f', repeat('a', 501))$$, '22023',
  'reason_invalid', '501 characters is over the limit, refused whole and never cut short');
select throws_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30f', repeat('😀', 501))$$, '22023',
  'reason_invalid', '501 emoji are 501 characters (length() counts code points, like the app''s charLength)');

-- Refused calls wrote nothing: c30f is untouched, and no audit or e-mail rows appeared for any of them.
select is((select status::text from public.orders where id = '00000000-0000-0000-0000-00000000c30f'),
  'proof_submitted', 'every refused call left the order exactly as it was');
select is((select updated_at < now() - interval '50 minutes' from public.orders where id = '00000000-0000-0000-0000-00000000c305'),
  true, 'and no refused call even touched updated_at (c305 still an hour old)');
select is((select count(*)::text from public.audit_log), current_setting('rv.audit_before'),
  'no refused call wrote an audit entry');
select is((select count(*)::text from public.email_log), current_setting('rv.email_before'),
  'and no call so far, refused or not, wrote an e-mail row (2.7''s business)');

-- ---------------------------------------------------------------------------
-- Approve: the owner's happy path, and what the write leaves behind
-- ---------------------------------------------------------------------------
select lives_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c301', 1::smallint)$$,
  'the owner approves a proof_submitted order');
select is(
  (select jsonb_build_object('status', status::text, 'reason', reject_reason, 'reviewer', reviewed_by::text, 'at', reviewed_at is not null)
     from public.orders where id = '00000000-0000-0000-0000-00000000c301'),
  jsonb_build_object('status', 'approved', 'reason', null,
    'reviewer', '00000000-0000-0000-0000-00000000ca01', 'at', true),
  'approve writes the status, clears nothing that was not there, and records who reviewed and when');
select is((select updated_at > now() - interval '5 minutes' from public.orders where id = '00000000-0000-0000-0000-00000000c301'),
  true, 'the orders_updated trigger moved updated_at');
select is((select expires_at::text from public.orders where id = '00000000-0000-0000-0000-00000000c301'),
  current_setting('rv.c301_expires'),
  'approve leaves expires_at alone: the deadline the buyer saw stays as history');
select is(
  (select actor_id = '00000000-0000-0000-0000-00000000ca01'
     and org_id = '00000000-0000-0000-0000-000000000c00'
     and event_id = '00000000-0000-0000-0000-00000000c201'
     and action = 'order.approved' and entity = 'order'
     and entity_id = '00000000-0000-0000-0000-00000000c301'
   from public.audit_log
   where action = 'order.approved' and entity_id = '00000000-0000-0000-0000-00000000c301'),
  true,
  'the audit entry names the reviewer, the organization, the event and the order');
select is(
  (select metadata from public.audit_log
   where action = 'order.approved' and entity_id = '00000000-0000-0000-0000-00000000c301'),
  '{"status": {"from": "proof_submitted", "to": "approved"}, "tickets_issued": 0}'::jsonb,
  'approve metadata records the move and the zero tickets of a line-less order, and no reject_reason key when there was none to clear');

-- Approve clears a stale reason (the rejected-then-re-uploaded order)
select lives_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c303', 1::smallint)$$,
  'the owner approves an order that still carries its previous rejection''s reason');
select is((select reject_reason is null from public.orders where id = '00000000-0000-0000-0000-00000000c303'),
  true, 'approve clears the stale reason: an approved order carries no old rejection under its badge');
select is(
  (select metadata from public.audit_log
   where action = 'order.approved' and entity_id = '00000000-0000-0000-0000-00000000c303'),
  '{"reject_reason": "cleared", "status": {"from": "proof_submitted", "to": "approved"}, "tickets_issued": 0}'::jsonb,
  'the audit entry says the reason was cleared, without keeping its words');

-- A manager approves (the matrix: owner and manager, both full organizers)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca02","role":"authenticated"}', true);
select lives_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30d', 1::smallint)$$,
  'a manager approves an order');
select is(
  (select status::text = 'approved' and reviewed_by = '00000000-0000-0000-0000-00000000ca02'::uuid
     from public.orders where id = '00000000-0000-0000-0000-00000000c30d'),
  true, 'the manager''s approval lands and reviewed_by is the manager');

-- A payment reviewer approves (the matrix''s specialist: review and nothing else)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca03","role":"authenticated"}', true);
select lives_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c30e', 1::smallint)$$,
  'a payment reviewer approves an order');
select is(
  (select status::text = 'approved' and reviewed_by = '00000000-0000-0000-0000-00000000ca03'::uuid
     from public.orders where id = '00000000-0000-0000-0000-00000000c30e'),
  true, 'the reviewer''s approval lands and reviewed_by is the reviewer');

-- ---------------------------------------------------------------------------
-- The issuance (2.6 Part 2, ORD-22): the approval writes the order's tickets in the same
-- transaction — the reviewer's approvals above had no lines, so they issued zero; these four
-- carry every shape a line can take. The approvals stay under the reviewer (approving is their
-- power); the READS then run as the OWNER, on purpose: tickets are owner/manager/admin reading
-- (schema v0's policy), so a reviewer who issues tickets they cannot read is the DESIGN — the
-- same line the audit log draws (2.5's finding), pinned as its own check right below.
-- ---------------------------------------------------------------------------
select lives_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c311', 1::smallint)$$,
  'the reviewer approves a three-entry separate order');
select lives_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c312', 1::smallint)$$,
  'the reviewer approves a group-pass order');
select lives_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c313', 1::smallint)$$,
  'the reviewer approves a legacy order whose line predates the names');
select is((select public.approve_order('00000000-0000-0000-0000-00000000c314'::uuid, 1::smallint)::text),
  '{"id": "00000000-0000-0000-0000-00000000c314", "status": "approved", "tickets_issued": 3}',
  'the return says what happened: the order, the move, and how many tickets were issued');
select is((select count(*) from public.tickets where order_id = '00000000-0000-0000-0000-00000000c311'),
  0::bigint,
  'a payment reviewer cannot read tickets, not even the ones their approvals just issued (tickets are owner/manager/admin reading, the same line the audit log draws)');

-- The owner reads what the reviewer issued (the claims switch, exactly like the audit metadata
-- checks below: assert as a role that may read what you assert).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select is(
  (select jsonb_agg(jsonb_build_object('name', t.holder_name, 'entries', t.entries) order by t.holder_name)
     from public.tickets t where t.order_id = '00000000-0000-0000-0000-00000000c311'),
  '[{"entries": 1, "name": "Bo"}, {"entries": 1, "name": "Cai"}, {"entries": 1, "name": "Luz"}]'::jsonb,
  'a separate line issues one ticket PER PERSON, each admitting one, the names copied from the line');
select is(
  (select bool_and(t.kid = 1 and t.status = 'issued' and t.order_item_id is not null
                      and t.event_id = '00000000-0000-0000-0000-00000000c201'
                      and t.ticket_type_id = '00000000-0000-0000-0000-00000000c2b1')
     from public.tickets t where t.order_id = '00000000-0000-0000-0000-00000000c311'),
  true,
  'every ticket carries the kid it was issued under, the issued status, its line, its type and its event');

select is(
  (select jsonb_agg(jsonb_build_object('name', t.holder_name, 'entries', t.entries))
     from public.tickets t where t.order_id = '00000000-0000-0000-0000-00000000c312'),
  '[{"entries": 4, "name": "Familia Paz"}]'::jsonb,
  'a group line issues ONE ticket admitting the line''s four people under its one name');

select is(
  (select jsonb_agg(jsonb_build_object('name', t.holder_name, 'entries', t.entries) order by t.holder_name)
     from public.tickets t where t.order_id = '00000000-0000-0000-0000-00000000c313'),
  '[{"entries": 1, "name": "Rocio"}, {"entries": 1, "name": "Rocio · guest 2"}]'::jsonb,
  'a line without names reads the order''s buyer at issuance, the same guest rule create_order uses');

select is((select count(*) from public.tickets where order_id = '00000000-0000-0000-0000-00000000c314'),
  3::bigint,
  'two lines issue 2 + 1 tickets: separate per person, the group pass as one');

-- ---------------------------------------------------------------------------
-- Reject: the reason stored, cleaned and overwritten
-- ---------------------------------------------------------------------------
-- The claims return to the reviewer: the section's first two rejects are theirs (the ticket reads
-- above borrowed the owner's eyes, and give them back here).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca03","role":"authenticated"}', true);
select lives_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c302', 'El monto no coincide.')$$,
  'a payment reviewer rejects an order with a reason');
select is(
  (select jsonb_build_object('status', status::text, 'reason', reject_reason, 'reviewer', reviewed_by::text)
     from public.orders where id = '00000000-0000-0000-0000-00000000c302'),
  jsonb_build_object('status', 'rejected', 'reason', 'El monto no coincide.',
    'reviewer', '00000000-0000-0000-0000-00000000ca03'),
  'reject writes the status, the reason verbatim and the reviewer');
-- The audit metadata check runs as the OWNER, on purpose: the audit log is owner/manager/admin
-- reading (schema v0's policy, the matrix's analytics row), so a payment reviewer who cannot see
-- the log is the DESIGN, not a bug — their actions are still logged like everyone's. The claims
-- switch back to the owner here, and everything from this line on reads as the owner again.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select is(
  (select metadata from public.audit_log
   where action = 'order.rejected' and entity_id = '00000000-0000-0000-0000-00000000c302'),
  '{"reject_reason": "set", "status": {"from": "proof_submitted", "to": "rejected"}}'::jsonb,
  'reject metadata records the move and that the reason was set, never its words');

-- Reject overwrites a stale reason (the re-submitted order)
select lives_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c304', 'La captura llegó incompleta.')$$,
  'the owner rejects an order that still carries its previous rejection''s reason');
select is((select reject_reason from public.orders where id = '00000000-0000-0000-0000-00000000c304'),
  'La captura llegó incompleta.', 'reject overwrites the stale reason with the new one');

-- The database's own cleaning: line endings normalized, control characters blanked, lines kept
select lives_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c30f', '  Uno' || chr(1) || 'dos' || chr(13) || chr(10) || chr(13) || chr(10) || chr(13) || chr(10) || ' Tres  ')$$,
  'the messy reason is accepted');
select is((select reject_reason from public.orders where id = '00000000-0000-0000-0000-00000000c30f'),
  'Uno dos' || chr(10) || chr(10) || 'Tres',
  'the stored reason is the database''s cleaning: control characters blanked, lines kept, one blank line at most');

-- Exactly the limit, in code points: 500 emoji are 500 characters
select lives_ok($$select public.reject_order('00000000-0000-0000-0000-00000000c310', repeat('😀', 500))$$,
  'a 500-emoji reason is exactly the limit (length() counts code points)');
select is(
  (select length(reject_reason) = 500 and reject_reason = repeat('😀', 500)
     from public.orders where id = '00000000-0000-0000-0000-00000000c310'),
  true, 'the stored reason is 500 characters of emoji, stored whole and never cut short');

-- ---------------------------------------------------------------------------
-- Side effects: exactly twelve audit entries (one per write), and no e-mail rows
-- ---------------------------------------------------------------------------
select is(((select count(*) from public.audit_log) - current_setting('rv.audit_before')::bigint)::text, '12',
  'exactly twelve audit entries: four 2.5 approvals, four rejections and the four 2.6 approvals');
-- ...and the email log never moved (the count check above reads as the owner, who sees them all).
select is((select count(*)::text from public.email_log), current_setting('rv.email_before'),
  'no review wrote an e-mail row (2.7''s e-mails ride the same approval, later)');

-- ---------------------------------------------------------------------------
-- The tickets exist exactly where approval put them (2.6 Part 2): nowhere else
-- ---------------------------------------------------------------------------
select is((select count(*) from public.tickets where order_id = '00000000-0000-0000-0000-00000000c302'),
  0::bigint,
  'reject issues no tickets (c302 was rejected with everything its order had)');
select is(
  (select count(*) from public.tickets
   where order_id not in ('00000000-0000-0000-0000-00000000c311', '00000000-0000-0000-0000-00000000c312',
                          '00000000-0000-0000-0000-00000000c313', '00000000-0000-0000-0000-00000000c314')),
  0::bigint,
  'no tickets exist outside the four approvals: refusals, rejections and untouched orders issue none');
select is(((select count(*) from public.tickets) - current_setting('rv.tickets_before')::bigint)::text, '9',
  'exactly nine tickets were issued: 3 + 1 + 2 + 3 (the fixture organization started empty of them)');

select * from finish();
rollback;
