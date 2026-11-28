-- Smart Entry: data retention (requirements NFR-07; tracker step 6.3; docs/legal/privacy.*.md §7).
--
-- WHY. The privacy policy promises that a buyer's data does not stay forever: payment proofs go
--   90 days after the event, the IP address an order was placed from goes with them, and what
--   identifies the buyer goes 24 months after the event. Until this migration nothing deleted
--   anything. "After the event" is counted from events.ends_at, whatever the event's status: a
--   cancelled event's data ages the same way.
--
-- WHAT THIS ADDS
--   * private.retention_window(what): the periods, in ONE place.
--       'proofs'        90 days   after the event ended   (NFR-07's own number)
--       'buyer_ip'      90 days   after the event ended
--       'order_data'    24 months after the event ended
--       'link_attempts' 90 days   after the attempt       (the "recover your orders" rate limit)
--     NFR-07 says "configurable": it is, here, for the whole platform. Not per organization.
--   * orders.anonymized_at: when the job removed the buyer from an order (null = not yet). It
--     makes the job idempotent and lets a page tell "deleted" from "never given".
--   * public.retention_due_proofs(limit) and public.retention_delete_proofs(ids): the two halves
--     of deleting a proof. A proof is a FILE in private storage and a ROW here, and SQL must not
--     delete storage files (removing the storage.objects row leaves the file itself behind).
--     So the server lists what is due, removes the files through the Storage API, and only then
--     asks for the rows to go (src/lib/data-retention.ts, POST /api/cron/retention). A file that
--     could not be removed keeps its row and is tried again on the next run.
--     retention_delete_proofs RE-CHECKS that each proof is due: it cannot be used to delete the
--     proof of a live order, whatever ids it is handed.
--   * public.apply_data_retention(): the part that is pure SQL, in one call. It clears buyer_ip
--     where due, deletes old link attempts, and anonymizes the orders of events that ended 24
--     months ago. Returns the three counts. Idempotent.
--   * The pg_cron schedule that calls it once a day ('smartentry-data-retention'), the same
--     wiring as the hold-expiry job (20261125120000_hold_expiry.sql). The proof FILES are not
--     on this schedule: they need the server (docs/ops/data-retention.md says how to run it).
--
-- WHAT "ANONYMIZED" MEANS, column by column. The order, its lines, its tickets and its scans
--   STAY: they are the organizer's sales and door history, and the reports count them. What
--   goes is who the buyer was.
--       orders.buyer_name        -> '—'
--       orders.buyer_email       -> 'deleted@smartentry.invalid'
--       orders.buyer_phone       -> '—'
--       orders.buyer_id_number   -> null
--       orders.buyer_ip          -> null
--       orders.reject_reason     -> null   (free text an organizer wrote; it may name the buyer)
--       order_items.holder_names -> '{}'
--       tickets.holder_name      -> '—'
--       tickets.void_reason      -> null   (free text, same reason)
--   The name and phone become a dash and not an empty string because the app's readers treat an
--   empty name as a broken row. The e-mail keeps the SHAPE of an address for the same reason,
--   under the reserved .invalid domain, which no mail server answers; the app's mail door
--   refuses to send to it (src/lib/mail/send.ts). src/lib/data-retention-sql.test.ts pins that
--   the app and this file spell these values the same way.
--   Not touched: audit_log and email_log (neither holds a buyer's name, e-mail or phone, by
--   their own design), order_link_claims (ids and times), scan_events (who SCANNED is staff).
--
-- WHAT THE JOB DOES NOT WRITE. No audit entry and no e-mail: like the hold-expiry job this is
--   the system's move, not a person's. The counts it returns land in cron.job_run_details and
--   in the answer of the server's endpoint.
--   orders.updated_at DOES move on the rows it changes (the table's own trigger): an old order
--   whose IP is cleared reads as updated that day.
--
-- SECURITY. security definer, set search_path = '', every name qualified. The callers are the
--   server (service_role, the secret-key client) and pg_cron (postgres); there is no auth.uid()
--   to check, and each function's own predicate is the whole of its authority. Revoked from
--   public, anon and authenticated; granted to service_role only.
--
-- Error messages: none of their own. Bad input (a null or huge limit, a null id list) is
--   clamped or treated as empty.

-- ---------------------------------------------------------------------------
-- The periods
-- ---------------------------------------------------------------------------

create function private.retention_window(p_what text) returns interval
language sql immutable set search_path = '' as $$
  select case p_what
    when 'proofs' then interval '90 days'
    when 'buyer_ip' then interval '90 days'
    when 'order_data' then interval '24 months'
    when 'link_attempts' then interval '90 days'
  end
$$;
revoke execute on function private.retention_window(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The mark
-- ---------------------------------------------------------------------------

alter table public.orders add column anonymized_at timestamptz;

-- ---------------------------------------------------------------------------
-- Payment proofs: list what is due, then delete the rows whose files are gone
-- ---------------------------------------------------------------------------

create function public.retention_due_proofs(p_limit integer default 200)
returns table (proof_id uuid, proof_path text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.storage_path
  from public.payment_proofs p
  join public.events e on e.id = p.event_id
  where e.ends_at <= now() - private.retention_window('proofs')
  order by p.uploaded_at, p.id
  limit least(greatest(coalesce(p_limit, 200), 1), 1000)
$$;
revoke execute on function public.retention_due_proofs(integer) from public, anon, authenticated;
grant execute on function public.retention_due_proofs(integer) to service_role;

create function public.retention_delete_proofs(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  -- The same predicate as the list above, read again: an id that is not due is left alone.
  delete from public.payment_proofs p
  using public.events e
  where p.id = any (coalesce(p_ids, '{}'::uuid[]))
    and e.id = p.event_id
    and e.ends_at <= now() - private.retention_window('proofs');
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke execute on function public.retention_delete_proofs(uuid[]) from public, anon, authenticated;
grant execute on function public.retention_delete_proofs(uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- The SQL-only part: IP addresses, link attempts, and the buyer of old orders
-- ---------------------------------------------------------------------------

create function public.apply_data_retention() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ips bigint;
  v_attempts bigint;
  v_orders uuid[];
begin
  update public.orders o
     set buyer_ip = null
    from public.events e
   where e.id = o.event_id
     and o.buyer_ip is not null
     and e.ends_at <= now() - private.retention_window('buyer_ip');
  get diagnostics v_ips = row_count;

  delete from public.order_link_attempts a
   where a.created_at <= now() - private.retention_window('link_attempts');
  get diagnostics v_attempts = row_count;

  -- The orders are marked first, in one statement, and the lines and tickets follow from the
  -- ids that statement returned: the three writes always cover the same orders.
  with done as (
    update public.orders o
       set buyer_name = '—',
           buyer_email = 'deleted@smartentry.invalid',
           buyer_phone = '—',
           buyer_id_number = null,
           buyer_ip = null,
           reject_reason = null,
           anonymized_at = now()
      from public.events e
     where e.id = o.event_id
       and o.anonymized_at is null
       and e.ends_at <= now() - private.retention_window('order_data')
    returning o.id
  )
  select coalesce(array_agg(id), '{}'::uuid[]) into v_orders from done;

  update public.order_items i
     set holder_names = '{}'
   where i.order_id = any (v_orders)
     and i.holder_names <> '{}';

  update public.tickets t
     set holder_name = '—',
         void_reason = null
   where t.order_id = any (v_orders);

  return jsonb_build_object(
    'ips_cleared', v_ips,
    'link_attempts_deleted', v_attempts,
    'orders_anonymized', cardinality(v_orders)
  );
end $$;
revoke execute on function public.apply_data_retention() from public, anon, authenticated;
grant execute on function public.apply_data_retention() to service_role;

-- ---------------------------------------------------------------------------
-- The schedule (pg_cron, as the hold-expiry job)
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron;

-- Once a day at 06:17 UTC: 03:17 in Asunción and São Paulo, when nobody is at a door. The job
-- name is fixed, so applying this again updates the schedule instead of adding a second one.
select cron.schedule(
  'smartentry-data-retention',
  '17 6 * * *',
  $$select public.apply_data_retention()$$
);
