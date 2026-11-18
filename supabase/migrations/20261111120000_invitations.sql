-- Smart Entry: team invitations (roadmap Phase 1, requirements AUTH-03 and AUTH-04, tracker step 1.3).
--
-- How it works
--   * An owner or manager creates an invitation for a role, with or without an email.
--   * The database makes a secret token and returns it ONCE. Only its SHA-256 hash is stored,
--     so a database leak, a backup, or a manager reading the table cannot turn into a usable
--     link (an invitation for the `owner` role would otherwise be a privilege-escalation path).
--   * The browser can read the list of invitations (without the hash column) and nothing else.
--     Creating and cancelling go through the functions below so they are checked and audited.
--   * Accepting an invitation (accept_invitation, step 1.3 Part B) is at the bottom of this file.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets):
--   not authenticated [28000] · not allowed [42501] · invitation_not_found [P0002]
--   invalid_email, invalid_expiry [22023] · already_member, already_invited, too_many_pending [P0001]
--   accept_invitation adds: invitation_expired, email_mismatch, organization_suspended [P0001]

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  role public.org_role not null,
  -- Optional. When set, only a signed-in user with this email may accept (checked in Part B),
  -- so a forwarded link is useless to anyone else. Door staff usually join by link without one.
  email text check (
    email = lower(email)
    and length(email) <= 254
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),   -- sha-256 of the token, hex
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz,
  check (expires_at > created_at),
  check (accepted_at is null or cancelled_at is null)
);

-- "Pending" = not accepted, not cancelled (it may still be expired; expiry is checked against now()).
create index invitations_org_idx on public.invitations (org_id, created_at desc);
-- One live invitation per email per organization. Expired ones are released by create_invitation.
create unique index invitations_pending_email_key on public.invitations (org_id, email)
  where email is not null and accepted_at is null and cancelled_at is null;

-- ---------------------------------------------------------------------------
-- Privileges and policy: team managers (and platform admins) read; nobody writes directly.
-- The column list leaves out token_hash on purpose, so `select *` from the browser fails and the
-- app must name its columns.
-- ---------------------------------------------------------------------------
alter table public.invitations enable row level security;

revoke all on public.invitations from anon, authenticated;
grant select (id, org_id, role, email, created_by, created_at, expires_at, accepted_at, accepted_by, cancelled_at)
  on public.invitations to authenticated;

create policy "invitations: team managers and admins read" on public.invitations
  for select to authenticated
  using (private.is_platform_admin() or private.has_org_role(org_id, array['owner','manager']));

