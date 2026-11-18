-- Ticket type hide/show and reorder (step 1.12, Part 2.2): the HIDE/SHOW and REORDER side of the database.
--
-- What this migration does
--   1. set_ticket_type_active(p_ticket_type, p_is_active): hide (false) or show (true) a ticket type.
--   2. move_ticket_type(p_ticket_type, p_direction): move a ticket type ONE place up or down.
--   Since 20261116120000_ticket_type_options.sql revoked the browser's UPDATE of is_active and sort_order, these
--   two functions are the only way to change them. No grant, policy or table change is needed here.
--
-- Spec: the header of src/lib/ticket-type-options.ts (messages, SQLSTATEs and order of the checks).
-- Same rules as set_ticket_type_options (Part 2.1): security definer; owner or manager of the event's
-- organization (platform admins keep going through the server); only draft, published and sales_closed (anything
-- else is event_locked); authority and status checked first and again after the locks, which are taken in the
-- order organization -> event -> ticket type (all `for no key update`); audit entries hold ids and field names
-- only. Order of the checks: not authenticated, not allowed (also an unknown id), event_locked, the argument
-- (is_active_invalid or direction_invalid), the locks, then not allowed and event_locked again.
--
-- Decisions of the 1.12 plan that concern these two functions (see requirements.md §0, step 1.12)
--   (a) Nothing here is enforced at buy time. A hidden type (is_active = false) is read by Phase 2 and the public
--       page; tickets already sold keep scanning, so Phase 3 never filters on is_active.
--   (c) A repeat (hiding a hidden type, showing an active one) is a success: no UPDATE, no audit entry.
--       A real change writes ticket_type.updated with {"changed": ["is_active"]}, the field name and nothing else.
--   (h) Hiding changes no order, ticket or stock.
--   (i) A move goes ONE place from where the type is NOW, never to a number the page sent. The place is counted
--       over ALL the types of the event (hidden ones count) ordered by (sort_order, created_at, id). At the first
--       place ("up") or the last ("down") nothing is written, not even a renumbering, and there is no audit entry.
--       Anywhere else the event's types are renumbered 1..N in that order (1.11 left every type at 0, and
--       swapping two zeros does nothing) with the type and its neighbour swapped; only rows whose number really
--       changes are written. ticket_type.moved holds the event id and the ticket type id, nothing else.
--       Another event's rows are never touched. The event lock held here is also taken by every function that
--       creates, deletes or changes a type, so the set of types cannot change while a move runs.

-- ---------------------------------------------------------------------------
-- set_ticket_type_active
-- ---------------------------------------------------------------------------
create function public.set_ticket_type_active(p_ticket_type uuid, p_is_active boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.event_status;
  v_locked public.events%rowtype;
  v_old public.ticket_types%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock. An unknown ticket type and a foreign one
  -- both answer "not allowed", so nobody can probe which ids exist.
  select tt.event_id, e.org_id, e.status into v_event, v_org, v_status
    from public.ticket_types tt
    join public.events e on e.id = tt.event_id
   where tt.id = p_ticket_type;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- An event that cannot be changed at all outranks a bad value. Fails closed on an unknown status.
  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  if p_is_active is null then
    raise exception 'is_active_invalid' using errcode = '22023';
  end if;

  -- One team, settings or event change at a time per organization, then the event, then the ticket type.
  perform 1 from public.organizations o where o.id = v_org for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;
  select * into v_locked from public.events e where e.id = v_event for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;
  select * into v_old from public.ticket_types tt where tt.id = p_ticket_type for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;

  -- Authority and status again, now that the locks are ours (a removal, a suspension or a status change may
  -- have committed meanwhile). An event that changed organization fails closed as well.
  if v_locked.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_locked.status is null or v_locked.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- Nothing differs (hide a hidden type, show an active one): a success, no write, no audit entry.
  if p_is_active = v_old.is_active then
    return;
  end if;

  update public.ticket_types tt set is_active = p_is_active where tt.id = p_ticket_type;

  -- Field name only, never a value: the log is append-only, so nothing written here can be erased.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'ticket_type.updated', 'ticket_type', p_ticket_type,
          jsonb_build_object('changed', jsonb_build_array('is_active')));
end $$;

revoke execute on function public.set_ticket_type_active(uuid, boolean) from public, anon;
grant execute on function public.set_ticket_type_active(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- move_ticket_type
-- ---------------------------------------------------------------------------
create function public.move_ticket_type(p_ticket_type uuid, p_direction text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.event_status;
  v_locked public.events%rowtype;
  v_ids uuid[];
  v_pos integer;
  v_other integer;
  v_neighbour uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select tt.event_id, e.org_id, e.status into v_event, v_org, v_status
    from public.ticket_types tt
    join public.events e on e.id = tt.event_id
   where tt.id = p_ticket_type;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- Exactly `up` or `down`: no case folding, no trimming, null is refused too.
  if p_direction is null or p_direction not in ('up', 'down') then
    raise exception 'direction_invalid' using errcode = '22023';
  end if;

  perform 1 from public.organizations o where o.id = v_org for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;
  select * into v_locked from public.events e where e.id = v_event for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;
  perform 1 from public.ticket_types tt where tt.id = p_ticket_type for no key update;
  if not found then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;

  if v_locked.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_locked.status is null or v_locked.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- Where the type is NOW, over every type of the event (hidden ones count as a place).
  select array_agg(tt.id order by tt.sort_order, tt.created_at, tt.id) into v_ids
    from public.ticket_types tt
   where tt.event_id = v_event;
  v_pos := array_position(v_ids, p_ticket_type);
  if v_pos is null then
    raise exception 'ticket_type_not_found' using errcode = 'P0002';
  end if;

  v_other := case when p_direction = 'up' then v_pos - 1 else v_pos + 1 end;
  if v_other < 1 or v_other > cardinality(v_ids) then
    return;                                  -- first or last place: nothing is written, not even a renumbering
  end if;

  -- Swap with the neighbour, then number the whole list 1..N. Only rows whose number really changes are written.
  v_neighbour := v_ids[v_other];
  v_ids[v_other] := p_ticket_type;
  v_ids[v_pos] := v_neighbour;
  update public.ticket_types tt
     set sort_order = o.place::integer
    from unnest(v_ids) with ordinality as o(id, place)
   where tt.id = o.id
     and tt.event_id = v_event
     and tt.sort_order is distinct from o.place::integer;

  -- Ids only: the log is append-only, so nothing else goes in it.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'ticket_type.moved', 'ticket_type', p_ticket_type,
          jsonb_build_object('event_id', v_event, 'ticket_type_id', p_ticket_type));
end $$;

revoke execute on function public.move_ticket_type(uuid, text) from public, anon;
grant execute on function public.move_ticket_type(uuid, text) to authenticated;
