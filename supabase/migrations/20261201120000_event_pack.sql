-- Smart Entry: the event pack (roadmap Phase 3, requirements SCN-03/SCN-19 and §6.2, tracker
-- step 3.2 Part 1 — the step's own DECISIONS line).
--
-- What this adds
--   * get_event_pack(p_event): the ONE door through which a scanner downloads everything an
--     event needs to work with no signal — the public keys, the event's facts, its ticket
--     types, every ticket (issued and voided: the revocation list IS tickets.status, 2.9's
--     decision), and the admissions so far (entries > 0 only), each with time, gate and the
--     staff member's e-mail (joined from auth.users at read time — the list_team_members
--     precedent — because the browser cannot read auth.users and §6.3's red screen shows who
--     admitted the earlier entries).
--
-- The rules
--   * Granted to authenticated ONLY (revoked from public and anon; the server keeps its
--     service_role reach through Supabase's default privileges and is refused INSIDE — it has
--     no staff identity, the 2.9 Part 1 discovery).
--   * The gate is the events READ policy's own set for the three scan roles
--     (scan_tickets: owner, manager, door_staff): an owner or manager packs any event of the
--     organization, a door staff member packs only an event they are ASSIGNED to
--     (private.is_assigned_to_event — the policy's own door-staff half), and the platform
--     admin reads. A payment_reviewer, an RRPP, an UNASSIGNED door staff member of the same
--     organization, a removed member and a stranger all answer not allowed.
--   * Unknown event ids, foreign events and a null p_event all answer the same not allowed,
--     so no id can be probed (the house rule; the event read is unlocked and status-blind —
--     a pack is preparation, whatever the event's lifecycle says today).
--   * used is the tickets.entries_used column — the maintained truth the sync keeps (3.4);
--     nothing maintains it before then, so a pack built today reads 0 and the scans list
--     carries the detail.
--   * NO token or QR data ever enters the pack: the scanner VERIFIES signatures; bearer
--     secrets never rest on the device.
--   * version is the pack FORMAT version (integer 1 — SCN-16's versioning starts here); the
--     pack's clock is created_at (server time). SCN-16's tamper signature is an S and waits.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets):
--   not authenticated [28000]  ·  not allowed [42501]

-- ---------------------------------------------------------------------------
-- get_event_pack: one jsonb — everything the offline door needs, and nothing it does not.
--   * The keys list is ALL signing_keys rows: a retired key still verifies the tickets it
--     signed, and the keys are public by design.
--   * Tickets and types come in a stable order (the ticket's own issue order, the type's own
--     list order), so two packs of an unchanged event differ only in created_at.
-- ---------------------------------------------------------------------------
create function public.get_event_pack(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event record;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Unlocked and status-blind (see above): unknown and foreign ids must answer the same word
  -- as an unauthorized one, so no id can be probed.
  select e.id, e.org_id, e.title, e.starts_at, e.ends_at, e.timezone, o.name as org_name
    into v_event
    from public.events e
    join public.organizations o on o.id = e.org_id
   where e.id = p_event;

  if v_event.id is null
     or not ( private.is_platform_admin()
              or private.has_event_role(p_event, array['owner','manager'])
              or private.is_assigned_to_event(p_event) )
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'version', 1,
    'created_at', now(),
    'event', jsonb_build_object(
      'id', v_event.id,
      'org', v_event.org_id,
      'org_name', v_event.org_name,
      'title', v_event.title,
      'starts_at', v_event.starts_at,
      'ends_at', v_event.ends_at,
      'timezone', v_event.timezone),
    'keys', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kid', k.kid,
               'public_key', k.public_key,
               'status', k.status) order by k.kid)
        from public.signing_keys k), '[]'::jsonb),
    'types', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id,
               'name', t.name,
               'perk', t.perk_label) order by t.sort_order, t.created_at, t.id)
        from public.ticket_types t
       where t.event_id = p_event), '[]'::jsonb),
    'tickets', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', tk.id,
               'order', tk.order_id,
               'type', tk.ticket_type_id,
               'holder', tk.holder_name,
               'entries', tk.entries,
               'used', tk.entries_used,
               'voided', (tk.status = 'voided')) order by tk.issued_at, tk.id)
        from public.tickets tk
       where tk.event_id = p_event), '[]'::jsonb),
    'scans', coalesce((
      select jsonb_agg(jsonb_build_object(
               'ticket', s.ticket_id,
               'entries', s.entries,
               'at', s.scanned_at,
               'gate', s.gate,
               'staff', u.email::text) order by s.scanned_at, s.id)
        from public.scan_events s
        left join auth.users u on u.id = s.staff_user_id
       where s.event_id = p_event
         and s.entries > 0), '[]'::jsonb)
  );
end $$;

revoke execute on function public.get_event_pack(uuid) from public, anon;
grant execute on function public.get_event_pack(uuid) to authenticated;
