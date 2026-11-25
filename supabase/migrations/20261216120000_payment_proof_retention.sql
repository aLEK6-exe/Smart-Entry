-- Keeping the proof row until Storage confirms removal makes interrupted runs retryable.
alter table public.payment_proofs add column retention_queued_at timestamptz;

create function public.payment_proof_retention_batch(p_days integer, p_apply boolean)
returns table (proof_id uuid, event_id uuid, order_id uuid, storage_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_cutoff timestamptz;
begin
  if p_days is null or p_days < 0 or p_days > 36500 or p_apply is null then
    raise exception 'invalid retention settings' using errcode = '22023';
  end if;

  -- Preserve the configured period for proofs uploaded after the event.
  v_cutoff := statement_timestamp() - make_interval(days => p_days);

  return query
  with candidates as materialized (
    select p.id, p.event_id, p.order_id, p.storage_path
    from public.payment_proofs p
    join public.events e on e.id = p.event_id
    where p.retention_queued_at is not null
       or (e.ends_at <= v_cutoff and p.uploaded_at <= v_cutoff)
    order by (p.retention_queued_at is null), p.uploaded_at, p.id
    limit 50
    for no key update of e, p skip locked
  ), queued as (
    update public.payment_proofs p
    set retention_queued_at = statement_timestamp()
    from candidates c
    where p_apply and p.id = c.id and p.retention_queued_at is null
    returning p.id
  )
  select c.id, c.event_id, c.order_id, c.storage_path from candidates c;
end;
$$;

create function public.finish_payment_proof_retention(p_proofs uuid[])
returns integer
language sql security definer set search_path = ''
as $$
  with removed as (
    delete from public.payment_proofs p
    where p.id = any(p_proofs) and p.retention_queued_at is not null
    returning p.id
  )
  select count(*)::integer from removed;
$$;

revoke all on function public.payment_proof_retention_batch(integer, boolean) from public, anon, authenticated;
revoke all on function public.finish_payment_proof_retention(uuid[]) from public, anon, authenticated;
grant execute on function public.payment_proof_retention_batch(integer, boolean) to service_role;
grant execute on function public.finish_payment_proof_retention(uuid[]) to service_role;
