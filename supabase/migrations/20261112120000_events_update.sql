-- Smart Entry: editing events (requirements EVT-02, tracker step 1.9a Part B).
--
-- What this adds
--   * update_event(p_event, p_title, p_description, p_starts_at, p_ends_at, p_timezone, p_venue_name,
--     p_address, p_map_url, p_category, p_city): the checked, audited way to change what an organizer
--     types on the edit form. Same pattern as update_organization (1.7) and create_event (1.8): it checks
--     the caller's role itself, validates every value and writes the audit log. Returns nothing.
--     Everything is sent every time; there are no "leave it as it is" values.
--   * The browser loses its direct UPDATE grant on exactly those ten columns: title, description,
--     starts_at, ends_at, timezone, venue_name, address, map_url, category and city. slug, status,
--     listed_publicly, currency, cover_image_path and the settings keep theirs until steps 1.9c and 1.10.
--   * It reuses private.timezone_ok(text) from step 1.8.
--
-- The rules (docs/rls-strategy.md decision 8; src/lib/event-edit.ts mirrors them)
--   * Only an owner or a manager of THE EVENT'S organization can call it, as in the permission matrix.
--     Reviewers, door staff, RRPP, strangers, removed members and owners of a suspended organization are
--     refused. Platform admins are refused too: they go through the server with the secret key.
--   * Authority is checked before anything else and the event is read through this definer function, so
--     an unknown event answers "not allowed" just like a foreign one and nobody can probe event ids.
--   * Only draft, published and sales_closed events can be edited. ended, cancelled and any status this
--     migration does not know are refused (event_locked): it fails closed. This is checked right after
--     authority, so an event that cannot be edited at all outranks bad values.
--   * Values are trimmed with btrim(x, E' \t\r\n'), as create_event does, and a value that is empty after
--     trimming becomes null (not title: an empty title is title_invalid). Nothing else is cleaned here: a
--     CRLF sent straight to the database counts as two characters, and one-line-ness is the app's job.
--   * Limits, counted in characters (length()): title 2-140, description 5000, venue name 120, address
--     200, map link 500, category 60, city 80. Too long is refused, never cut short.
--   * Map link: at most 500 characters (checked FIRST, so a huge value never reaches the pattern), then
--     ^https://[^[:space:][:cntrl:]/?#@]+([/?#][^[:space:][:cntrl:]]*)?$ (a host, no user part, no spaces).
--     The scheme must be lower-case: the app lower-cases it, the database refuses "Https://".
--   * timezone: an exact name in pg_timezone_names (private.timezone_ok). EMPTY IS REFUSED here: on create
--     an empty timezone means the default, on edit it would silently move a published event.
--   * dates: both present and finite, and ends_at later than starts_at (equal is refused). No year-range
--     check and no future check, as in create_event.
--   * Every value that is SENT is checked, even when it equals the stored one: a value that was stored
--     before a rule existed gets noticed the next time somebody saves the form.
--   * The checks run in this order and the first problem is the one reported: not authenticated,
--     not allowed, event_locked, title, description, timezone, dates, venue name, address, map link
--     (too long, then invalid), category, city.
--
-- What changed, and the audit entry (action 'event.updated', entity 'event')
--   * Each cleaned value is compared with the stored one using IS DISTINCT FROM. When nothing differs
--     nothing is written: no UPDATE and no audit entry. (Padding or spaces alone never count as a change.)
--   * When something differs the function writes all ten columns (the trigger events_updated sets
--     updated_at) and ONE audit entry: event_id = entity_id = the event, org_id = its organization,
--     metadata = {"changed": [column names, in the order of the parameters]}. Names only, never
--     values: the log is append-only, so nothing written here can be erased.
--
-- Concurrency: the function locks the organization row (FOR NO KEY UPDATE, the lock create_event and the
-- team and settings functions take), then the event row (FOR NO KEY UPDATE, so a direct UPDATE of the
-- status, which the browser may still do, cannot slip in between the status check and the write) and
-- checks authority and status AGAIN: somebody removed, a suspension or a status change may have
-- committed while this call waited. Authority, status and the input are checked before the locks, so a
-- bad request never takes them.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapEventUpdateError):
--   not authenticated [28000] · not allowed [42501] · event_locked [55000]
--   title_invalid, description_too_long, timezone_invalid, dates_invalid, venue_name_too_long,
--   address_too_long, map_url_too_long, map_url_invalid, category_too_long, city_too_long [22023]
--   event_not_found [P0002]
-- event_not_found cannot normally be reached: a missing event fails the first authority check as
-- "not allowed". It is only left for the event disappearing between that check and the locks.

