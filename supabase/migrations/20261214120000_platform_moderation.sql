-- Step 5.3: use the signed-in platform administrator and keep moderation in the audit trail.
create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_platform_admin()
$$;

revoke execute on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

create function private.require_platform_moderator() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
begin
  -- Serialize the operation with removal of this administrator.
  perform 1 from public.platform_admins a where a.user_id = v_actor for key share;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return v_actor;
end $$;

revoke execute on function private.require_platform_moderator() from public, anon, authenticated;

create function public.moderate_event_listing(p_org uuid, p_event uuid, p_unlisted boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_platform_moderator();
begin
  if p_unlisted is null then
    raise exception 'moderation_invalid' using errcode = '22023';
  end if;

  -- Same organization-then-event lock order as the organizer listing action.
  perform 1 from public.organizations o where o.id = p_org for no key update;
  perform 1 from public.events e where e.id = p_event and e.org_id = p_org for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  update public.events
  set unlisted_by_admin_at = case when p_unlisted then now() end
  where id = p_event and (unlisted_by_admin_at is not null) is distinct from p_unlisted;
  if not found then
    return;
  end if;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id)
  values (v_actor, p_org, p_event,
    case when p_unlisted then 'event.unlisted_by_admin' else 'event.listing_restored' end,
    'event', p_event);
end $$;

create function public.moderate_organization(p_org uuid, p_suspended boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_platform_moderator();
begin
  if p_suspended is null then
    raise exception 'moderation_invalid' using errcode = '22023';
  end if;

  perform 1 from public.organizations o where o.id = p_org for no key update;
  if not found then
    raise exception 'org_not_found' using errcode = 'P0002';
  end if;

  update public.organizations
  set suspended_at = case when p_suspended then now() end
  where id = p_org and (suspended_at is not null) is distinct from p_suspended;
  if not found then
    return;
  end if;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id)
  values (v_actor, p_org,
    case when p_suspended then 'organization.suspended' else 'organization.reinstated' end,
    'organization', p_org);
end $$;

revoke execute on function public.moderate_event_listing(uuid, uuid, boolean) from public, anon;
revoke execute on function public.moderate_organization(uuid, boolean) from public, anon;
grant execute on function public.moderate_event_listing(uuid, uuid, boolean) to authenticated;
grant execute on function public.moderate_organization(uuid, boolean) to authenticated;
