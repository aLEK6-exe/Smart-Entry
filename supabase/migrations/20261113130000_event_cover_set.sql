-- Smart Entry: event cover images, the checked way to set, replace or remove a cover (requirements EVT-01,
-- EVT-04, tracker step 1.9c Part 1.2). Needs 20261113120000_event_covers.sql (the bucket `event-covers`).
--
-- What this adds
--   * set_event_cover(p_event, p_path) returns text: the PREVIOUS cover path, or null. p_path null removes
--     the cover. The file itself is uploaded through the Storage API (Part 2); this function only decides
--     which uploaded file the event points at, and writes the audit entry. Same pattern as update_event.
--   * Nothing is locked yet: cover_image_path keeps its direct UPDATE grant until Part 1.3, which revokes it
--     so that this function becomes the only way to change the column. The function is security definer,
--     so that revoke will not affect it.
--
-- The rules (docs/rls-strategy.md decision 9)
--   * Only an owner or a manager of THE EVENT'S organization can call it. Reviewers, door staff, RRPP,
--     strangers, removed members, owners of a suspended organization and platform admins are refused
--     (platform admins go through the server with the secret key). EXECUTE is granted to authenticated only.
--   * Authority is checked before anything else and the event is read through this definer function, so an
--     unknown event answers "not allowed" like a foreign one and nobody can probe event ids.
--   * Only draft, published and sales_closed events can change their cover. ended, cancelled and any status
--     this migration does not know are refused (event_locked): it fails closed. Checked right after
--     authority, so a locked event outranks a bad path.
--   * A path must be exactly `{p_event}/{uuid}.jpg|png|webp` (cover_invalid otherwise: another event's
--     folder, a nested path, a bad or upper-case extension, an empty string). The object must exist in the
--     bucket `event-covers` (cover_missing otherwise; an object of the same name in another bucket does not
--     count). Because only an owner or manager of the event can upload into its folder (Part 1.1), a cover
--     can never point at a file somebody else put there.
--   * The checks run in this order and the first problem is the one reported: not authenticated,
--     not allowed, event_locked, cover_invalid, cover_missing.
--
-- What it returns and writes
--   * The stored path is compared with p_path using IS NOT DISTINCT FROM. When they are equal (including
--     "remove" on an event that has no cover) nothing is written, there is no audit entry and null is
--     returned, so the app can never be told to delete the file the event still shows.
--   * Otherwise the column is updated (the trigger events_updated sets updated_at) and ONE audit entry
--     'event.cover_changed' (entity 'event', event_id = entity_id = the event, org_id = its organization) is
--     written with metadata {"change": "added" | "replaced" | "removed"}. Never a path: the log is
--     append-only, so nothing written here can be erased.
--   * The returned value is the previous path only when the cover was REPLACED or REMOVED (the app deletes
--     that old file after the call succeeds). When a cover is ADDED the previous path is null.
--
-- Concurrency: authority, status and the input are checked before the locks, so a bad request never takes
-- them. Then the organization row (FOR NO KEY UPDATE, the lock create_event, update_event and the team and
-- settings functions take), then the event row (FOR NO KEY UPDATE), and authority and status are checked
-- AGAIN: a removal, a suspension or a status change may have committed while this call waited. The object is
-- looked up before the locks; an object deleted in between only means the event points at a missing file,
-- which is the same state as an upload that was removed later and is not a database problem.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapCoverError in Part 2):
--   not authenticated [28000] · not allowed [42501] · event_locked [55000]
--   cover_invalid, cover_missing [22023] · event_not_found [P0002]
-- event_not_found cannot normally be reached: a missing event fails the first authority check as
-- "not allowed". It is only left for the event disappearing between that check and the locks.
--
-- Not solved here, on purpose: a file that was uploaded but whose set_event_cover call never ran stays in
-- the bucket (a cleanup job comes later), and deleting an event (1.10) does not delete its files.

create function public.set_event_cover(p_event uuid, p_path text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_status public.event_status;
  v_old public.events%rowtype;
  v_change text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock. The event is read here, through this
  -- definer function, so an unknown event and a foreign one both answer "not allowed".
  select e.org_id, e.status into v_org, v_status from public.events e where e.id = p_event;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- A locked event outranks a bad path. Fails closed on an unknown status.
  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- null means "remove the cover" and needs no check. Anything else must be this event's own folder.
  if p_path is not null then
    if p_path !~ ('^' || p_event::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
      raise exception 'cover_invalid' using errcode = '22023';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'event-covers' and o.name = p_path) then
      raise exception 'cover_missing' using errcode = '22023';
    end if;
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

  -- Authority and status again, now that the locks are ours. An event that changed organization fails closed.
  if v_old.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_old.status is null or v_old.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- Same path (or "remove" with no cover): no write, no audit entry, nothing for the app to delete.
  if p_path is not distinct from v_old.cover_image_path then
    return null;
  end if;

  v_change := case
    when v_old.cover_image_path is null then 'added'
    when p_path is null then 'removed'
    else 'replaced'
  end;

  update public.events e set cover_image_path = p_path where e.id = p_event;

  -- The kind of change only, never a path: the log is append-only.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, p_event, 'event.cover_changed', 'event', p_event,
          jsonb_build_object('change', v_change));

  return v_old.cover_image_path;
end $$;

revoke execute on function public.set_event_cover(uuid, text) from public, anon;
grant execute on function public.set_event_cover(uuid, text) to authenticated;
