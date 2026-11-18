-- Tests for invitations, Part A (table, privileges, create_invitation, cancel_invitation).
-- Run with:  npm run db:test   (npx supabase test db)
-- Part B (accept_invitation) tests are at the end of this file.
-- Everything happens in one transaction that is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000bb01', 'authenticated', 'authenticated', 'owner-b@test.dev');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a'),
  ('00000000-0000-0000-0000-0000000000b0', 'Org B', 'org-b');

insert into public.memberships (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff'),
  ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner');

-- An expired, never-accepted invitation for an email we will invite again later.
insert into public.invitations (org_id, role, email, token_hash, expires_at, created_at) values
  ('00000000-0000-0000-0000-0000000000a0', 'manager', 'stale@test.dev', repeat('c', 64),
   now() - interval '3 days', now() - interval '10 days');

-- Tokens returned by create_invitation are parked here so tests can look at them.
create temp table _tokens (label text primary key, token text not null);
grant all on _tokens to authenticated;

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok('select id from public.invitations', '42501',
  'permission denied for table invitations', 'anon cannot read invitations');
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'door_staff')$$,
  '42501', 'permission denied for function create_invitation', 'anon cannot create invitations');

-- ---------------------------------------------------------------------------
-- Owner of org A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);

select lives_ok(
  $$insert into _tokens select 'door', invite_token from public.create_invitation(
      '00000000-0000-0000-0000-0000000000a0', 'door_staff', '  New-Door@Test.dev ')$$,
  'owner can invite door staff by email (email is trimmed and lower-cased)');
select matches((select token from _tokens where label = 'door'), '^[0-9a-f]{64}$',
  'the token is 64 hex characters');
select throws_ok('select token_hash from public.invitations', '42501',
  'permission denied for table invitations', 'the browser cannot read the token hash');
select throws_ok('select * from public.invitations', '42501',
  'permission denied for table invitations', 'select * is refused, so the hash column cannot leak');
select is((select count(id) from public.invitations where org_id = '00000000-0000-0000-0000-0000000000a0'
            and accepted_at is null and cancelled_at is null and expires_at > now()), 1::bigint,
  'owner sees the one live invitation (the stale one is expired)');

select lives_ok(
  $$insert into _tokens select 'owner2', invite_token from public.create_invitation(
      '00000000-0000-0000-0000-0000000000a0', 'owner', 'new-owner@test.dev')$$,
  'owner can invite another owner');
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'rrpp', 'new-door@test.dev')$$,
  'P0001', 'already_invited', 'a second live invitation for the same email is refused');
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'rrpp', 'DOOR-A@test.dev')$$,
  'P0001', 'already_member', 'inviting someone who is already an active member is refused');
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'rrpp', 'not-an-email')$$,
  '22023', 'invalid_email', 'a malformed email is refused');
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'rrpp', null, 31)$$,
  '22023', 'invalid_expiry', 'an expiry over 30 days is refused');
select lives_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'door_staff')$$,
  'an invitation without an email (link only) is allowed');
select lives_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'manager', 'stale@test.dev')$$,
  'an expired invitation does not block inviting the same email again');

select lives_ok(
  $$select public.cancel_invitation((select id from public.invitations where email = 'new-door@test.dev'))$$,
  'owner can cancel a pending invitation');
select lives_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'door_staff', 'new-door@test.dev')$$,
  'after cancelling, the same email can be invited again');
select throws_ok(
  $$select public.cancel_invitation(gen_random_uuid())$$,
  'P0002', 'invitation_not_found', 'cancelling an unknown invitation says not found');

-- ---------------------------------------------------------------------------
-- Manager of org A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);

select lives_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'payment_reviewer', 'reviewer@test.dev')$$,
  'manager can invite a payment reviewer');
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'owner')$$,
  '42501', 'not allowed', 'manager cannot invite an owner');
select throws_ok(
  $$select public.cancel_invitation((select id from public.invitations where email = 'new-owner@test.dev'))$$,
  '42501', 'not allowed', 'manager cannot cancel an owner invitation');
select ok((select count(id) from public.invitations where org_id = '00000000-0000-0000-0000-0000000000a0') >= 1,
  'manager can read the invitations of their organization');

-- ---------------------------------------------------------------------------
-- Door staff of org A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);

