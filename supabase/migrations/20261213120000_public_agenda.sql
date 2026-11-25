-- Agenda visibility is separate from access to a shared event link.
create function public.get_public_agenda(
  p_date date default null,
  p_city text default null,
  p_category text default null,
  p_offset integer default 0
)
returns table (
  slug text,
  title text,
  cover_image_path text,
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text,
  venue_name text,
  city text,
  category text
)
language sql stable security definer set search_path = ''
as $$
  select e.slug, e.title, e.cover_image_path, e.starts_at, e.ends_at,
         e.timezone, e.venue_name, e.city, e.category
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.listed_publicly
    and e.status = 'published'
    and e.ends_at > statement_timestamp()
    and e.unlisted_by_admin_at is null
    and o.suspended_at is null
    and (p_city is null or lower(e.city) = lower(btrim(p_city)))
    and (p_category is null or lower(e.category) = lower(btrim(p_category)))
    and (p_date is null or case when private.timezone_ok(e.timezone)
          then (e.starts_at at time zone e.timezone)::date = p_date
        end)
  order by e.starts_at, e.slug
  limit 25 offset greatest(p_offset, 0);
$$;

create function public.set_event_agenda_listing(p_org uuid, p_event uuid, p_listed boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_event public.events%rowtype;
begin
  if not private.has_org_role(p_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into v_event
  from public.events
  where id = p_event and org_id = p_org
  for update;

  if not found or not private.has_org_role(p_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_listed is null then
    raise exception 'listing preference required' using errcode = '22023';
  end if;

  if v_event.status in ('ended', 'cancelled') then
    raise exception 'event locked' using errcode = '55000';
  end if;

  if v_event.listed_publicly = p_listed then
    return;
  end if;

  update public.events set listed_publicly = p_listed where id = v_event.id;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (auth.uid(), p_org, v_event.id, 'event.agenda_listing_updated', 'event', v_event.id,
          jsonb_build_object('listed_publicly', p_listed));
end;
$$;

revoke all on function public.get_public_agenda(date, text, text, integer) from public, anon, authenticated;
grant execute on function public.get_public_agenda(date, text, text, integer) to anon, authenticated;
revoke all on function public.set_event_agenda_listing(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_event_agenda_listing(uuid, uuid, boolean) to authenticated;
revoke update (listed_publicly) on public.events from authenticated;
