-- Smart Entry: organizations are created by the platform (AUTH-02, AUTH-07).
--
-- The owner's rule (2026-11-28): "only users I give permission can have organizations". Until now
-- any signed-in person could call create_organization() and become the owner of a new one. That
-- function is removed. From here on:
--
--   * A PLATFORM ADMIN creates the organization and names its owner BY EMAIL
--     (admin_create_organization). The organization starts with no member at all.
--   * The database answers with an owner invitation, bound to that email, exactly like the ones
--     create_invitation() makes: a secret token returned ONCE, only its SHA-256 hash stored. The
--     admin sends the link; the person signs in with that email and accepts (accept_invitation,
--     unchanged), which is what makes them the owner.
--   * A link can expire or get lost, and an organization with no owner has nobody who could invite
--     one. So the admin can issue the owner invitation AGAIN (admin_invite_owner), to the same
--     email or another, but only while the organization still has no active owner: once it has
--     one, its team is the owner's business, and this must not become a way to add owners to
--     someone's organization.
--
-- One owner invitation at a time: issuing one cancels the live one before it, so an old link
-- stops working the moment a new one exists.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets):
--   not allowed [42501] · org_not_found [P0002] · invalid_email, invalid_expiry [22023]
--   organization_has_owner [P0001] · a taken slug is the table's own unique violation [23505]
--   a name or slug the table refuses is its own check violation [23514]

drop function public.create_organization(text, text);

-- ---------------------------------------------------------------------------
-- The shared part: one owner invitation for an organization that has no owner. Not callable from
-- the browser; the two functions below check the caller first and pass the actor in.
--
-- The "no owner yet" check sits AFTER the old link is cancelled, on purpose. accept_invitation
-- holds its invitation row locked until it commits, so if somebody is accepting the old link at
-- this very moment, the cancel below waits for them; the check then sees their new membership and
-- refuses, instead of leaving a second owner link behind for an organization that just got its
-- owner.
-- ---------------------------------------------------------------------------
create function private.issue_owner_invitation(
  p_actor uuid,
  p_org uuid,
  p_email text,
  p_expires_in_days integer
) returns table (invitation_id uuid, invite_token text, invite_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_token text;
  v_id uuid;
  v_expires timestamptz;
begin
  if p_expires_in_days is null or p_expires_in_days not between 1 and 30 then
    raise exception 'invalid_expiry' using errcode = '22023';
  end if;
  -- The email is REQUIRED here, unlike a team invitation: an owner link that anyone could use
  -- would hand the organization to whoever opened it first.
  if v_email is null
     or length(v_email) > 254
     or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  then
    raise exception 'invalid_email' using errcode = '22023';
  end if;

  -- The link this one replaces stops working, and so does any live invitation this email already
  -- holds in the organization (the unique slot of invitations_pending_email_key).
  update public.invitations i
     set cancelled_at = now()
   where i.org_id = p_org
     and i.accepted_at is null and i.cancelled_at is null
     and (i.role = 'owner' or i.email = v_email);

  if exists (
    select 1 from public.memberships m
    where m.org_id = p_org and m.role = 'owner' and m.active
  ) then
    raise exception 'organization_has_owner';
  end if;

  -- 64 hex characters from two random UUIDs (about 244 random bits). Only the hash is stored.
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_expires := now() + make_interval(days => p_expires_in_days);

  insert into public.invitations (org_id, role, email, token_hash, created_by, expires_at)
  values (p_org, 'owner', v_email, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), p_actor, v_expires)
  returning id into v_id;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
  values (p_actor, p_org, 'invitation.created', 'invitation', v_id,
          jsonb_build_object('role', 'owner', 'email_restricted', true, 'by_platform', true));

  return query select v_id, v_token, v_expires;
end $$;

revoke execute on function private.issue_owner_invitation(uuid, uuid, text, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- admin_create_organization: a platform admin creates an organization and names its owner.
-- Everything is one transaction: a refused email or a taken slug leaves no organization behind.
-- ---------------------------------------------------------------------------
create function public.admin_create_organization(
  p_name text,
  p_slug text,
  p_owner_email text,
  p_expires_in_days integer default 14
) returns table (
  created_org_id uuid,
  created_org_slug text,
  invitation_id uuid,
  invite_token text,
  invite_expires_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_platform_moderator();
  v_org uuid;
  v_slug text;
  v_invite record;
begin
  insert into public.organizations (name, slug) values (p_name, p_slug)
  returning id, slug into v_org, v_slug;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id)
  values (v_actor, v_org, 'organization.created', 'organization', v_org);

  select * into v_invite
  from private.issue_owner_invitation(v_actor, v_org, p_owner_email, p_expires_in_days);

  return query
    select v_org, v_slug, v_invite.invitation_id, v_invite.invite_token, v_invite.invite_expires_at;
end $$;

-- ---------------------------------------------------------------------------
-- admin_invite_owner: a new owner link for an organization that still has no owner.
-- ---------------------------------------------------------------------------
create function public.admin_invite_owner(
  p_org uuid,
  p_owner_email text,
  p_expires_in_days integer default 14
) returns table (invitation_id uuid, invite_token text, invite_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_platform_moderator();
begin
  perform 1 from public.organizations o where o.id = p_org;
  if not found then
    raise exception 'org_not_found' using errcode = 'P0002';
  end if;

  -- issue_owner_invitation refuses with organization_has_owner when there is one.

  return query
    select t.invitation_id, t.invite_token, t.invite_expires_at
    from private.issue_owner_invitation(v_actor, p_org, p_owner_email, p_expires_in_days) t;
end $$;

revoke execute on function public.admin_create_organization(text, text, text, integer) from public, anon;
revoke execute on function public.admin_invite_owner(uuid, text, integer) from public, anon;
grant execute on function public.admin_create_organization(text, text, text, integer) to authenticated;
grant execute on function public.admin_invite_owner(uuid, text, integer) to authenticated;