select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'door_staff')$$,
  '42501', 'not allowed', 'door staff cannot invite');
select is((select count(id) from public.invitations), 0::bigint, 'door staff see no invitations');

-- ---------------------------------------------------------------------------
-- Owner of org B: another tenant
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);

select is((select count(id) from public.invitations), 0::bigint, 'owner B sees no invitations of org A');
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'door_staff')$$,
  '42501', 'not allowed', 'owner B cannot invite into org A');
select throws_ok(
  $$select public.cancel_invitation((select id from public.invitations where email = 'new-owner@test.dev'))$$,
  'P0002', 'invitation_not_found', 'owner B cannot see, let alone cancel, an org A invitation');

-- ---------------------------------------------------------------------------
-- Integrity (as postgres)
-- ---------------------------------------------------------------------------
reset role;

select is((select token_hash from public.invitations where email = 'new-owner@test.dev'),
  encode(sha256(convert_to((select token from _tokens where label = 'owner2'), 'UTF8')), 'hex'),
  'only the SHA-256 hash of the token is stored');
select is((select cancelled_at is not null from public.invitations where email = 'stale@test.dev'
            and token_hash = repeat('c', 64)), true,
  'the expired invitation was closed when the same email was invited again');
select ok(exists (select 1 from public.audit_log
                  where action = 'invitation.created' and org_id = '00000000-0000-0000-0000-0000000000a0'),
  'creating an invitation is audited');

-- The cap of 100 live invitations per organization.
insert into public.invitations (org_id, role, token_hash, expires_at)
select '00000000-0000-0000-0000-0000000000b0'::uuid, 'door_staff'::public.org_role, lpad(to_hex(g), 64, '0'), now() + interval '7 days'
from generate_series(1, 100) g;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.create_invitation('00000000-0000-0000-0000-0000000000b0', 'door_staff')$$,
  'P0001', 'too_many_pending', 'an organization cannot hold more than 100 live invitations');


-- ===========================================================================
-- PART B: accept_invitation(p_token)
-- ===========================================================================
reset role;

-- People who accept, and people who were removed earlier and come back.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000cc01', 'authenticated', 'authenticated', 'new-owner@test.dev'),
  ('00000000-0000-0000-0000-00000000cc02', 'authenticated', 'authenticated', 'link-user@test.dev'),
  ('00000000-0000-0000-0000-00000000cc03', 'authenticated', 'authenticated', 'other@test.dev'),
  ('00000000-0000-0000-0000-00000000cc04', 'authenticated', 'authenticated', 'back-rrpp@test.dev'),
  ('00000000-0000-0000-0000-00000000cc05', 'authenticated', 'authenticated', 'back-mgr@test.dev'),
  ('00000000-0000-0000-0000-00000000cc06', 'authenticated', 'authenticated', 'Mixed-Case@Test.dev'),
  ('00000000-0000-0000-0000-00000000cc07', 'authenticated', 'authenticated', 'back-owner@test.dev');

-- Removed from the team earlier (active = false). Explicit ids, so we can prove the same row comes back.
insert into public.memberships (id, org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-00000000e004', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000cc04', 'rrpp',  false, 'RRPP1234'),
  ('00000000-0000-0000-0000-00000000e005', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000cc05', 'rrpp',  false, 'MGRCODE1'),
  ('00000000-0000-0000-0000-00000000e007', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000cc07', 'owner', false, null);

-- A suspended organization (invitations are inserted directly: create_invitation refuses suspended orgs).
insert into public.organizations (id, name, slug, suspended_at)
values ('00000000-0000-0000-0000-0000000000c0', 'Org C', 'org-c', now());

-- Invitations with tokens we choose, so tests can present them. Only the hash is stored.
insert into public.invitations (org_id, role, token_hash, created_at, expires_at)
values ('00000000-0000-0000-0000-0000000000a0', 'door_staff', encode(sha256(convert_to('expired-token', 'UTF8')), 'hex'),
        now() - interval '10 days', now() - interval '1 day');

insert into public.invitations (org_id, role, token_hash, expires_at)
select v.org::uuid, v.role::public.org_role, encode(sha256(convert_to(v.tok, 'UTF8')), 'hex'), now() + interval '7 days'
from (values
  ('00000000-0000-0000-0000-0000000000c0', 'door_staff', 'suspended-token'),
  ('00000000-0000-0000-0000-0000000000a0', 'rrpp',       'back-rrpp-token'),
  ('00000000-0000-0000-0000-0000000000a0', 'manager',    'back-mgr-token'),
  ('00000000-0000-0000-0000-0000000000a0', 'manager',    'back-owner-token')
) as v(org, role, tok);

-- What accept_invitation returned, per test label.
create temp table _accepted (label text primary key, org_id uuid not null, role text not null, slug text not null);
grant all on _accepted to authenticated;

-- More real tokens from create_invitation (owner of org A), parked in _tokens like in part A.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
insert into _tokens select 'link',  t.invite_token from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'door_staff') t;
insert into _tokens select 'mixed', t.invite_token from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'door_staff', 'mixed-case@test.dev') t;
insert into _tokens select 'spare', t.invite_token from public.create_invitation('00000000-0000-0000-0000-0000000000a0', 'manager') t;