-- ---------------------------------------------------------------------------
-- update_event
-- ---------------------------------------------------------------------------
create function public.update_event(
  p_event uuid,
  p_title text,
  p_description text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_timezone text,
  p_venue_name text,
  p_address text,
  p_map_url text,
  p_category text,
  p_city text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_title text := btrim(p_title, E' \t\r\n');
  v_description text := nullif(btrim(p_description, E' \t\r\n'), '');
  v_venue_name text := nullif(btrim(p_venue_name, E' \t\r\n'), '');
  v_address text := nullif(btrim(p_address, E' \t\r\n'), '');
  v_map_url text := nullif(btrim(p_map_url, E' \t\r\n'), '');
  v_category text := nullif(btrim(p_category, E' \t\r\n'), '');
  v_city text := nullif(btrim(p_city, E' \t\r\n'), '');
  v_org uuid;
  v_status public.event_status;
  v_old public.events%rowtype;
  v_changed text[] := '{}';
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock. The event is read here, through
  -- this definer function, so an unknown event and a foreign one both answer "not allowed".
  select e.org_id, e.status into v_org, v_status from public.events e where e.id = p_event;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- An event that cannot be edited at all outranks bad values. Fails closed on an unknown status.
  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  if v_title is null or length(v_title) not between 2 and 140 then
    raise exception 'title_invalid' using errcode = '22023';
  end if;
  if length(v_description) > 5000 then
    raise exception 'description_too_long' using errcode = '22023';
  end if;
  if not private.timezone_ok(p_timezone) then
    raise exception 'timezone_invalid' using errcode = '22023';
  end if;
  if p_starts_at is null or p_ends_at is null
     or not isfinite(p_starts_at) or not isfinite(p_ends_at)
     or p_ends_at <= p_starts_at then
    raise exception 'dates_invalid' using errcode = '22023';
  end if;
  if length(v_venue_name) > 120 then
    raise exception 'venue_name_too_long' using errcode = '22023';
  end if;
  if length(v_address) > 200 then
    raise exception 'address_too_long' using errcode = '22023';
  end if;
  -- The length comes first, so a huge value never reaches the pattern.
  if length(v_map_url) > 500 then
    raise exception 'map_url_too_long' using errcode = '22023';
  end if;
  if v_map_url is not null
     and v_map_url !~ '^https://[^[:space:][:cntrl:]/?#@]+([/?#][^[:space:][:cntrl:]]*)?$' then
    raise exception 'map_url_invalid' using errcode = '22023';
  end if;
  if length(v_category) > 60 then
    raise exception 'category_too_long' using errcode = '22023';
  end if;
  if length(v_city) > 80 then
    raise exception 'city_too_long' using errcode = '22023';
  end if;

  -- One team, settings or event change at a time per organization, then the event row itself.
  perform 1 from public.organizations o where o.id = v_org for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  select * into v_old from public.events e where e.id = p_event for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  -- Authority and status again, now that the locks are ours (a removal, a suspension or a status change
  -- may have committed meanwhile). An event that changed organization fails closed as well.
  if v_old.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_old.status is null or v_old.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- What changed, in the order of the parameters.
  if v_title is distinct from v_old.title then
    v_changed := array_append(v_changed, 'title');
  end if;
  if v_description is distinct from v_old.description then
    v_changed := array_append(v_changed, 'description');
  end if;
  if p_starts_at is distinct from v_old.starts_at then
    v_changed := array_append(v_changed, 'starts_at');
  end if;
  if p_ends_at is distinct from v_old.ends_at then
    v_changed := array_append(v_changed, 'ends_at');
  end if;
  if p_timezone is distinct from v_old.timezone then
    v_changed := array_append(v_changed, 'timezone');
  end if;
  if v_venue_name is distinct from v_old.venue_name then
    v_changed := array_append(v_changed, 'venue_name');
  end if;
  if v_address is distinct from v_old.address then
    v_changed := array_append(v_changed, 'address');
  end if;
  if v_map_url is distinct from v_old.map_url then
    v_changed := array_append(v_changed, 'map_url');
  end if;
  if v_category is distinct from v_old.category then
    v_changed := array_append(v_changed, 'category');
  end if;
  if v_city is distinct from v_old.city then
    v_changed := array_append(v_changed, 'city');
  end if;

  -- Nothing differs: no write, no audit entry.
  if cardinality(v_changed) = 0 then
    return;
  end if;

  update public.events e
     set title = v_title,
         description = v_description,
         starts_at = p_starts_at,
         ends_at = p_ends_at,
         timezone = p_timezone,
         venue_name = v_venue_name,
         address = v_address,
         map_url = v_map_url,
         category = v_category,
         city = v_city
   where e.id = p_event;

  -- Field names only, never values: the log is append-only, so nothing written here can be erased.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, p_event, 'event.updated', 'event', p_event,
          jsonb_build_object('changed', to_jsonb(v_changed)));
end $$;

revoke execute on function public.update_event(uuid, text, text, timestamptz, timestamptz, text, text, text, text, text, text) from public, anon;
grant execute on function public.update_event(uuid, text, text, timestamptz, timestamptz, text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Close the plain-table path for the edit form's fields. From now on the browser can read events but
-- can only change these ten columns through update_event. slug, status, listed_publicly, currency,
-- cover_image_path and the settings keep their direct UPDATE grant (and the policy that goes with it)
-- until steps 1.9c and 1.10 deal with them. The trigger events_updated keeps setting updated_at.
-- ---------------------------------------------------------------------------
revoke update (title, description, starts_at, ends_at, timezone, venue_name, address, map_url, category, city)
  on public.events from authenticated;
