-- Step 4.2: issue an RRPP code on joining or changing role, and attribute buyer orders.
-- Codes are scoped to the event's organization. Keep existing codes and membership history.
create function private.assign_rrpp_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'rrpp' and new.active and new.rrpp_code is null then
    loop
      new.rrpp_code := upper(encode(extensions.gen_random_bytes(8), 'hex'));
      exit when not exists (
        select 1 from public.memberships m
        where m.org_id = new.org_id and m.rrpp_code = new.rrpp_code
      );
    end loop;
  end if;
  return new;
end;
$$;

revoke execute on function private.assign_rrpp_code() from public, anon, authenticated;

create trigger memberships_assign_rrpp_code
before insert or update of role, active, rrpp_code on public.memberships
for each row execute function private.assign_rrpp_code();

-- Fire the same allocator for existing active RRPP memberships without codes.
update public.memberships set rrpp_code = null
where role = 'rrpp' and active and rrpp_code is null;

-- Preserve both existing call shapes through defaults. The core retains its stock, price,
-- visibility and buyer-limit rules. Its organization lock also serializes attribution against
-- audited role changes and removal. Invalid or inactive referral codes leave a normal sale.
drop function public.create_order(uuid, text, text, text, text, jsonb, text);

create function public.create_order(
  p_event uuid,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_buyer_ip text default null,
  p_rrpp_code text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_membership uuid;
  v_code text := upper(btrim(p_rrpp_code));
begin
  v_result := private.create_order_core(
    p_event, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number, p_items,
    p_buyer_ip, true
  );

  if v_code ~ '^[A-Z0-9]{4,16}$' then
    select m.id into v_membership
    from public.events e
    join public.memberships m on m.org_id = e.org_id
    where e.id = p_event and m.rrpp_code = v_code and m.role = 'rrpp' and m.active;

    if v_membership is not null then
      update public.orders set rrpp_membership_id = v_membership
      where id = (v_result ->> 'id')::uuid and event_id = p_event;
    end if;
  end if;

  return v_result;
end;
$$;

revoke execute on function public.create_order(uuid, text, text, text, text, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.create_order(uuid, text, text, text, text, jsonb, text, text) to service_role;

-- A manager or owner can reassign or clear referrals on orders in their own event.
create function public.reassign_order_rrpp(p_event uuid, p_order uuid, p_membership uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_previous uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select e.org_id into v_org from public.events e where e.id = p_event;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform 1 from public.organizations o where o.id = v_org for no key update;
  perform 1 from public.events e where e.id = p_event and e.org_id = v_org for no key update;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select o.rrpp_membership_id into v_previous from public.orders o
  where o.id = p_order and o.event_id = p_event for no key update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_membership is not null and not exists (
    select 1 from public.memberships m
    where m.id = p_membership and m.org_id = v_org and m.active and m.role = 'rrpp'
  ) then
    raise exception 'rrpp_not_available' using errcode = '22023';
  end if;
  if v_previous is not distinct from p_membership then
    return;
  end if;

  update public.orders set rrpp_membership_id = p_membership
  where id = p_order and event_id = p_event;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, p_event, 'order.rrpp_reassigned', 'order', p_order,
    jsonb_build_object('previous_membership_id', v_previous, 'membership_id', p_membership));
end;
$$;

revoke execute on function public.reassign_order_rrpp(uuid, uuid, uuid) from public, anon;
grant execute on function public.reassign_order_rrpp(uuid, uuid, uuid) to authenticated;
