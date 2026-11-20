-- Smart Entry: the audit view (roadmap Phase 1, requirements FRD-07 and ORD-12's trail, tracker
-- step 2.9 Part 6 — the DECISIONS line's own (5)).
--
-- What this adds
--   * list_audit_log(p_event, p_before): the per-event audit page's one read, 50 rows at a time.
--     The browser cannot read auth.users, so the actor's e-mail is JOINED here (the
--     list_team_members precedent) — joined at read time, never stored, because the log is
--     append-only and personal data written into it could never be erased (the 1.6 rule).
--   * An index for the cursor: (event_id, id desc), so a page is one indexed scan.
--
-- The rules
--   * Granted to authenticated ONLY (revoked from public and anon; the server keeps its
--     service_role reach through Supabase's default privileges and is refused INSIDE — it has no
--     organizer identity, the Part 1 discovery).
--   * The gate is the audit read policy's OWN set (schema v0's "audit_log: owner, manager, admin
--     read"), ORG level on purpose: private.is_platform_admin() or private.has_org_role(org,
--     owner/manager). An org owner therefore reads EVERY event's trail of their organization —
--     the policy's word, not a per-event one — while a payment_reviewer, door staff, an RRPP, a
--     removed member and a stranger all answer not allowed.
--   * Unknown event ids, foreign events and a null p_event all answer the same not allowed, so
--     no id can be probed (the house rule; the events read is unlocked and status-blind — an
--     audit trail is history, whatever the event's lifecycle says today).
--   * Ordering: id desc — the identity column is the log's own insertion order, so "newest
--     first" needs no tiebreaker and the cursor is exact (created_at can tie inside one
--     transaction; id cannot).
--   * The cursor: p_before is the id of the last row already shown (null = the first page); the
--     next page is every row of the event with id < p_before, newest first, LIMIT 50.
--   * THE METADATA COMES OUT AS ITS KEYS ONLY: array(jsonb_object_keys(metadata)) — the changed
--     FIELD NAMES, never their values ("the log's rule since 1.7": what changed is the
--     organizer's business; the values it changed between live in the tables and in the doors'
--     words). The door itself refuses to hand values over, so no render can leak one by mistake.
--   * The page this feeds has NO write of any kind (FRD-07's write half is the doors' habit —
--     Parts 1-2 added the two rows it was missing); the log stays append-only behind its
--     no-change triggers, which this migration does not touch.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets):
--   not authenticated [28000]  ·  not allowed [42501]

-- The cursor's index: one page is one indexed scan of the event's rows, newest first.
create index audit_log_event_cursor_idx on public.audit_log (event_id, id desc);

-- ---------------------------------------------------------------------------
-- list_audit_log: one event's audit trail, newest first, 50 rows at a time.
--   * The actor's e-mail is joined from auth.users at read time; a null actor_id (the system,
--     the jobs) reads as a null e-mail, and the page says "el sistema" / "the system".
--   * Output columns carry an audit_ prefix so they cannot clash with the body's names.
--   * audit_metadata_keys is the metadata's KEYS, sorted, never its values (see above).
-- ---------------------------------------------------------------------------
create function public.list_audit_log(p_event uuid, p_before bigint default null)
returns table (
  audit_id bigint,
  audit_created_at timestamptz,
  audit_actor_email text,
  audit_action text,
  audit_entity text,
  audit_entity_id uuid,
  audit_metadata_keys text[]
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- The event's organization, unlocked and status-blind: unknown and foreign ids must answer
  -- the same word as an unauthorized one, so no id can be probed.
  select e.org_id into v_org from public.events e where e.id = p_event;
  if v_org is null
     or not (private.is_platform_admin() or private.has_org_role(v_org, array['owner','manager']))
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
    select a.id,
           a.created_at,
           u.email::text,
           a.action,
           a.entity,
           a.entity_id,
           array(select k from jsonb_object_keys(a.metadata) k order by k)
      from public.audit_log a
      left join auth.users u on u.id = a.actor_id
     where a.event_id = p_event
       and (p_before is null or a.id < p_before)
     order by a.id desc
     limit 50;
end $$;

revoke execute on function public.list_audit_log(uuid, bigint) from public, anon;
grant execute on function public.list_audit_log(uuid, bigint) to authenticated;
