-- Tests for "organizations are created by the platform"
-- (20261218120000_platform_creates_organizations.sql): admin_create_organization and
-- admin_invite_owner, and the removal of create_organization.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-000000af0101', 'authenticated', 'authenticated', 'porg-admin@test.dev'),
  ('00000000-0000-0000-0000-000000af0102', 'authenticated', 'authenticated', 'porg-owner@test.dev'),
  ('00000000-0000-0000-0000-000000af0103', 'authenticated', 'authenticated', 'porg-other@test.dev');
insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-000000af0101');

-- Tokens returned by the functions are parked here so tests can use them.
create temp table _tokens (label text primary key, token text not null);
grant all on _tokens to authenticated;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------
select hasnt_function('public', 'create_organization', array['text', 'text'],
  'a signed-in person can no longer create an organization by themselves');
select ok(not has_function_privilege('anon', 'public.admin_create_organization(text,text,text,integer)', 'execute'),
  'anonymous cannot create organizations');
select ok(not has_function_privilege('anon', 'public.admin_invite_owner(uuid,text,integer)', 'execute'),
  'anonymous cannot issue owner invitations');
select ok(not has_function_privilege('authenticated', 'private.issue_owner_invitation(uuid,uuid,text,integer)', 'execute'),
  'the shared part is not callable from the browser, where the caller would not be checked');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000af0103","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.admin_create_organization('Porg Crew', 'porg-test-crew', 'porg-other@test.dev')$$,
  '42501', 'not allowed', 'a signed-in person who is no platform admin cannot create an organization');
select throws_ok(
  $$select * from public.admin_invite_owner('00000000-0000-0000-0000-000000af0999', 'porg-other@test.dev')$$,
  '42501', 'not allowed', 'nor issue an owner invitation, and learns nothing about which organizations exist');

-- ---------------------------------------------------------------------------
-- The platform admin creates an organization and names its owner
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000af0101","role":"authenticated"}', true);

select throws_ok(
  $$select * from public.admin_create_organization('Porg Crew', 'porg-test-crew', 'not-an-email')$$,
  '22023', 'invalid_email', 'the owner''s email must look like one');
select throws_ok(
  $$select * from public.admin_create_organization('Porg Crew', 'porg-test-crew', null)$$,
  '22023', 'invalid_email', 'and it is required: an owner link anyone could use would give the organization away');
select throws_ok(
  $$select * from public.admin_create_organization('Porg Crew', 'porg-test-crew', 'porg-owner@test.dev', 0)$$,
  '22023', 'invalid_expiry', 'the link must last between 1 and 30 days');
select is((select count(*) from public.organizations where slug = 'porg-test-crew'), 0::bigint,
  'a refused call leaves no organization behind');

select lives_ok(
  $$insert into _tokens select 'first', invite_token
    from public.admin_create_organization('Porg Crew', 'porg-test-crew', '  Porg-Owner@Test.dev ')$$,
  'the platform admin creates an organization and names its owner by email');
select matches((select token from _tokens where label = 'first'), '^[0-9a-f]{64}$',
  'the owner link''s token is 64 hex characters, returned once');
select is((select name from public.organizations where slug = 'porg-test-crew'), 'Porg Crew',
  'the organization exists');
select results_eq(
  $$select i.role::text, i.email from public.invitations i
    join public.organizations o on o.id = i.org_id
    where o.slug = 'porg-test-crew' and i.accepted_at is null and i.cancelled_at is null$$,
  $$values ('owner', 'porg-owner@test.dev')$$,
  'one owner invitation is waiting, bound to the email (trimmed and lower-cased)');

select throws_ok(
  $$select * from public.admin_create_organization('Porg Crew Again', 'porg-test-crew', 'porg-other@test.dev')$$,
  '23505', null, 'a taken short address is refused');
select throws_ok(
  $$select * from public.admin_create_organization('Porg Crew', 'Bad Slug', 'porg-other@test.dev')$$,
  '23514', null, 'a short address the table refuses is refused');
select throws_ok(
  $$select * from public.admin_invite_owner('00000000-0000-0000-0000-000000af0999', 'porg-owner@test.dev')$$,
  'P0002', 'org_not_found', 'an owner invitation needs an organization that exists');

-- ---------------------------------------------------------------------------
-- The link belongs to the named email, and a new link replaces the old one
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000af0103","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'first'))$$,
  'P0001', 'email_mismatch', 'somebody else cannot take the organization with the owner''s link');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000af0101","role":"authenticated"}', true);
select lives_ok(
  $$insert into _tokens select 'second', t.invite_token
    from public.admin_invite_owner((select id from public.organizations where slug = 'porg-test-crew'),
                                   'porg-owner@test.dev') t$$,
  'the platform admin can issue the owner link again while there is no owner');
select is(
  (select count(i.id) from public.invitations i
   join public.organizations o on o.id = i.org_id
   where o.slug = 'porg-test-crew' and i.accepted_at is null and i.cancelled_at is null),
  1::bigint, 'still one live owner invitation: the new one');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000af0102","role":"authenticated"}', true);
select is((select count(*) from public.organizations where slug = 'porg-test-crew'), 0::bigint,
  'before accepting, the named owner cannot see the organization');
select throws_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'first'))$$,
  'P0002', 'invitation_not_found', 'the replaced link stops working');
select lives_ok(
  $$select * from public.accept_invitation((select token from _tokens where label = 'second'))$$,
  'the named owner accepts the current link');
select is(
  (select m.role::text from public.memberships m
   join public.organizations o on o.id = m.org_id
   where o.slug = 'porg-test-crew' and m.user_id = '00000000-0000-0000-0000-000000af0102'),
  'owner', 'and is the organization''s owner');
select is((select count(*) from public.organizations where slug = 'porg-test-crew'), 1::bigint,
  'and can open it');

-- ---------------------------------------------------------------------------
-- Once there is an owner, the platform admin cannot add another
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000af0101","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.admin_invite_owner((select id from public.organizations where slug = 'porg-test-crew'),
                                           'porg-other@test.dev')$$,
  'P0001', 'organization_has_owner', 'an organization with an owner gets no owner invitation from the platform');
select is(public.is_platform_admin(), true, 'the platform admin is still only that');

reset role;

-- ---------------------------------------------------------------------------
-- What is left in the tables (as postgres)
-- ---------------------------------------------------------------------------
select is(
  (select count(*) from public.memberships m
   join public.organizations o on o.id = m.org_id where o.slug = 'porg-test-crew'),
  1::bigint, 'the organization has exactly one member: the platform admin never became one');
select is(
  (select count(*) from public.invitations i
   join public.organizations o on o.id = i.org_id
   where o.slug = 'porg-test-crew' and i.accepted_at is null and i.cancelled_at is null),
  0::bigint, 'the refused invitation left nothing behind, and no owner link is waiting');
select is(
  (select count(*) from public.invitations i
   join public.organizations o on o.id = i.org_id
   where o.slug = 'porg-test-crew' and i.token_hash !~ '^[0-9a-f]{64}$'),
  0::bigint, 'only hashes of the tokens are stored');
select is(
  (select count(*) from public.invitations i, _tokens t where i.token_hash = t.token),
  0::bigint, 'and never a token itself');
select results_eq(
  $$select a.action from public.audit_log a
    join public.organizations o on o.id = a.org_id
    where o.slug = 'porg-test-crew' order by a.id$$,
  array['organization.created', 'invitation.created', 'invitation.created', 'invitation.accepted'],
  'the audit trail records the creation, both links and the acceptance');

select * from finish();
rollback;
