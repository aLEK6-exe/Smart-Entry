-- Smart Entry: team members (roadmap Phase 1, requirements AUTH-02 and AUTH-03, tracker step 1.6 Part B).
--
-- What this adds
--   * list_team_members(p_org): the feed for the team page, WITH emails. The browser cannot read
--     auth.users, so the join has to happen here.
--   * change_member_role(p_member, p_role) and remove_member(p_member): the checked, audited way to
--     change the team. Same pattern as create_invitation / cancel_invitation: they check the caller's
--     role themselves and write the audit log.
--
-- The rules (requirements §3, docs/rls-strategy.md decision 5; src/lib/members.ts mirrors them)
--   * An owner can change or remove anyone, and can give any role, including owner.
--   * A manager can change or remove anyone except owners, and can give any role except owner.
--   * Nobody else can (platform admins read the list but cannot change the team).
--   * An organization always keeps at least one active owner (last_owner).
--   * Removing sets memberships.active = false; the row is never deleted, because orders and scans
--     point at memberships. The rrpp_code is kept on removal, so an RRPP who is invited back (see
--     accept_invitation) keeps the same code. Changing a member AWAY from the rrpp role clears it,
--     because the check constraint `rrpp_code is null or role = 'rrpp'` demands it.
--   * Yourself is treated like anyone else. The last-owner rule is what stops the only owner from
--     demoting or removing themselves.
--
-- Concurrency: both write functions take a lock on the organization row (FOR NO KEY UPDATE, which
-- does not block the foreign-key checks of ordinary inserts) before they look at the owners. Without
-- it, two owners demoting each other at the same moment could each see "the other one is still an
-- owner" and both commit, leaving the organization with none. The keep_one_owner trigger from schema
-- v0 stays as the backstop for direct writes.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapMemberError):
--   not authenticated [28000] · not allowed [42501] · member_not_found [P0002]
--   role_invalid [22023] · last_owner, already_removed [P0001]

-- ---------------------------------------------------------------------------
-- list_team_members: active members of one organization, with emails.
--   * Owners and managers of the organization, and platform admins (read only).
--   * Removed members (active = false) are not listed.
--   * Order: owners first, then manager, payment_reviewer, door_staff, rrpp (enum order), then by
--     when they joined.
--   * Output columns carry a member_ prefix so they cannot clash with column names in the body.
-- ---------------------------------------------------------------------------
create function public.list_team_members(p_org uuid)
returns table (
  member_id uuid,
  member_user_id uuid,
  member_email text,
  member_role public.org_role,
  member_joined_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_org is null
     or not (private.is_platform_admin() or private.has_org_role(p_org, array['owner','manager']))
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
  select m.id, m.user_id, u.email::text, m.role, m.created_at
  from public.memberships m
  join auth.users u on u.id = m.user_id
  where m.org_id = p_org and m.active
  order by m.role, m.created_at, m.id;
end $$;

revoke execute on function public.list_team_members(uuid) from public, anon;
grant execute on function public.list_team_members(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- change_member_role: gives an active member a different role.
--   * Giving the role the member already has is a quiet no-op (no write, no audit entry).
--   * Leaving the rrpp role clears rrpp_code. commission_rule is left alone, like accept_invitation does.
--   * Event assignments of door staff are left alone; every access check also requires the door_staff
--     role and an active membership, so they are inert until the person is door staff again.
-- ---------------------------------------------------------------------------
create function public.change_member_role(p_member uuid, p_role public.org_role) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_target public.memberships%rowtype;
  v_is_owner boolean;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_role is null then
    raise exception 'role_invalid' using errcode = '22023';
  end if;

  select m.org_id into v_org from public.memberships m where m.id = p_member;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  -- Authority first, before taking any lock, so an outsider cannot hold up a team's changes.
  if not private.has_org_role(v_org, array['owner','manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- One team change at a time per organization (see the note at the top), then read the row again.
  perform 1 from public.organizations o where o.id = v_org for no key update;

  select * into v_target from public.memberships m where m.id = p_member for update;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  v_is_owner := private.has_org_role(v_org, array['owner']);
  if not v_is_owner and (v_target.role = 'owner' or p_role = 'owner') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if not v_target.active then
    raise exception 'already_removed';
  end if;

  if v_target.role = p_role then
    return;
  end if;

  if v_target.role = 'owner' and not exists (
    select 1 from public.memberships m
    where m.org_id = v_org and m.role = 'owner' and m.active and m.id <> v_target.id
  ) then
    raise exception 'last_owner';
  end if;

  update public.memberships m
     set role = p_role,
         rrpp_code = case when p_role = 'rrpp' then m.rrpp_code end
   where m.id = v_target.id;

  -- No email in the audit log: it is append-only, so personal data written there could never be erased.
  insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
  values (v_user, v_org, 'member.role_changed', 'membership', v_target.id,
          jsonb_build_object('user_id', v_target.user_id,
                             'from', v_target.role,
                             'to', p_role,
                             'rrpp_code_cleared', v_target.rrpp_code is not null and p_role <> 'rrpp'));
end $$;

revoke execute on function public.change_member_role(uuid, public.org_role) from public, anon;
grant execute on function public.change_member_role(uuid, public.org_role) to authenticated;

-- ---------------------------------------------------------------------------
-- remove_member: takes someone off the team (active = false). The row stays, so orders and scans keep
-- their attribution, and the person can be invited back (accept_invitation reactivates the same row).
--   * The rrpp_code stays on the row on purpose (see the top of this file).
--   * Access ends at once: every access helper in schema v0 requires memberships.active.
-- ---------------------------------------------------------------------------
create function public.remove_member(p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_target public.memberships%rowtype;
  v_is_owner boolean;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select m.org_id into v_org from public.memberships m where m.id = p_member;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  if not private.has_org_role(v_org, array['owner','manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform 1 from public.organizations o where o.id = v_org for no key update;

  select * into v_target from public.memberships m where m.id = p_member for update;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  v_is_owner := private.has_org_role(v_org, array['owner']);
  if not v_is_owner and v_target.role = 'owner' then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if not v_target.active then
    raise exception 'already_removed';
  end if;

  if v_target.role = 'owner' and not exists (
    select 1 from public.memberships m
    where m.org_id = v_org and m.role = 'owner' and m.active and m.id <> v_target.id
  ) then
    raise exception 'last_owner';
  end if;

  update public.memberships m set active = false where m.id = v_target.id;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
  values (v_user, v_org, 'member.removed', 'membership', v_target.id,
          jsonb_build_object('user_id', v_target.user_id, 'role', v_target.role));
end $$;

revoke execute on function public.remove_member(uuid) from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;
