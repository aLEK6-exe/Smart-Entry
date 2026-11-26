-- Step 4.4. A commission records the approved order, credited membership and rule in effect
-- when approval committed. Updating a rule or correcting sales attribution does not rewrite it.
create table private.rrpp_commissions (
  order_id uuid primary key,
  event_id uuid not null,
  membership_id uuid not null references public.memberships (id),
  promoter_code text not null,
  approved_at timestamptz not null,
  entries integer not null check (entries > 0),
  currency text not null,
  commission_minor numeric(30, 0) not null check (commission_minor >= 0),
  rule jsonb not null,
  foreign key (order_id, event_id) references public.orders (id, event_id) on delete cascade
);

create index rrpp_commissions_event_order_idx on private.rrpp_commissions (event_id, order_id);
create index rrpp_commissions_membership_idx on private.rrpp_commissions (membership_id);
alter table private.rrpp_commissions enable row level security;
revoke all on private.rrpp_commissions from public, anon, authenticated;

create function public.set_rrpp_commission_rule(
  p_membership uuid, p_kind text, p_value bigint, p_currency text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_previous jsonb;
  v_rule jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select m.org_id into v_org from public.memberships m where m.id = p_membership;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform 1 from public.organizations o where o.id = v_org for no key update;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select m.commission_rule into v_previous from public.memberships m
  where m.id = p_membership and m.org_id = v_org and m.active and m.role = 'rrpp'
  for no key update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_kind is null and p_value is null and p_currency is null then
    v_rule := null;
  elsif p_kind = 'fixed' and p_value between 0 and 1000000000000 and p_currency ~ '^[A-Z]{3}$' then
    v_rule := jsonb_build_object('kind', 'fixed', 'value', p_value, 'currency', p_currency);
  elsif p_kind = 'percentage' and p_value between 0 and 10000 and p_currency is null then
    v_rule := jsonb_build_object('kind', 'percentage', 'value', p_value);
  else
    raise exception 'commission_rule_invalid' using errcode = '22023';
  end if;

  if v_previous is distinct from v_rule then
    update public.memberships set commission_rule = v_rule where id = p_membership;
    insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
    values (v_user, v_org, 'membership.rrpp_commission_changed', 'membership', p_membership,
      jsonb_build_object('from', v_previous, 'to', v_rule));
  end if;
end;
$$;

revoke execute on function public.set_rrpp_commission_rule(uuid, text, bigint, text) from public, anon;
grant execute on function public.set_rrpp_commission_rule(uuid, text, bigint, text) to authenticated;

create function private.record_rrpp_commission() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_rule jsonb;
  v_code text;
  v_entries integer;
  v_value numeric;
  v_amount numeric;
begin
  if new.rrpp_membership_id is null or new.source = 'comp' then
    return new;
  end if;

  -- Lock the membership after the order so a concurrent rule change is read either before or
  -- after its commit. Reassignment already serializes on the order row.
  select m.commission_rule, m.rrpp_code into v_rule, v_code
  from public.memberships m
  join public.events e on e.org_id = m.org_id
  -- Deactivation blocks new referrals and statement access. Existing attributions still count.
  where e.id = new.event_id and m.id = new.rrpp_membership_id and m.role = 'rrpp'
  for share of m;
  if not found or v_code is null or jsonb_typeof(v_rule -> 'value') is distinct from 'number' then
    return new;
  end if;

  v_value := (v_rule ->> 'value')::numeric;
  if trunc(v_value) <> v_value then
    return new;
  end if;

  select sum(i.quantity)::integer into v_entries
  from public.order_items i where i.order_id = new.id and i.event_id = new.event_id;
  if v_entries is null or v_entries <= 0 then
    return new;
  end if;

  if v_rule ->> 'kind' = 'fixed' and v_rule ->> 'currency' = new.currency
     and v_value between 0 and 1000000000000 then
    v_amount := v_value * v_entries;
  elsif v_rule ->> 'kind' = 'percentage' and v_value between 0 and 10000
        and not (v_rule ? 'currency') then
    v_amount := round(new.total_minor::numeric * v_value / 10000);
  else
    return new;
  end if;

  insert into private.rrpp_commissions (order_id, event_id, membership_id, promoter_code,
    approved_at, entries, currency, commission_minor, rule)
  values (new.id, new.event_id, new.rrpp_membership_id, v_code, coalesce(new.reviewed_at, now()),
    v_entries, new.currency, v_amount, v_rule)
  on conflict (order_id) do nothing;

  return new;
end;
$$;

revoke execute on function private.record_rrpp_commission() from public, anon, authenticated;
create trigger orders_record_rrpp_commission
after update of status on public.orders
for each row
when (new.status = 'approved' and old.status is distinct from new.status)
execute function private.record_rrpp_commission();

create function public.rrpp_commission_statement(p_event uuid, p_after_order uuid default null)
returns table (
  order_id uuid, order_reference text, approved_at timestamptz, entries integer,
  currency text, commission_minor text, promoter_code text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_manage boolean;
  v_member uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  v_manage := private.has_event_role(p_event, array['owner', 'manager']);
  if not v_manage then
    select m.id into v_member
    from public.events e
    join public.organizations org on org.id = e.org_id
    join public.memberships m on m.org_id = e.org_id
    where e.id = p_event and e.status <> 'draft' and org.suspended_at is null
      and m.user_id = v_user and m.active and m.role = 'rrpp';

    if not found then
      raise exception 'not allowed' using errcode = '42501';
    end if;
  end if;

  return query
    select c.order_id, o.reference, c.approved_at, c.entries, c.currency, c.commission_minor::text,
      c.promoter_code
    from private.rrpp_commissions c
    join public.orders o on o.id = c.order_id and o.event_id = c.event_id
    where c.event_id = p_event and o.status = 'approved'
      and (v_manage or c.membership_id = v_member)
      and (p_after_order is null or c.order_id > p_after_order)
    order by c.order_id
    limit 500;
end;
$$;

revoke execute on function public.rrpp_commission_statement(uuid, uuid) from public, anon;
grant execute on function public.rrpp_commission_statement(uuid, uuid) to authenticated;
