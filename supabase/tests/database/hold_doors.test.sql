-- Tests for the organizer's hold doors (step 2.8 Part 2): public.extend_order_hold and
-- public.reopen_expired_order — their grants (authenticated only: the organizer's browser client,
-- never anon), every refusal rule in the migration header's order (authority, the holding set,
-- the deadline, the expired-only rule, the create_order rules reopen re-checks), what they write
-- (the moved deadline, the restored status, the audit entries) and what they refuse to write
-- (the status on extend, the review history, tickets, e-mails).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The orders are inserted DIRECTLY, as the postgres role (RLS bypassed), with their statuses,
-- holds, reasons, reviewed_by/at and proofs set the same way: what leads a buyer's order into a
-- status is other steps' business. The identities ARE real here (auth.users + memberships +
-- platform_admins), because both doors are the organizer's moves and the functions check
-- auth.uid() themselves. Every event address and order reference starts with 'pgtap-hd-' / 'HD',
-- the suite's own.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261126120000_hold_doors.sql (the spec of this part; Part 3's error map
-- in src/lib/review.ts is what hold-doors-sql.test.ts pins against it).
--
-- Not covered here (and why): order_not_found after the lock (orders are never deleted from the
-- app, so the row cannot vanish between the two reads — the message exists so the function is
-- honest on its own), the suspended-organization branch of event_not_on_sale (has_event_role
-- already refuses a suspended org's team, so from the browser the branch guards only the
-- mid-call race the row lock exists for; it cannot be reached in one transaction), the cron's
-- timing and the job's flip itself (hold_expiry.test.sql, Part 1), and concurrency (the doors
-- share one row lock with the job and the reviews; the lock is not re-proved here, the
-- create_order concurrency suite owns that machinery).
begin;
create extension if not exists pgtap with schema extensions;
select plan(69);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs: d00 (org A, active) · d10 (org B, foreign).
-- Users: da01 owner-a · da02 manager-a · da03 reviewer-a · da04 door-a · da05 rrpp-a · da07 removed
--   owner (active=false) · db01 owner-b · dd01 platform admin · de01 stranger.
-- Events: d201 main (org A, published, hold 30) · d202 other (org B, published) ·
--   d203 ended (org A, published, ends_at past) · d204 draft (org A) · d206 sold (org A,
--   published, hold 30, for the stock fixtures).
-- Ticket types: d1a1 on d201 (quantity 15) · d1b1 on d206 (quantity 6).
-- Orders on d201 (a line on d1a1, entries in brackets; created/updated an hour ago):
--   d501 pending_payment +30m [1] · d502 proof_submitted +30m [1] · d503 rejected +30m [1],
--   reason 'Motivo anterior.', reviewed_by da01 at -1h · d504 approved +30m [1] ·
--   d505 expired [1] · d506 pending_payment, hold -5m [1] (the minute window) ·
--   d507 pending_payment, expires null [1] · d515 pending_payment +30m [1] · d516 approved [1] ·
--   d511 expired [2] · d512 expired [1], reason 'Razón vieja.', reviewed at -2h, proof at -30m
--   (the re-upload after the rejection) · d513 expired [1], reason 'Razón que cubre.',
--   reviewed at -30m, proof at -2h (the covered one) · d514 expired [1], proof at -1h, never
--   reviewed · d518 expired on d206 [5] · d5s0 pending_payment +30m on d206 [5] (the stock thief) ·
--   d5r1 expired on d203 · d5r2 expired on d204 · d519 expired on d202 (org B's).
-- Committed on d1a1 from the holding and approved fixtures: 8 (available 7); on d1b1: 5
--   (available 1, so d518's five entries do not fit — sold_out).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000da01', 'authenticated', 'authenticated', 'owner-hd@test.dev'),
  ('00000000-0000-0000-0000-00000000da02', 'authenticated', 'authenticated', 'manager-hd@test.dev'),
  ('00000000-0000-0000-0000-00000000da03', 'authenticated', 'authenticated', 'reviewer-hd@test.dev'),
  ('00000000-0000-0000-0000-00000000da04', 'authenticated', 'authenticated', 'door-hd@test.dev'),
  ('00000000-0000-0000-0000-00000000da05', 'authenticated', 'authenticated', 'rrpp-hd@test.dev'),
  ('00000000-0000-0000-0000-00000000da07', 'authenticated', 'authenticated', 'removed-hd@test.dev'),
  ('00000000-0000-0000-0000-00000000db01', 'authenticated', 'authenticated', 'owner-b@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin-hd@test.dev'),
  ('00000000-0000-0000-0000-00000000de01', 'authenticated', 'authenticated', 'stranger-hd@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000dd01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-000000000d00', 'HD Org A', 'pgtap-hd-org-a'),
  ('00000000-0000-0000-0000-000000000d10', 'HD Org B', 'pgtap-hd-org-b');

insert into public.memberships (org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-000000000d00', '00000000-0000-0000-0000-00000000da01', 'owner', true),
  ('00000000-0000-0000-0000-000000000d00', '00000000-0000-0000-0000-00000000da02', 'manager', true),
  ('00000000-0000-0000-0000-000000000d00', '00000000-0000-0000-0000-00000000da03', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-000000000d00', '00000000-0000-0000-0000-00000000da04', 'door_staff', true),
  ('00000000-0000-0000-0000-000000000d00', '00000000-0000-0000-0000-00000000da05', 'rrpp', true),
  ('00000000-0000-0000-0000-000000000d00', '00000000-0000-0000-0000-00000000da07', 'owner', false),
  ('00000000-0000-0000-0000-000000000d10', '00000000-0000-0000-0000-00000000db01', 'owner', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-000000000d00', 'HD main', 'pgtap-hd-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000d202', '00000000-0000-0000-0000-000000000d10', 'HD other', 'pgtap-hd-other', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000d203', '00000000-0000-0000-0000-000000000d00', 'HD ended', 'pgtap-hd-ended', now() - interval '3 days', now() - interval '1 day', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000d204', '00000000-0000-0000-0000-000000000d00', 'HD draft', 'pgtap-hd-draft', now() + interval '2 days', now() + interval '3 days', 'draft', 'USD', 30),
  ('00000000-0000-0000-0000-00000000d206', '00000000-0000-0000-0000-000000000d00', 'HD sold', 'pgtap-hd-sold', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30);

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-00000000d1a1', '00000000-0000-0000-0000-00000000d201', 'General', 1000, 15),
  ('00000000-0000-0000-0000-00000000d1b1', '00000000-0000-0000-0000-00000000d206', 'Sold type', 500, 6);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, expires_at, reject_reason, reviewed_by, reviewed_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-00000000d501', '00000000-0000-0000-0000-00000000d201', 'HDREF001', 'Ana', 'ana@hd.dev', '0981 111 001', 'pending_payment', 1000, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d502', '00000000-0000-0000-0000-00000000d201', 'HDREF002', 'Bo', 'bo@hd.dev', '0981 111 002', 'proof_submitted', 1000, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d503', '00000000-0000-0000-0000-00000000d201', 'HDREF003', 'Cai', 'cai@hd.dev', '0981 111 003', 'rejected', 1000, 'USD', now() + interval '30 minutes', 'Motivo anterior.', '00000000-0000-0000-0000-00000000da01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d504', '00000000-0000-0000-0000-00000000d201', 'HDREF004', 'Dan', 'dan@hd.dev', '0981 111 004', 'approved', 1000, 'USD', now() + interval '30 minutes', null, '00000000-0000-0000-0000-00000000da01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d505', '00000000-0000-0000-0000-00000000d201', 'HDREF005', 'Eva', 'eva@hd.dev', '0981 111 005', 'expired', 1000, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d506', '00000000-0000-0000-0000-00000000d201', 'HDREF006', 'Fen', 'fen@hd.dev', '0981 111 006', 'pending_payment', 1000, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d507', '00000000-0000-0000-0000-00000000d201', 'HDREF007', 'Gil', 'gil@hd.dev', '0981 111 007', 'pending_payment', 1000, 'USD', null, null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d515', '00000000-0000-0000-0000-00000000d201', 'HDREF015', 'Ivo', 'ivo@hd.dev', '0981 111 015', 'pending_payment', 1000, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d516', '00000000-0000-0000-0000-00000000d201', 'HDREF016', 'Jac', 'jac@hd.dev', '0981 111 016', 'approved', 1000, 'USD', now() + interval '30 minutes', null, '00000000-0000-0000-0000-00000000da01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d511', '00000000-0000-0000-0000-00000000d201', 'HDREF011', 'Luc', 'luc@hd.dev', '0981 111 011', 'expired', 2000, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d512', '00000000-0000-0000-0000-00000000d201', 'HDREF012', 'Mia', 'mia@hd.dev', '0981 111 012', 'expired', 1000, 'USD', now() - interval '5 minutes', 'Razón vieja.', '00000000-0000-0000-0000-00000000da01', now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-00000000d513', '00000000-0000-0000-0000-00000000d201', 'HDREF013', 'Ned', 'ned@hd.dev', '0981 111 013', 'expired', 1000, 'USD', now() - interval '5 minutes', 'Razón que cubre.', '00000000-0000-0000-0000-00000000da01', now() - interval '30 minutes', now() - interval '30 minutes', now() - interval '30 minutes'),
  ('00000000-0000-0000-0000-00000000d514', '00000000-0000-0000-0000-00000000d201', 'HDREF014', 'Ola', 'ola@hd.dev', '0981 111 014', 'expired', 1000, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d518', '00000000-0000-0000-0000-00000000d206', 'HDREF018', 'Pio', 'pio@hd.dev', '0981 111 018', 'expired', 2500, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d5a0', '00000000-0000-0000-0000-00000000d206', 'HDREF0S0', 'Rex', 'rex@hd.dev', '0981 111 0S0', 'pending_payment', 2500, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d5b1', '00000000-0000-0000-0000-00000000d203', 'HDREF0R1', 'Sus', 'sus@hd.dev', '0981 111 0R1', 'expired', 0, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d5b2', '00000000-0000-0000-0000-00000000d204', 'HDREF0R2', 'Tin', 'tin@hd.dev', '0981 111 0R2', 'expired', 0, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d519', '00000000-0000-0000-0000-00000000d202', 'HDREF019', 'Uxo', 'uxo@hd.dev', '0981 111 019', 'expired', 0, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour');

insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor) values
  ('00000000-0000-0000-0000-00000000d501', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d502', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d503', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d504', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d505', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d506', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d507', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d515', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d516', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d511', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 2, 1000),
  ('00000000-0000-0000-0000-00000000d512', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d513', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d514', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000d518', '00000000-0000-0000-0000-00000000d206', '00000000-0000-0000-0000-00000000d1b1', 5, 500),
  ('00000000-0000-0000-0000-00000000d5a0', '00000000-0000-0000-0000-00000000d206', '00000000-0000-0000-0000-00000000d1b1', 5, 500);

insert into public.payment_proofs (order_id, event_id, storage_path, file_hash, mime_type, size_bytes, uploaded_at) values
  ('00000000-0000-0000-0000-00000000d512', '00000000-0000-0000-0000-00000000d201', 'pgtap-hd-p12', repeat('a', 64), 'image/png', 1234, now() - interval '30 minutes'),
  ('00000000-0000-0000-0000-00000000d513', '00000000-0000-0000-0000-00000000d201', 'pgtap-hd-p13', repeat('b', 64), 'image/png', 1234, now() - interval '2 hours'),
  ('00000000-0000-0000-0000-00000000d514', '00000000-0000-0000-0000-00000000d201', 'pgtap-hd-p14', repeat('c', 64), 'image/png', 1234, now() - interval '1 hour');

-- Capture baselines with the same owner visibility as the subsequent assertions.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da01","role":"authenticated"}', true);
select set_config('hd.audit_before', (select count(*)::text from public.audit_log), false);
select set_config('hd.email_before', (select count(*)::text from public.email_log), false);
select set_config('hd.tickets_before', (select count(*)::text from public.tickets), false);
reset role;
select set_config('request.jwt.claims', '{}', true);

-- ---------------------------------------------------------------------------
-- Grants: the organizer's browser client may call them, nobody else
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '42501',
  'permission denied for function extend_order_hold',
  'anon (a browser with the publishable key) cannot call extend_order_hold');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, '42501',
  'permission denied for function reopen_expired_order',
  'anon cannot call reopen_expired_order either');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '28000',
  'not authenticated',
  'a request without a signed-in user cannot call extend_order_hold');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, '28000',
  'not authenticated',
  'a request without a signed-in user cannot call reopen_expired_order');

-- ---------------------------------------------------------------------------
-- Authority: everybody who is not an owner, manager or payment_reviewer of the order's event.
-- The roles that can READ the queue are exactly the ones that must not move a hold.
-- ---------------------------------------------------------------------------
-- door staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da04","role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '42501',
  'not allowed', 'door staff cannot extend a hold');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, '42501',
  'not allowed', 'door staff cannot reopen an order either');
