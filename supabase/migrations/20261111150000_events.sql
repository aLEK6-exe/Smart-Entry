-- Smart Entry: creating events (roadmap Phase 1, requirements EVT-01 and EVT-03, tracker step 1.8 Part B).
--
-- What this adds
--   * create_event(p_org, p_title, p_slug, p_starts_at, p_ends_at, p_timezone, p_currency): the checked,
--     audited way to create an event. Same pattern as update_organization (1.7): it checks the caller's
--     role itself, validates every value, and writes the audit log.
--   * private.timezone_ok(text): true when the text is exactly a name in pg_timezone_names. Kept as its
--     own function because step 1.9 (editing an event's timezone) needs the same rule, like
--     private.bank_details_shape_ok in 1.7.
--   * The browser loses its direct INSERT grant on events. Without that, a manager could insert an
--     event that is already 'published' (or listed in the public agenda) and skip step 1.10, and
--     "every event starts as a draft and is audited" would only be true for people who use the function.
--     UPDATE and DELETE keep their grants for now; steps 1.9 and 1.10 deal with them.
--
-- The rules (docs/rls-strategy.md decision 7; src/lib/events.ts mirrors them)
--   * Only an owner or a manager of the organization can call it, as in the permission matrix.
--     Reviewers, door staff, RRPP, strangers, removed members and owners of a suspended organization are
--     refused. Platform admins are refused too: the matrix lets them create events, but they do it
--     through the server with the secret key (which does not use this function), as with
--     update_organization.
--   * Authority is checked before anything else, so an unknown organization answers "not allowed" just
--     like a foreign one, and nobody can probe which organization ids exist.
--   * The new event is always status = 'draft', listed_publicly = false and created_by = the caller.
--     None of these can be chosen: they are not parameters.
--   * The currency is always passed in. The column's own default is PYG, not the organization's default
--     currency, so the app sends the one it wants.
--   * title: 2 to 140 characters after trimming (the trimmed value is stored).
--   * slug: ^[a-z0-9]+(-[a-z0-9]+)*$ and 3 to 60 characters. NOT normalised here (no trimming, no
--     lower-casing): the app does that, and this checks what it is given. The table's own check allows up
--     to 80 characters; 60 is a choice (the link gets pasted into WhatsApp), so it lives in this function.
--   * timezone: an exact name in pg_timezone_names (case and spaces matter). The column has no check at
--     all, and a bad name would break every date calculation later. The list is a little wider than the
--     app's: names without an area, such as 'EST', are in it, and the app refuses them before they get
--     here. Offsets such as '+03:00' are not in it.
--   * dates: both present and finite, and ends_at later than starts_at (equal is refused, like the
--     table's own check). There is NO year-range check here (the app has one) and NO check that the start
--     is in the future: a draft may start in the past, and step 1.10 is what refuses to publish an event
--     that has already ended.
--   * currency: exactly ^[A-Z]{3}$. NOT normalised: the column is char(3), which pads short values
--     ('US' becomes 'US '), so the check has to be on the text that is passed in.
--   * The checks run in this order, and the first problem is the one reported: title, slug, timezone,
--     dates, currency.
--   * The slug is unique across ALL organizations, because the public address is /e/{slug}. The unique
--     index is the real referee: its violation is turned into slug_taken. There is no "is it free?"
--     query first, which could race with another creation anyway.
--
-- Audit entry (action 'event.created', entity 'event')
--   event_id = the new event, entity_id = the new event, metadata = {"event_id": ..., "slug": ...}.
--   The event id and the short address only: no title, dates or currency. The log is append-only, so
--   nothing written here can be erased, and the event row itself holds everything else.
--
-- Concurrency: the function locks the organization row (FOR NO KEY UPDATE, the same lock the team and
-- settings functions take) and checks authority AGAIN after taking it, so a manager who was removed, or
-- an organization that was suspended, while this call waited for the lock is refused. Authority is
-- checked before the lock (an outsider cannot hold up a team's changes) and the input is checked before
-- it too (a bad request does not take the lock at all).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapEventError):
--   not authenticated [28000] · not allowed [42501] · organization_not_found [P0002]
--   title_invalid, slug_invalid, timezone_invalid, dates_invalid, currency_invalid [22023]
--   slug_taken [23505]
-- organization_not_found cannot normally be reached: a missing organization fails the first authority
-- check as "not allowed". It is only left for the case where the row disappears between that check and
-- the lock.

-- ---------------------------------------------------------------------------
-- private.timezone_ok: true when the text is exactly a timezone name this database knows.
--   * Exact means exact: 'america/asuncion' and ' America/Asuncion' are false.
--   * null and '' are false.
--   * Not security definer on purpose: pg_timezone_names is readable by everyone and this needs no
--     extra rights. STABLE, not IMMUTABLE: the list comes from the server's timezone database.
-- ---------------------------------------------------------------------------
create function private.timezone_ok(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select p_name is not null
     and exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_name)
$$;

-- ---------------------------------------------------------------------------
-- create_event
-- ---------------------------------------------------------------------------
create function public.create_event(
  p_org uuid,
  p_title text,
  p_slug text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_timezone text,
  p_currency text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_title text := btrim(p_title, E' \t\r\n');
  v_id uuid;
  v_constraint text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock.
  if p_org is null or not private.has_org_role(p_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if v_title is null or length(v_title) not between 2 and 140 then
    raise exception 'title_invalid' using errcode = '22023';
  end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) not between 3 and 60 then
    raise exception 'slug_invalid' using errcode = '22023';
  end if;
  if not private.timezone_ok(p_timezone) then
    raise exception 'timezone_invalid' using errcode = '22023';
  end if;
  if p_starts_at is null or p_ends_at is null
     or not isfinite(p_starts_at) or not isfinite(p_ends_at)
     or p_ends_at <= p_starts_at then
    raise exception 'dates_invalid' using errcode = '22023';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'currency_invalid' using errcode = '22023';
  end if;

  -- One team, settings or event change at a time per organization.
  perform 1 from public.organizations o where o.id = p_org for no key update;
  if not found then
    raise exception 'organization_not_found' using errcode = 'P0002';
  end if;

  -- Authority again, now that the lock is ours (a removal or a suspension may have committed meanwhile).
  if not private.has_org_role(p_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- status, listed_publicly and created_by are forced, never taken from the caller.
  begin
    insert into public.events (org_id, slug, title, starts_at, ends_at, timezone, currency,
                               status, listed_publicly, created_by)
    values (p_org, p_slug, v_title, p_starts_at, p_ends_at, p_timezone, p_currency,
            'draft', false, v_user)
    returning id into v_id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'events_slug_key' then
      raise exception 'slug_taken' using errcode = '23505';
    end if;
    raise;                                -- any other unique index is not the slug: do not mislabel it
  end;

  -- The event id and the short address only: the log is append-only, so nothing else goes in it.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, p_org, v_id, 'event.created', 'event', v_id,
          jsonb_build_object('event_id', v_id, 'slug', p_slug));

  return v_id;
end $$;

revoke execute on function public.create_event(uuid, text, text, timestamptz, timestamptz, text, text) from public, anon;
grant execute on function public.create_event(uuid, text, text, timestamptz, timestamptz, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Close the plain-table path. From now on the browser can read, update and delete events as before,
-- but can only create one through create_event. This removes the table-level INSERT privilege and
-- the column-level one from schema v0 together (revoking on a table also revokes its column grants).
-- The "events: owner, manager, admin create" policy stays in place; without a grant nothing reaches it.
-- The secret key (service_role) keeps its own rights, which is how platform admins create events.
-- ---------------------------------------------------------------------------
revoke insert on public.events from authenticated;
