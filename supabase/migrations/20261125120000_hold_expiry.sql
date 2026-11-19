-- Smart Entry: the hold-expiry job (requirements ORD-06, EVT-05; tracker step 2.8 Part 1).
--
-- WHAT THIS ADDS
--   * public.expire_order_holds(): the job's one door. NO parameters — it takes every order whose
--     hold has elapsed, flips it to 'expired' (which stops counting in
--     private.ticket_type_committed, releasing the reserved stock exactly the way create_order's
--     header promised: "the hold ends when 2.8's job moves the order to expired"), and returns
--     {'expired': n} so a cron log or a hand test can say what happened. Idempotent by
--     construction: an expired order is no longer in the scan set, so a second call flips nothing.
--   * The pg_cron schedule that calls it every minute, under a fixed job name
--     ('smartentry-expire-order-holds'), scheduled BY THIS MIGRATION — the architecture's
--     "Supabase cron" arm: nothing in the app, the same wiring locally and hosted, and the hand
--     test can call the function directly when a minute is too slow to wait. cron.schedule with
--     an existing job name updates the job, so re-applying is safe.
--   * orders_expiry_idx, REBUILT: schema v0 wrote it over (pending_payment, rejected); it now
--     covers all THREE holding statuses (see the first decision below). The job's scan set and
--     the index are the same set, so the every-minute call is one cheap indexed scan.
--
-- THE THREE STATUSES, and why proof_submitted joined them: 2.5's consistency rule — "the queue,
--   the proof RPC and the review cannot disagree about an order the buyer's page still counts
--   down" — refuses an elapsed hold at EVERY door: attach_payment_proof answers hold_expired,
--   approve_order and reject_order answer hold_expired. A proof_submitted order past its hold can
--   therefore be neither approved, nor rejected, nor re-uploaded, nor left alone (it would hold
--   its stock forever). The job is the only honest exit, so the job takes it. The requirements'
--   state diagram gains the missing edge proof_submitted -> expired with this step; the diagram
--   was written before 2.5 made the review refuse an elapsed hold, and the two never agreed.
--
-- THE FLIP IS ONE SET-BASED UPDATE, on purpose (no loop, no per-row function calls):
--   update ... where status in (the three) and expires_at <= now()
--   Each row is locked by the UPDATE itself, the same row attach_payment_proof, approve_order and
--   reject_order take. A review that is mid-flight holds the lock: the job waits, the review
--   commits (it refused the elapsed hold, so the row it leaves is not one the job wanted — or the
--   hold was still alive and the row became approved, which left the scan set by its status
--   alone), and the job's own WHERE re-reads the row under the lock and skips it. A review that
--   arrives after the flip reads status 'expired' and answers order_not_reviewable. Nobody can
--   land between the two.
--
-- WHAT THE JOB DELIBERATELY DOES NOT WRITE
--   * No audit entry: the audit log is for the organizer's own moves (the 2.5 header's words);
--     this is the system's, the way reviewed_by is the reviewer's and nobody else's.
--   * No email row and no e-mail: ORD-06 asks for none (the buyer learns from the order page,
--     which shows Vencido; the organizer who wants the buyer told can reopen or reject with a
--     reason). ORD-07's reminder BEFORE expiry is a later, separate S-priority door.
--   * No reviewed_at, no reject_reason clearing: both are history, and the buyer's page reads
--     them (an order that expired while rejected still shows why it was rejected).
--
-- SECURITY. security definer, set search_path = '', every name qualified — the log_email
--   precedent: the caller is the server (service_role, the secret-key client) or pg_cron itself
--   (postgres), there is no auth.uid() to check, and the function's own predicate is the whole
--   of its authority. Revoked from public, anon and authenticated; granted to service_role only.
--
-- Error messages: none. The function cannot fail on its own inputs — it has none; a failure is
--   the database's, and the cron log is where it lands.

-- ---------------------------------------------------------------------------
-- The scan set, as an index first (the job's WHERE and the index predicate are the same set)
-- ---------------------------------------------------------------------------

drop index public.orders_expiry_idx;
-- Schema v0 wrote this over (pending_payment, rejected); proof_submitted joins them (the header's
-- first decision). Still partial: approved, expired and voided left the hold's world, and an
-- index over every order ever placed would grow forever for nothing.
create index orders_expiry_idx on public.orders (expires_at)
  where status in ('pending_payment', 'proof_submitted', 'rejected');

-- ---------------------------------------------------------------------------
-- The job's door
-- ---------------------------------------------------------------------------

create function public.expire_order_holds() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_count bigint;
begin
  update public.orders
     set status = 'expired'
   where status in ('pending_payment', 'proof_submitted', 'rejected')
     and expires_at <= now();
  get diagnostics v_count = row_count;
  return jsonb_build_object('expired', v_count);
end $$;

revoke execute on function public.expire_order_holds() from public, anon, authenticated;
grant execute on function public.expire_order_holds() to service_role;

-- ---------------------------------------------------------------------------
-- The schedule (pg_cron; available in the local image and on hosted Supabase)
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron;

-- Every minute: the queue's countdown and every door's refusal already treat an elapsed hold as
-- gone, so the status column's lag is at most one minute — the window the plan wrote down (an
-- order elapsed-but-unflipped refuses extend with hold_expired and reopen with not-expired, and
-- heals when the next tick lands). The job name is fixed so a re-run of this migration updates
-- the schedule instead of duplicating it.
select cron.schedule(
  'smartentry-expire-order-holds',
  '* * * * *',
  $$select public.expire_order_holds()$$
);
