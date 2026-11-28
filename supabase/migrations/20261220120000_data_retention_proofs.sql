-- Smart Entry: data retention, the proofs' door made safer (NFR-07; follows
-- 20261219120000_data_retention.sql, whose header is still the spec of everything not said here).
--
-- Three changes, two of them taken from an earlier build of this job that never reached main
-- (the remote branch smart-entry-pilot-readiness):
--
--   1. A PROOF UPLOADED AFTER THE EVENT KEEPS ITS FULL 90 DAYS. A proof was due 90 days after
--      the event ended, whenever it was uploaded. An organizer can reopen an order after the
--      event (a late transfer, a dispute), and a proof uploaded then would have been deleted at
--      the next run, days after it arrived. A proof is now due when BOTH the event's end and its
--      own upload are 90 days old. The list and the delete read the same rule
--      (private.proof_retention_due), so they cannot disagree.
--
--   2. THE LIST SAYS WHICH ORDER AND EVENT EACH FILE BELONGS TO, so the server can check that a
--      file's path sits in that order's own folder before it deletes the file
--      (src/lib/payment-proof.ts, isProofPath). A row whose path is not that shape is never
--      deleted and never has its file removed: it is counted and left for a person to look at.
--      The list also takes an OFFSET, so a run can step past such rows instead of meeting them
--      again at the head of every batch.
--
--   3. public.preview_data_retention(): how many rows a run WOULD touch, and nothing else. The
--      job's 24-month step cannot be undone, so there is a way to look before it runs. The
--      endpoint answers it on GET (src/app/api/cron/retention/route.ts).
--
-- retention_due_proofs changes what it returns, so it is dropped and created again; its grants
-- go with the drop and are given again below. Nothing else of the first migration changes: the
-- periods, apply_data_retention and the schedule are as they were.

-- ---------------------------------------------------------------------------
-- The one rule for "this proof is due"
-- ---------------------------------------------------------------------------

create function private.proof_retention_due(p_event_ends_at timestamptz, p_uploaded_at timestamptz)
returns boolean
language sql stable set search_path = '' as $$
  select greatest(p_event_ends_at, p_uploaded_at) <= now() - private.retention_window('proofs')
$$;
revoke execute on function private.proof_retention_due(timestamptz, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The list: the same order as before (oldest upload first), now with the order and the event
-- ---------------------------------------------------------------------------

drop function public.retention_due_proofs(integer);

create function public.retention_due_proofs(p_limit integer default 200, p_offset integer default 0)
returns table (proof_id uuid, proof_event uuid, proof_order uuid, proof_path text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.event_id, p.order_id, p.storage_path
  from public.payment_proofs p
  join public.events e on e.id = p.event_id
  where private.proof_retention_due(e.ends_at, p.uploaded_at)
  order by p.uploaded_at, p.id
  limit least(greatest(coalesce(p_limit, 200), 1), 1000)
  offset greatest(coalesce(p_offset, 0), 0)
$$;
revoke execute on function public.retention_due_proofs(integer, integer) from public, anon, authenticated;
grant execute on function public.retention_due_proofs(integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- The delete: the same door, reading the new rule
-- ---------------------------------------------------------------------------

create or replace function public.retention_delete_proofs(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  -- The same rule as the list, read again: an id that is not due is left alone.
  delete from public.payment_proofs p
  using public.events e
  where p.id = any (coalesce(p_ids, '{}'::uuid[]))
    and e.id = p.event_id
    and private.proof_retention_due(e.ends_at, p.uploaded_at);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- The preview: what a run would touch. It changes nothing.
-- ---------------------------------------------------------------------------

create function public.preview_data_retention() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'proofs_due', (
      select count(*)
      from public.payment_proofs p
      join public.events e on e.id = p.event_id
      where private.proof_retention_due(e.ends_at, p.uploaded_at)),
    'ips_to_clear', (
      select count(*)
      from public.orders o
      join public.events e on e.id = o.event_id
      where o.buyer_ip is not null
        and e.ends_at <= now() - private.retention_window('buyer_ip')),
    'link_attempts_to_delete', (
      select count(*)
      from public.order_link_attempts a
      where a.created_at <= now() - private.retention_window('link_attempts')),
    'orders_to_anonymize', (
      select count(*)
      from public.orders o
      join public.events e on e.id = o.event_id
      where o.anonymized_at is null
        and e.ends_at <= now() - private.retention_window('order_data'))
  )
$$;
revoke execute on function public.preview_data_retention() from public, anon, authenticated;
grant execute on function public.preview_data_retention() to service_role;