-- an RRPP
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da05","role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '42501',
  'not allowed', 'an RRPP cannot extend a hold');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, '42501',
  'not allowed', 'an RRPP cannot reopen an order either');
-- a stranger
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000de01","role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '42501',
  'not allowed', 'a stranger cannot extend a hold');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, '42501',
  'not allowed', 'a stranger cannot reopen an order either');
-- a removed owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da07","role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '42501',
  'not allowed', 'a removed owner cannot extend a hold');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, '42501',
  'not allowed', 'a removed owner cannot reopen an order either');
-- a platform admin (admins use the server, and the matrix gives them no hold power anyway)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '42501',
  'not allowed', 'a platform admin cannot extend a hold through the browser');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, '42501',
  'not allowed', 'a platform admin cannot reopen an order through the browser');
-- cross-organization, both directions: an order belongs to its own event's team only
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000db01","role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')$$, '42501',
  'not allowed', 'org B''s owner cannot extend org A''s hold');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da01","role":"authenticated"}', true);
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d519')$$, '42501',
  'not allowed', 'org A''s owner cannot reopen org B''s order');
-- unknown and missing ids answer "not allowed", so nobody can probe which orders exist
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000dbad')$$, '42501',
  'not allowed', 'an unknown order answers "not allowed" for extend_order_hold');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000dbad')$$, '42501',
  'not allowed', 'an unknown order answers "not allowed" for reopen_expired_order too');
