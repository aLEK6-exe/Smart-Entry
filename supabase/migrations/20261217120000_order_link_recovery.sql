-- Step 6.1. The public "resend my tickets" form used to read email_log and then send.
-- Two requests could both see no recent send and both mail the buyer. A send that
-- reached the inbox and then failed to write the log left no row, so the next
-- request was allowed too.
--
-- allow_order_link_attempt records one try per address and refuses the sixth
-- inside ten minutes. A missing address (the local stack, no proxy) is not
-- counted. claim_order_link_sends then locks each order and writes a claim
-- before the app sends. A claim holds the ten-minute window until a later
-- order_links row says the send failed or was skipped. A 'sent' row holds it
-- on its own, including when the log write is the only thing that failed
-- after a claim that was never released.

create table public.order_link_attempts (
  id bigint generated always as identity primary key,
  buyer_ip text not null,
  created_at timestamptz not null default now()
);
create index order_link_attempts_ip_idx on public.order_link_attempts (buyer_ip, created_at desc);
alter table public.order_link_attempts enable row level security;
revoke all on public.order_link_attempts from public, anon, authenticated;

create table public.order_link_claims (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  claimed_at timestamptz not null default now()
);
create index order_link_claims_order_idx on public.order_link_claims (order_id, claimed_at desc);
alter table public.order_link_claims enable row level security;
revoke all on public.order_link_claims from public, anon, authenticated;

create function public.allow_order_link_attempt(p_buyer_ip text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_ip text;
  v_count integer;
begin
  if p_buyer_ip is null then
    return true;
  end if;
  v_ip := btrim(p_buyer_ip);
  if length(v_ip) not between 1 and 64 then
    return false;
  end if;
  -- One address at a time, so two requests cannot both read "4" and both become the fifth.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_ip, 0));
  insert into public.order_link_attempts (buyer_ip) values (v_ip);
  select count(*) into v_count
    from public.order_link_attempts a
   where a.buyer_ip = v_ip
     and a.created_at >= pg_catalog.now() - interval '10 minutes';
  return v_count <= 5;
end $$;

revoke execute on function public.allow_order_link_attempt(text) from public, anon, authenticated;
grant execute on function public.allow_order_link_attempt(text) to service_role;

create function public.claim_order_link_sends(p_orders uuid[])
returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_claimed uuid[] := '{}';
begin
  -- The form looks up at most 10 orders. More than that is not a request this door serves.
  if p_orders is null or cardinality(p_orders) = 0 or cardinality(p_orders) > 10 then
    return '{}';
  end if;

  for v_order in
    select distinct u.id
      from pg_catalog.unnest(p_orders) as u(id)
     where u.id is not null
     order by u.id
  loop
    perform 1 from public.orders o where o.id = v_order for update;
    if not found then
      continue;
    end if;

    if exists (
      select 1
        from public.email_log l
       where l.order_id = v_order
         and l.type = 'order_links'
         and l.status = 'sent'
         and l.created_at >= pg_catalog.now() - interval '10 minutes'
    ) or exists (
      select 1
        from public.order_link_claims c
       where c.order_id = v_order
         and c.claimed_at >= pg_catalog.now() - interval '10 minutes'
         and not exists (
           select 1
             from public.email_log l
            where l.order_id = v_order
              and l.type = 'order_links'
              and l.status in ('failed', 'skipped')
              and l.created_at > c.claimed_at
         )
    ) then
      continue;
    end if;

    insert into public.order_link_claims (order_id) values (v_order);
    v_claimed := v_claimed || v_order;
  end loop;

  return v_claimed;
end $$;

revoke execute on function public.claim_order_link_sends(uuid[]) from public, anon, authenticated;
grant execute on function public.claim_order_link_sends(uuid[]) to service_role;