-- ---------------------------------------------------------------------------
-- create_invitation: owner or manager invites someone. Returns the token once.
--   * Only an owner can invite another owner (same rule as the memberships policies).
--   * p_email is optional; it is lower-cased and validated.
--   * Expired invitations for the same email are closed first, so a re-invite just works.
--   * At most 100 live invitations per organization (a cheap guard against abuse).
-- ---------------------------------------------------------------------------
create function public.create_invitation(
  p_org uuid,
  p_role public.org_role,
  p_email text default null,
  p_expires_in_days integer default 7
) returns table (invitation_id uuid, invite_token text, invite_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_token text;
  v_id uuid;
  v_expires timestamptz;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_org is null or p_role is null
     or not private.has_org_role(p_org, array['owner','manager'])
     or (p_role = 'owner' and not private.has_org_role(p_org, array['owner']))
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_expires_in_days is null or p_expires_in_days not between 1 and 30 then
    raise exception 'invalid_expiry' using errcode = '22023';
  end if;
  if v_email is not null
     and (length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
  then
    raise exception 'invalid_email' using errcode = '22023';
  end if;

  if v_email is not null then
    if exists (
      select 1
      from public.memberships m
      join auth.users u on u.id = m.user_id
      where m.org_id = p_org and m.active and lower(u.email) = v_email
    ) then
      raise exception 'already_member';
    end if;

    -- release the unique slot held by an expired invitation for this email
    update public.invitations
       set cancelled_at = now()
     where org_id = p_org and email = v_email
       and accepted_at is null and cancelled_at is null and expires_at <= now();

    if exists (
      select 1 from public.invitations
      where org_id = p_org and email = v_email and accepted_at is null and cancelled_at is null
    ) then
      raise exception 'already_invited';
    end if;
  end if;

  if (
    select count(*) from public.invitations
    where org_id = p_org and accepted_at is null and cancelled_at is null and expires_at > now()
  ) >= 100 then
    raise exception 'too_many_pending';
  end if;

  -- 64 hex characters from two random UUIDs (about 244 random bits). Only the hash is stored.
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_expires := now() + make_interval(days => p_expires_in_days);

  insert into public.invitations (org_id, role, email, token_hash, created_by, expires_at)
  values (p_org, p_role, v_email, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_user, v_expires)
  returning id into v_id;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
  values (v_user, p_org, 'invitation.created', 'invitation', v_id,
          jsonb_build_object('role', p_role, 'email_restricted', v_email is not null));

  return query select v_id, v_token, v_expires;
end $$;

revoke execute on function public.create_invitation(uuid, public.org_role, text, integer) from public, anon;
grant execute on function public.create_invitation(uuid, public.org_role, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- cancel_invitation: closes a pending invitation. The link stops working immediately.
-- Same authority as creating it: a manager cannot cancel an owner invitation.
-- ---------------------------------------------------------------------------
create function public.cancel_invitation(p_invitation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_role public.org_role;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select i.org_id, i.role into v_org, v_role
  from public.invitations i
  where i.id = p_invitation and i.accepted_at is null and i.cancelled_at is null
  for update;

  if not found then
    raise exception 'invitation_not_found' using errcode = 'P0002';
  end if;
  if not private.has_org_role(v_org, array['owner','manager'])
     or (v_role = 'owner' and not private.has_org_role(v_org, array['owner']))
  then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  update public.invitations set cancelled_at = now() where id = p_invitation;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
  values (v_user, v_org, 'invitation.cancelled', 'invitation', p_invitation,
          jsonb_build_object('role', v_role));
end $$;

revoke execute on function public.cancel_invitation(uuid) from public, anon;
grant execute on function public.cancel_invitation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- PART B: accept_invitation(p_token text)
--
-- The signed-in person pastes (or follows) the invitation link; the app passes the token here.
--   * The token is hashed and looked up with `for update`, so two people (or two tabs) racing on the
--     same link are serialized: exactly one wins, the other sees invitation_not_found.
--   * Unknown, cancelled and already-accepted tokens all answer the same invitation_not_found, so
--     the response tells a guesser nothing about which tokens ever existed.
--   * Any refusal raises, which rolls everything back: a refused attempt never uses up the invitation.
--   * A person who was removed from the team earlier (memberships.active = false) comes back on
--     their existing row (memberships is unique on (org_id, user_id)), with the invited role.
--     Their rrpp_code survives only if the invited role is still rrpp; any other role must have
--     no code (check constraint), so it is cleared. Orders attribute to the membership id, not the
--     code, so history is unaffected. A brand-new membership never gets a code (Phase 4 assigns it).
--   * keep_one_owner cannot be tripped here: a new row is an INSERT (the trigger only watches
--     UPDATE and DELETE), and a reactivation only ever touches an INACTIVE row, so the organization's
--     active owners are unchanged by it.
--
-- Errors (SQLSTATE in brackets):
--   not authenticated [28000] · invitation_not_found [P0002]
--   invitation_expired, email_mismatch, organization_suspended, already_member [P0001]
-- ---------------------------------------------------------------------------
create function public.accept_invitation(p_token text)
returns table (accepted_org_id uuid, accepted_role public.org_role, accepted_org_slug text)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_user_email text;
  v_inv public.invitations%rowtype;
  v_slug text;
  v_suspended timestamptz;
  v_member public.memberships%rowtype;
  v_member_id uuid;
  v_reactivated boolean := false;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- A null or absurdly long token cannot match anything; skip the lookup.
  if p_token is null or length(p_token) not between 1 and 200 then
    raise exception 'invitation_not_found' using errcode = 'P0002';
  end if;

  select * into v_inv
  from public.invitations i
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.accepted_at is null and i.cancelled_at is null
  for update;

  if not found then
    raise exception 'invitation_not_found' using errcode = 'P0002';
  end if;

  if v_inv.expires_at <= now() then
    raise exception 'invitation_expired';
  end if;

  -- invitations.email is stored lower-case; compare case-insensitively against the account's email.
  if v_inv.email is not null then
    select lower(u.email) into v_user_email from auth.users u where u.id = v_user;
    if v_user_email is distinct from v_inv.email then
      raise exception 'email_mismatch';
    end if;
  end if;

  select o.slug, o.suspended_at into v_slug, v_suspended
  from public.organizations o
  where o.id = v_inv.org_id;

  if v_suspended is not null then
    raise exception 'organization_suspended';
  end if;

  select * into v_member
  from public.memberships m
  where m.org_id = v_inv.org_id and m.user_id = v_user
  for update;

  if found then
    if v_member.active then
      raise exception 'already_member';
    end if;
    update public.memberships m
       set active = true,
           role = v_inv.role,
           rrpp_code = case when v_inv.role = 'rrpp' then m.rrpp_code end
     where m.id = v_member.id;
    v_member_id := v_member.id;
    v_reactivated := true;
  else
    -- on conflict covers the rare race with a concurrent insert for the same person
    insert into public.memberships (org_id, user_id, role)
    values (v_inv.org_id, v_user, v_inv.role)
    on conflict (org_id, user_id) do nothing
    returning id into v_member_id;
    if not found then
      raise exception 'already_member';
    end if;
  end if;

  update public.invitations
     set accepted_at = now(), accepted_by = v_user
   where id = v_inv.id;

  insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
  values (v_user, v_inv.org_id, 'invitation.accepted', 'invitation', v_inv.id,
          jsonb_build_object('role', v_inv.role, 'membership_id', v_member_id,
                             'reactivated', v_reactivated,
                             'email_restricted', v_inv.email is not null));

  return query select v_inv.org_id, v_inv.role, v_slug;
end $$;

revoke execute on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;