select throws_ok($$select public.extend_order_hold(null)$$, '42501',
  'not allowed', 'a missing order id answers "not allowed" for extend_order_hold as well');
select throws_ok($$select public.reopen_expired_order(null)$$, '42501',
  'not allowed', 'and so does a missing id for reopen_expired_order');

-- ---------------------------------------------------------------------------
-- Extend: exactly the three holding statuses with the deadline alive (as the owner)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da01","role":"authenticated"}', true);
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d504')$$, 'P0001',
  'order_not_holding', 'an approved order has no hold to extend');
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d505')$$, 'P0001',
  'order_not_holding', 'an expired order has no hold either');
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d506')$$, 'P0001',
  'hold_expired', 'an elapsed hold cannot be extended: the minute window answers the word every door uses');
select throws_ok($$select public.extend_order_hold('00000000-0000-0000-0000-00000000d507')$$, 'P0001',
  'hold_expired', 'an order that was never given a deadline fails the same way');

-- ---------------------------------------------------------------------------
-- Reopen: only expired, and only while what the expiry may have stolen is still there
-- ---------------------------------------------------------------------------
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d515')$$, 'P0001',
  'order_not_expired', 'a pending order is not expired: reopen refuses it');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d516')$$, 'P0001',
  'order_not_expired', 'an approved order is not expired either');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d506')$$, 'P0001',
  'order_not_expired', 'the minute window: an elapsed-but-unflipped order is not expired yet');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d5b1')$$, '55000',
  'event_not_on_sale', 'the event ended while the order was dead: create_order''s own one-message refusal');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d5b2')$$, '55000',
  'event_not_on_sale', 'a draft event is not on sale, so its dead orders stay dead');
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d518')$$, '55000',
  'sold_out', 'five entries no longer fit: the expiry released them and other buyers took them');

