-- Tests for the hold-expiry job (step 2.8 Part 1): public.expire_order_holds (its grants, the
-- three-status scan set with proof_submitted in it, the set-based flip's behavior, idempotence,
-- the stock release, the history it leaves alone), the rebuilt orders_expiry_idx predicate, and
-- the pg_cron schedule.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Orders are inserted DIRECTLY, as the postgres role: what leads an order into a status is other
-- steps' business, the job only consumes (status, expires_at). Slugs and addresses start with
-- 'pgtap-he-'. The committed count is read through private.ticket_type_committed (postgres may).
--
-- The scan set asserted here is the one in the header of
-- supabase/migrations/20261125120000_hold_expiry.sql (the spec of this part;
-- src/lib/order-holds-sql.test.ts pins the drift).
--
-- Not covered here (and why): the cron's timing (a scheduler's business; the schedule's EXISTENCE
-- is checked, its every-minute firing is the hand test's), and concurrency against a mid-flight
-- review (the UPDATE's own row locks are the database's guarantee, reasoned in the header).
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org h0. Event h1 (published). Ticket type t1 on h1, quantity 12, so committed math is visible.
--   Orders (all with a line on t1):
--   f01 pending_payment, hold elapsed, 2 entries   -> the job takes it (releases 2)
--   f02 pending_payment, hold alive,   1 entry     -> stays
--   f03 proof_submitted,  hold elapsed, 3 entries   -> the job takes it (the new edge; releases 3)
--   f04 proof_submitted,  hold alive,   1 entry     -> stays
--   f05 rejected,         hold elapsed, 1 entry     -> the job takes it (releases 1; history kept)
--   f06 rejected,         hold alive,   1 entry     -> stays
--   f07 approved,         hold elapsed, 1 entry     -> stays (approved never leaves by deadline)
--   f08 expired already,  hold elapsed               -> stays (idempotence)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000a000', 'HE Org', 'pgtap-he-org');

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status) values
  ('00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a000',
   'HE main', 'pgtap-he-main', now() + interval '2 days', now() + interval '3 days', 'published');

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-00000000a101', '00000000-0000-0000-0000-00000000a001', 'HE General', 1000, 12);

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000a201', 'authenticated', 'authenticated', 'reviewer@pgtap-he.dev');

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone,
                           status, total_minor, currency, expires_at, reviewed_by, reviewed_at, reject_reason) values
  ('00000000-0000-0000-0000-00000000a301', '00000000-0000-0000-0000-00000000a001', 'HEREF001', 'Ana', 'ana@he.dev', '0981 111 301', 'pending_payment', 2000, 'PYG', now() - interval '1 hour', null, null, null),
  ('00000000-0000-0000-0000-00000000a302', '00000000-0000-0000-0000-00000000a001', 'HEREF002', 'Bo', 'bo@he.dev', '0981 111 302', 'pending_payment', 1000, 'PYG', now() + interval '1 hour', null, null, null),
  ('00000000-0000-0000-0000-00000000a303', '00000000-0000-0000-0000-00000000a001', 'HEREF003', 'Cai', 'cai@he.dev', '0981 111 303', 'proof_submitted', 3000, 'PYG', now() - interval '1 hour', null, null, null),
  ('00000000-0000-0000-0000-00000000a304', '00000000-0000-0000-0000-00000000a001', 'HEREF004', 'De', 'de@he.dev', '0981 111 304', 'proof_submitted', 1000, 'PYG', now() + interval '1 hour', null, null, null),
  ('00000000-0000-0000-0000-00000000a305', '00000000-0000-0000-0000-00000000a001', 'HEREF005', 'Efe', 'efe@he.dev', '0981 111 305', 'rejected', 1000, 'PYG', now() - interval '1 hour', '00000000-0000-0000-0000-00000000a201', now() - interval '2 hours', 'no llegó la transferencia'),
  ('00000000-0000-0000-0000-00000000a306', '00000000-0000-0000-0000-00000000a001', 'HEREF006', 'Gus', 'gus@he.dev', '0981 111 306', 'rejected', 1000, 'PYG', now() + interval '1 hour', null, null, null),
  ('00000000-0000-0000-0000-00000000a307', '00000000-0000-0000-0000-00000000a001', 'HEREF007', 'Hila', 'hila@he.dev', '0981 111 307', 'approved', 1000, 'PYG', now() - interval '1 hour', '00000000-0000-0000-0000-00000000a201', now() - interval '2 hours', null),
  ('00000000-0000-0000-0000-00000000a308', '00000000-0000-0000-0000-00000000a001', 'HEREF008', 'Ivo', 'ivo@he.dev', '0981 111 308', 'expired', 1000, 'PYG', now() - interval '2 hours', null, null, null);

insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor) values
  ('00000000-0000-0000-0000-00000000a301', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 2, 1000),
  ('00000000-0000-0000-0000-00000000a302', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 1, 1000),
  ('00000000-0000-0000-0000-00000000a303', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 3, 1000),
  ('00000000-0000-0000-0000-00000000a304', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 1, 1000),
  ('00000000-0000-0000-0000-00000000a305', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 1, 1000),
  ('00000000-0000-0000-0000-00000000a306', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 1, 1000),
  ('00000000-0000-0000-0000-00000000a307', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 1, 1000),
  ('00000000-0000-0000-0000-00000000a308', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 1, 1000);

-- Committed before: pending 3 + proof 4 + rejected 2 + approved 1 = 10 of 12.
select is(private.ticket_type_committed('00000000-0000-0000-0000-00000000a101'::uuid), 10::bigint,
  'committed before: 3 pending + 4 submitted + 2 rejected + 1 approved entries');

-- The audit and e-mail counts before, so the job's silence is asserted, not assumed.
select set_config('he.audit_before', (select count(*)::text from public.audit_log), true);
select set_config('he.email_before', (select count(*)::text from public.email_log), true);

-- ---------------------------------------------------------------------------
-- Grants: only service_role may call it (the secret-key client or pg_cron)
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok(
  $$select public.expire_order_holds()$$,
  42501, null,
  'anon (a browser with the publishable key) cannot call expire_order_holds');
reset role;

set local role authenticated;
select throws_ok(
  $$select public.expire_order_holds()$$,
  42501, null,
  'authenticated (a signed-in organizer) cannot call expire_order_holds either');
reset role;

-- ---------------------------------------------------------------------------
-- The flip
-- ---------------------------------------------------------------------------
set local role service_role;
select is(public.expire_order_holds() ->> 'expired', '3',
  'the job flips exactly the three elapsed orders (pending, submitted, rejected)');

reset role;
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a301'::uuid), 'expired',
  'an elapsed pending_payment order is expired');
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a303'::uuid), 'expired',
  'an elapsed proof_submitted order is expired (the edge the diagram was missing)');
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a305'::uuid), 'expired',
  'an elapsed rejected order is expired');
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a302'::uuid), 'pending_payment',
  'a pending_payment order with the hold alive stays');
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a304'::uuid), 'proof_submitted',
  'a proof_submitted order with the hold alive stays');
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a306'::uuid), 'rejected',
  'a rejected order with the hold alive stays');
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a307'::uuid), 'approved',
  'an approved order never leaves by its deadline');
select is((select status from public.orders where id = '00000000-0000-0000-0000-00000000a308'::uuid), 'expired',
  'an already-expired order stays expired (nothing to redo)');

select is(private.ticket_type_committed('00000000-0000-0000-0000-00000000a101'::uuid), 4::bigint,
  'committed after: the three expired orders left the count (10 - 6 entries released, 4 remain)');

select is((select reject_reason from public.orders where id = '00000000-0000-0000-0000-00000000a305'::uuid),
  'no llegó la transferencia',
  'the rejection reason survives the flip (history for the buyer page)');
select is((select reviewed_at is not null from public.orders where id = '00000000-0000-0000-0000-00000000a305'::uuid), true,
  'the reviewed pair survives the flip (history)');

set local role service_role;
select is(public.expire_order_holds() ->> 'expired', '0',
  'the job is idempotent: a second call flips nothing');
reset role;

-- The job writes no audit row and no e-mail row (the header's decision).
select is((select count(*)::text from public.audit_log), current_setting('he.audit_before'),
  'the job writes no audit entry (a system move, not an organizer move)');
select is((select count(*)::text from public.email_log), current_setting('he.email_before'),
  'the job writes no e-mail log row and sends nothing');

-- ---------------------------------------------------------------------------
-- The index and the schedule (the drift the app-side pinner also reads)
-- ---------------------------------------------------------------------------
select ok(
  (select count(*) from pg_indexes
    where indexname = 'orders_expiry_idx' and schemaname = 'public'
      and indexdef like '%(expires_at)%'
      and indexdef like '%pending_payment%'
      and indexdef like '%proof_submitted%'
      and indexdef like '%rejected%') = 1,
  'orders_expiry_idx is partial over the three holding statuses');
select ok(
  (select count(*) from cron.job where jobname = 'smartentry-expire-order-holds') = 1
    and (select schedule from cron.job where jobname = 'smartentry-expire-order-holds') = '* * * * *',
  'the pg_cron schedule exists, every minute, under its fixed name');

select finish();
rollback;