-- ---------------------------------------------------------------------------
-- No access without a signed-in user
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select * from public.accept_invitation('x')$$, '42501',
  'permission denied for function accept_invitation', 'anon cannot call accept_invitation');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select * from public.accept_invitation('x')$$, '28000',
  'not authenticated', 'a request without a signed-in user is refused');

-- ---------------------------------------------------------------------------
-- Refusals, as other@test.dev (every refusal raises, so nothing is used up)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc03","role":"authenticated"}', true);

select throws_ok($$select * from public.accept_invitation(null)$$, 'P0002',
  'invitation_not_found', 'a null token finds nothing');
select throws_ok($$select * from public.accept_invitation(repeat('a', 201))$$, 'P0002',
  'invitation_not_found', 'an over-long token finds nothing');
select throws_ok($$select * from public.accept_invitation('no-such-token')$$, 'P0002',
  'invitation_not_found', 'an unknown token finds nothing');
select throws_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'door'))$$,
  'P0002', 'invitation_not_found', 'a cancelled invitation answers like an unknown one');
select throws_ok($$select * from public.accept_invitation('expired-token')$$, 'P0001',
  'invitation_expired', 'an expired invitation is refused');
select throws_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'owner2'))$$,
  'P0001', 'email_mismatch', 'an invitation tied to an email is useless to another account');
select throws_ok($$select * from public.accept_invitation('suspended-token')$$, 'P0001',
  'organization_suspended', 'a suspended organization cannot take new members');

-- ---------------------------------------------------------------------------
-- Success: invitation tied to an email (the one a refused attempt did not use up)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc01","role":"authenticated"}', true);

select lives_ok(
  $$insert into _accepted select 'owner', accepted_org_id, accepted_role::text, accepted_org_slug
      from public.accept_invitation((select token from _tokens where label = 'owner2'))$$,
  'the invited person can accept after another account was refused (nothing was used up)');
select is((select role from _accepted where label = 'owner'), 'owner', 'the owner invitation grants the owner role');
select is((select slug from _accepted where label = 'owner'), 'org-a', 'it returns the organization slug for the redirect');
select is((select org_id from _accepted where label = 'owner'), '00000000-0000-0000-0000-0000000000a0'::uuid, 'it returns the organization id');
select throws_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'owner2'))$$,
  'P0002', 'invitation_not_found', 'a used invitation cannot be accepted again, not even by the same person');

-- Link-only invitation: any signed-in person can use it.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc02","role":"authenticated"}', true);
select lives_ok(
  $$insert into _accepted select 'link', accepted_org_id, accepted_role::text, accepted_org_slug
      from public.accept_invitation((select token from _tokens where label = 'link'))$$,
  'anyone signed in can accept a link-only invitation');
select is((select role from _accepted where label = 'link'), 'door_staff', 'the link grants the invited role');

-- The email match ignores case.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc06","role":"authenticated"}', true);
select lives_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'mixed'))$$,
  'the email check ignores letter case');

-- An active member cannot use an invitation to change their own role.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'spare'))$$,
  'P0001', 'already_member', 'an active member cannot accept an invitation (no self-promotion)');

-- People who were removed earlier come back on their existing row.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc04","role":"authenticated"}', true);
select lives_ok($$select * from public.accept_invitation('back-rrpp-token')$$,
  'a removed RRPP can come back as RRPP');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc05","role":"authenticated"}', true);