-- ---------------------------------------------------------------------------
-- Every refusal so far wrote nothing
-- ---------------------------------------------------------------------------
select is((select status::text from public.orders where id = '00000000-0000-0000-0000-00000000d506'),
  'pending_payment', 'the elapsed-but-unflipped order is exactly as it was');
select is((select updated_at < now() - interval '50 minutes' from public.orders where id = '00000000-0000-0000-0000-00000000d504'),
  true, 'and no refused call even touched updated_at (d504 still an hour old)');
select is((select count(*)::text from public.audit_log), current_setting('hd.audit_before'),
  'no refused call wrote an audit entry');
select is((select count(*)::text from public.email_log), current_setting('hd.email_before'),
  'and no call so far, refused or not, wrote an e-mail row');

-- ---------------------------------------------------------------------------
-- Extend: the happy paths, and what the write leaves behind
-- ---------------------------------------------------------------------------
select is(
  (select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d501'::uuid, 'status', 'pending_payment'),
  'the owner extends a pending order: the return is the id and the UNCHANGED status');
select is((select expires_at between now() + interval '25 minutes' and now() + interval '35 minutes'
             from public.orders where id = '00000000-0000-0000-0000-00000000d501'),
  true, 'the new deadline is now + the event''s hold_minutes (30)');
select is((select status::text from public.orders where id = '00000000-0000-0000-0000-00000000d501'),
  'pending_payment', 'extend moved the deadline and nothing else');

-- A rejected order still holds (the buyer may pay again), so it extends too — by the manager
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da02","role":"authenticated"}', true);
select is(
  (select public.extend_order_hold('00000000-0000-0000-0000-00000000d503')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d503'::uuid, 'status', 'rejected'),
  'the manager extends a rejected order: still rejected, still holding');
select is((select reject_reason from public.orders where id = '00000000-0000-0000-0000-00000000d503'),
  'Motivo anterior.', 'extend never touches the reason: the buyer''s history stays');
select is((select reviewed_at < now() - interval '45 minutes' from public.orders where id = '00000000-0000-0000-0000-00000000d503'),
  true, 'and it never records a review: the old reviewed_at stays');
select is((select expires_at between now() + interval '25 minutes' and now() + interval '35 minutes'
             from public.orders where id = '00000000-0000-0000-0000-00000000d503'),
  true, 'the rejected order''s deadline moved the same 30 minutes');

-- A payment_reviewer can extend too (the queue's team, the matrix's row)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da03","role":"authenticated"}', true);
select is(
  (select public.extend_order_hold('00000000-0000-0000-0000-00000000d502')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d502'::uuid, 'status', 'proof_submitted'),
  'the payment_reviewer extends a proof_submitted order');
select is((select reviewed_by is null from public.orders where id = '00000000-0000-0000-0000-00000000d502'),
  true, 'extend writes no reviewed_by: it is not a review');

-- The audit entries so far: three extends, the field that changed, and who did it.
-- Read as the OWNER: audit_log's read policy is owner/manager (the reviewer who did the third
-- extend is not a reader of the log, by design).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da01","role":"authenticated"}', true);
select is((select count(*)::text from public.audit_log where action = 'order.extended'), '3',
  'each extend wrote exactly one audit entry');
select is(
  (select metadata from public.audit_log
   where action = 'order.extended' and entity_id = '00000000-0000-0000-0000-00000000d501'),
  '{"expires_at": "extended"}'::jsonb,
  'extend metadata names the field that changed and never the value');
select is(
  (select actor_id::text from public.audit_log
   where action = 'order.extended' and entity_id = '00000000-0000-0000-0000-00000000d503'),
  '00000000-0000-0000-0000-00000000da02',
  'the manager is the actor of the extend he did');

-- A second extend of the same order works: the deadline keeps moving, and no stock is re-checked
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000da01","role":"authenticated"}', true);
set local role postgres;  -- fixture surgery: the quantity writes below are not RLS-visible to the organizer
update public.ticket_types set quantity = 8 where id = '00000000-0000-0000-0000-00000000d1a1';  -- exactly committed: 0 available
select is(
  (select public.extend_order_hold('00000000-0000-0000-0000-00000000d501')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d501'::uuid, 'status', 'pending_payment'),
  'extend succeeds with ZERO free entries: the order never left committed, so there is no stock to check');
update public.ticket_types set quantity = 15 where id = '00000000-0000-0000-0000-00000000d1a1';  -- back for the reopens
set local role authenticated;
select is((select expires_at between now() + interval '25 minutes' and now() + interval '35 minutes'
             from public.orders where id = '00000000-0000-0000-0000-00000000d501'),
  true, 'and the deadline moved again');

-- ---------------------------------------------------------------------------
-- Reopen: the restored statuses, read from the evidence
-- ---------------------------------------------------------------------------
-- d511: expired unpaid, no proof — the buyer owes a payment
select is(
  (select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d511'::uuid, 'status', 'pending_payment'),
  'an expired order with no proof reopens as pending_payment');
select is((select expires_at between now() + interval '25 minutes' and now() + interval '35 minutes'
             from public.orders where id = '00000000-0000-0000-0000-00000000d511'),
  true, 'the reopen gives a fresh hold_minutes-long deadline');
set local role postgres;  -- the committed reader is private (definer functions and the tests reach it)
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000d1a1')::text), '10',
  'the reopened order''s two entries count in committed again (8 before + 2)');
set local role authenticated;
select is((select count(*)::text from public.audit_log where action = 'order.reopened'), '1',
  'the reopen wrote its audit entry');
select is(
  (select metadata from public.audit_log
   where action = 'order.reopened' and entity_id = '00000000-0000-0000-0000-00000000d511'),
  '{"status": {"from": "expired", "to": "pending_payment"}}'::jsonb,
  'reopen metadata records the move in enum words, the approve/reject precedent');
select is(
  (select actor_id = '00000000-0000-0000-0000-00000000da01'
     and org_id = '00000000-0000-0000-0000-000000000d00'
     and event_id = '00000000-0000-0000-0000-00000000d201'
   from public.audit_log
   where action = 'order.reopened' and entity_id = '00000000-0000-0000-0000-00000000d511'),
  true,
  'the audit entry names the organizer, the organization, the event and the order');

-- d512: expired awaiting review of a FRESH proof (uploaded after the rejection) — back to the queue
select is(
  (select public.reopen_expired_order('00000000-0000-0000-0000-00000000d512')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d512'::uuid, 'status', 'proof_submitted'),
  'a proof newer than the rejection means it expired awaiting review: the proof is back in the queue');
select is((select reject_reason from public.orders where id = '00000000-0000-0000-0000-00000000d512'),
  'Razón vieja.', 'the stale reason is kept: the queue''s approve clears it, the 2.5 precedent');
select is((select reviewed_at < now() - interval '105 minutes' from public.orders where id = '00000000-0000-0000-0000-00000000d512'),
  true, 'and the old review''s reviewed_at is kept as history');

-- d513: every proof covered by the rejection — the buyer owes a payment and a NEW proof
select is(
  (select public.reopen_expired_order('00000000-0000-0000-0000-00000000d513')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d513'::uuid, 'status', 'pending_payment'),
  'a proof the rejection covers does not return to the queue');

-- d514: never reviewed, a proof waiting — the queue is where it goes
select is(
  (select public.reopen_expired_order('00000000-0000-0000-0000-00000000d514')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d514'::uuid, 'status', 'proof_submitted'),
  'with no rejection at all, any proof counts');

-- A reopened order is not expired: the minute window is self-consistent
select throws_ok($$select public.reopen_expired_order('00000000-0000-0000-0000-00000000d511')$$, 'P0001',
  'order_not_expired', 'a reopened order cannot be reopened again');
set local role postgres;  -- the same private reader, for the total after all four reopens
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000d1a1')::text), '13',
  'all four reopens are back in committed (10 + 1 + 1 + 1)');
set local role authenticated;
select is((select count(*)::text from public.audit_log where action = 'order.reopened'), '4',
  'four reopens, four audit entries');
select is((select reviewed_by is null from public.orders where id = '00000000-0000-0000-0000-00000000d511'),
  true, 'reopen records nothing as a review on the order itself');

-- ---------------------------------------------------------------------------
-- Extend ignores stock on the sold event too, and the invariants hold
-- ---------------------------------------------------------------------------
select is(
  (select public.extend_order_hold('00000000-0000-0000-0000-00000000d5a0')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d5a0'::uuid, 'status', 'pending_payment'),
  'extend never re-checks the sale window, the type or the stock: the order already exists');

select is((select count(*)::text from public.tickets), current_setting('hd.tickets_before'),
  'no door issued a ticket: nothing was approved');
select is((select count(*)::text from public.email_log), current_setting('hd.email_before'),
  'and no door wrote an e-mail row (ORD-06 asks for none)');
select is((select count(*)::text from public.audit_log), '9',
  'the suite so far wrote 5 extends and 4 reopens, and nothing else (the last extend still to come)');

-- ---------------------------------------------------------------------------
-- The event's CURRENT hold_minutes: extend reads the setting, not a stored deadline (last,
-- because it mutates the event the reopens above still counted on)
-- ---------------------------------------------------------------------------
set local role postgres;  -- fixture surgery again, for the setting the last extend must read
update public.events set hold_minutes = 60 where id = '00000000-0000-0000-0000-00000000d201';
set local role authenticated;
select is(
  (select public.extend_order_hold('00000000-0000-0000-0000-00000000d502')),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000d502'::uuid, 'status', 'proof_submitted'),
  'a third extend under the changed setting still works');
select is((select expires_at between now() + interval '55 minutes' and now() + interval '65 minutes'
             from public.orders where id = '00000000-0000-0000-0000-00000000d502'),
  true, 'the new deadline is now + the CURRENT 60, not the 30 that was read before');

select finish();
rollback;
