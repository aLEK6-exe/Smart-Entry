-- Phase 5.1: public directory projection and audited organizer opt-in.
create function public.list_public_agenda(
  p_date date default null,
  p_city text default null,
  p_category text default null,
  p_offset integer default 0,
  p_limit integer default 25
) returns table (
  slug text,
  title text,
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text,
  venue_name text,
  city text,
  category text,
  cover_image_path text
)
language sql stable security definer set search_path = '' as $$
  select e.slug, e.title, e.starts_at, e.ends_at, e.timezone, e.venue_name,
         e.city, e.category, e.cover_image_path
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.listed_publicly
    and e.status = 'published'
    and e.ends_at > now()
    and e.unlisted_by_admin_at is null
    and o.suspended_at is null
    and (nullif(btrim(p_city), '') is null or strpos(lower(e.city), lower(btrim(p_city))) > 0)
    and (nullif(btrim(p_category), '') is null or strpos(lower(e.category), lower(btrim(p_category))) > 0)
    and case
      when p_date is null then true
      when private.timezone_ok(e.timezone) then (e.starts_at at time zone e.timezone)::date = p_date
      else false
    end
  order by e.starts_at, e.slug
  limit least(greatest(coalesce(p_limit, 25), 1), 51)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke execute on function public.list_public_agenda(date, text, text, integer, integer) from public;
grant execute on function public.list_public_agenda(date, text, text, integer, integer) to anon, authenticated;

create function public.set_event_agenda_listing(p_org uuid, p_event uuid, p_listed boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event public.events%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not private.has_org_role(p_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_listed is null then
    raise exception 'listing_invalid' using errcode = '22023';
  end if;

  -- Match the lifecycle's lock order so a status change or team removal cannot race this write.
  perform 1 from public.organizations o where o.id = p_org for no key update;
  if not private.has_org_role(p_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event and e.org_id = p_org
  for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  if v_event.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;
  if p_listed = v_event.listed_publicly then
    return;
  end if;

  update public.events set listed_publicly = p_listed where id = v_event.id;
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, p_org, v_event.id, 'event.agenda_listing_updated', 'event', v_event.id,
          jsonb_build_object('changed', jsonb_build_array('listed_publicly')));
end $$;

revoke update (listed_publicly) on public.events from authenticated;
revoke execute on function public.set_event_agenda_listing(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_event_agenda_listing(uuid, uuid, boolean) to authenticated;