select lives_ok($$select * from public.accept_invitation('back-mgr-token')$$,
  'a removed RRPP can come back as manager (the code is cleared, so the check constraint holds)');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc07","role":"authenticated"}', true);
select lives_ok($$select * from public.accept_invitation('back-owner-token')$$,
  'a removed owner can come back as manager (keep_one_owner is not tripped)');

-- ---------------------------------------------------------------------------
-- Integrity (as postgres)
-- ---------------------------------------------------------------------------
reset role;

select is((select role = 'owner' and active from public.memberships
            where org_id = '00000000-0000-0000-0000-0000000000a0' and user_id = '00000000-0000-0000-0000-00000000cc01'), true,
  'the new owner is an active owner of org A');
select is((select accepted_by = '00000000-0000-0000-0000-00000000cc01' and accepted_at is not null from public.invitations
            where email = 'new-owner@test.dev'), true,
  'the invitation records who accepted it and when');
select is((select count(*) from public.memberships where user_id = '00000000-0000-0000-0000-00000000cc02'), 1::bigint,
  'accepting a link creates exactly one membership');
select is((select rrpp_code is null from public.memberships where user_id = '00000000-0000-0000-0000-00000000cc02'), true,
  'a brand-new membership never gets an RRPP code');

select is((select role::text from public.memberships where user_id = '00000000-0000-0000-0000-00000000aa04'), 'door_staff',
  'the refused self-promotion left the door staff role unchanged');
select is((select accepted_at is null from public.invitations
            where token_hash = encode(sha256(convert_to((select token from _tokens where label = 'spare'), 'UTF8')), 'hex')), true,
  'a refused attempt (already_member) did not use up the invitation');
select is((select accepted_at is null from public.invitations
            where token_hash = encode(sha256(convert_to('expired-token', 'UTF8')), 'hex')), true,
  'a refused attempt (expired) left the invitation untouched');
select is((select count(*) from public.memberships where org_id = '00000000-0000-0000-0000-0000000000c0'), 0::bigint,
  'nobody joined the suspended organization');
select is((select accepted_at is null from public.invitations
            where token_hash = encode(sha256(convert_to('suspended-token', 'UTF8')), 'hex')), true,
  'a refused attempt (suspended) did not use up the invitation');

select is((select id = '00000000-0000-0000-0000-00000000e004' and active and role = 'rrpp' and rrpp_code = 'RRPP1234'
             from public.memberships where org_id = '00000000-0000-0000-0000-0000000000a0' and user_id = '00000000-0000-0000-0000-00000000cc04'), true,
  'a returning RRPP keeps the same membership row and the same code');
select is((select id = '00000000-0000-0000-0000-00000000e005' and active and role = 'manager' and rrpp_code is null
             from public.memberships where org_id = '00000000-0000-0000-0000-0000000000a0' and user_id = '00000000-0000-0000-0000-00000000cc05'), true,
  'a returning RRPP invited as manager keeps the row, takes the new role, and loses the code');
select is((select id = '00000000-0000-0000-0000-00000000e007' and active and role = 'manager'
             from public.memberships where org_id = '00000000-0000-0000-0000-0000000000a0' and user_id = '00000000-0000-0000-0000-00000000cc07'), true,
  'a returning former owner takes the invited role on the same row');
select ok(exists (select 1 from public.memberships where org_id = '00000000-0000-0000-0000-0000000000a0' and role = 'owner' and active),
  'organization A still has an active owner');

-- Scoped to org A: audit_log is append-only, so invitations accepted by hand in the local
-- database (steps 1.5 and 1.6) survive the rollback and must not be counted here.
select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000a0'
              and action = 'invitation.accepted' and metadata ->> 'reactivated' = 'false'), 3::bigint,
  'three new members were audited as not reactivated');
select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000a0'
              and action = 'invitation.accepted' and metadata ->> 'reactivated' = 'true'), 3::bigint,
  'three returning members were audited as reactivated (refused attempts wrote nothing)');
select ok(not exists (select 1 from public.audit_log where metadata::text ~ '[0-9a-f]{64}'),
  'no audit entry contains a token or a token hash');

select * from finish();
rollback;
