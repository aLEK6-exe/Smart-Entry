-- Let a signed-in user ask only about their own platform role.
create function public.is_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_platform_admin();
$$;

create function public.set_platform_event_unlisted(
  p_org uuid, p_event uuid, p_unlisted boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_unlisted_at timestamptz;
begin
  if not private.is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_unlisted is null then
    raise exception 'moderation state required' using errcode = '22023';
  end if;

  select e.unlisted_by_admin_at into v_unlisted_at
  from public.events e
  where e.id = p_event and e.org_id = p_org
  for no key update;

  if not private.is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not found then
    raise exception 'event not found' using errcode = 'P0002';
  end if;
  if (v_unlisted_at is not null) = p_unlisted then
    return;
  end if;

  update public.events
  set unlisted_by_admin_at = case when p_unlisted then statement_timestamp() end
  where id = p_event;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id)
  values (auth.uid(), p_org, p_event,
          case when p_unlisted then 'event.unlisted' else 'event.relisted' end,
          'event', p_event);
end;
$$;

create function public.set_platform_org_suspended(p_org uuid, p_suspended boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_suspended_at timestamptz;
begin
  if not private.is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_suspended is null then
    raise exception 'moderation state required' using errcode = '22023';
  end if;

  -- Checkout uses the same organization lock and rechecks suspension under it.
  select o.suspended_at into v_suspended_at
  from public.organizations o
  where o.id = p_org
  for no key update;

  if not private.is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not found then
    raise exception 'organization not found' using errcode = 'P0002';
  end if;
  if (v_suspended_at is not null) = p_suspended then
    return;
  end if;

  update public.organizations
  set suspended_at = case when p_suspended then statement_timestamp() end
  where id = p_org;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id)
  values (auth.uid(), p_org,
          case when p_suspended then 'organization.suspended' else 'organization.reinstated' end,
          'organization', p_org);
end;
$$;

revoke all on function public.is_platform_admin() from public, anon, authenticated;
revoke all on function public.set_platform_event_unlisted(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.set_platform_org_suspended(uuid, boolean) from public, anon, authenticated;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.set_platform_event_unlisted(uuid, uuid, boolean) to authenticated;
grant execute on function public.set_platform_org_suspended(uuid, boolean) to authenticated;
