create index orders_recovery_email_idx on public.orders (buyer_email, created_at desc, id desc);

-- A lease is recorded before contacting the mail provider. Successful and interrupted attempts
-- keep the lease through expiry, even when writing the delivery log fails.
create table private.order_link_claims (
  order_id uuid primary key references public.orders (id) on delete cascade,
  token uuid not null,
  expires_at timestamptz not null
);
create index order_link_claims_token_idx on private.order_link_claims (token);

create function public.claim_order_link_delivery(p_email text, p_token uuid)
returns table (order_id uuid, reference text, event_title text)
language sql security definer set search_path = ''
as $$
  with recent_orders as materialized (
    select o.id, o.reference, o.event_id, o.created_at
    from public.orders o
    where o.buyer_email = lower(btrim(p_email)) and p_token is not null
    order by o.created_at desc, o.id desc
    limit 10
  ), claimed as (
    insert into private.order_link_claims as existing (order_id, token, expires_at)
    select o.id, p_token, statement_timestamp() + interval '10 minutes'
    from recent_orders o
    where not exists (
      select 1
      from public.email_log l
      where l.order_id = o.id
        and l.type = 'order_links'
        and l.status = 'sent'
        and l.created_at >= statement_timestamp() - interval '10 minutes'
    )
    -- Concurrent claims acquire locks in the same order. The conflict check uses the current row,
    -- even if the lease was recorded after this statement's visibility snapshot.
    order by o.id
    on conflict (order_id) do update
    set token = excluded.token, expires_at = excluded.expires_at
    where existing.expires_at <= statement_timestamp()
    returning existing.order_id
  )
  select o.id, o.reference, e.title
  from recent_orders o
  join claimed c on c.order_id = o.id
  join public.events e on e.id = o.event_id
  order by o.created_at desc, o.id desc;
$$;

create function public.release_order_link_delivery(p_token uuid)
returns void
language sql security definer set search_path = ''
as $$
  delete from private.order_link_claims where token = p_token;
$$;

revoke all on function public.claim_order_link_delivery(text, uuid) from public, anon, authenticated;
revoke all on function public.release_order_link_delivery(uuid) from public, anon, authenticated;
grant execute on function public.claim_order_link_delivery(text, uuid) to service_role;
grant execute on function public.release_order_link_delivery(uuid) to service_role;
