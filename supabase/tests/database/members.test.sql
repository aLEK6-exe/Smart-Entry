-- Tests for team members (step 1.6 Part B): list_team_members, change_member_role, remove_member.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Not covered here: two owners demoting each other at the same instant (the organization-row lock).
-- That needs two connections, and a pgTAP file is a single transaction.
begin;
create extension if not exists pgtap with schema extensions;
select plan(78);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general):  f001 owner · f002 manager · f003 reviewer · f004 door · f005 rrpp (actors)
--                   f006 second owner · f007 removed · f008 second manager · f009/f010 RRPPs with codes
--                   f011/f012 door staff (targets)
-- Org B: one owner.  Org C: one owner + manager + door staff (last-owner rules).
-- Org D: suspended.  dd01: platform admin, member of nothing.
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa03', 'authenticated', 'authenticated', 'reviewer-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa05', 'authenticated', 'authenticated', 'rrpp-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa06', 'authenticated', 'authenticated', 'owner2-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa07', 'authenticated', 'authenticated', 'removed-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa08', 'authenticated', 'authenticated', 'manager2-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa09', 'authenticated', 'authenticated', 'rrpp2-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa10', 'authenticated', 'authenticated', 'rrpp3-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa11', 'authenticated', 'authenticated', 'door2-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa12', 'authenticated', 'authenticated', 'door3-a@test.dev'),
  ('00000000-0000-0000-0000-00000000bb01', 'authenticated', 'authenticated', 'owner-b@test.dev'),
  ('00000000-0000-0000-0000-00000000cc01', 'authenticated', 'authenticated', 'owner-c@test.dev'),
  ('00000000-0000-0000-0000-00000000cc02', 'authenticated', 'authenticated', 'manager-c@test.dev'),
  ('00000000-0000-0000-0000-00000000cc03', 'authenticated', 'authenticated', 'door-c@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin@test.dev'),
  ('00000000-0000-0000-0000-00000000ff01', 'authenticated', 'authenticated', 'owner-d@test.dev'),
  ('00000000-0000-0000-0000-00000000ff02', 'authenticated', 'authenticated', 'door-d@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000dd01');

insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a', null),
  ('00000000-0000-0000-0000-0000000000b0', 'Org B', 'org-b', null),
  ('00000000-0000-0000-0000-0000000000c0', 'Org C', 'org-c', null),
  ('00000000-0000-0000-0000-0000000000d0', 'Org D', 'org-d', now());

insert into public.memberships (id, org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager',          true,  null),
  ('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', true,  null),
  ('00000000-0000-0000-0000-00000000f004', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff',       true,  null),
  ('00000000-0000-0000-0000-00000000f005', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp',             true,  'RRPPCODE1'),
  ('00000000-0000-0000-0000-00000000f006', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa06', 'owner',            true,  null),
  ('00000000-0000-0000-0000-00000000f007', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'door_staff',       false, null),
  ('00000000-0000-0000-0000-00000000f008', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa08', 'manager',          true,  null),
  ('00000000-0000-0000-0000-00000000f009', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa09', 'rrpp',             true,  'RRPPCODE2'),
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa10', 'rrpp',             true,  'RRPPCODE3'),
  ('00000000-0000-0000-0000-00000000f011', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa11', 'door_staff',       true,  null),
  ('00000000-0000-0000-0000-00000000f012', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa12', 'door_staff',       true,  null),
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-0000000000c0', '00000000-0000-0000-0000-00000000cc01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-0000000000c0', '00000000-0000-0000-0000-00000000cc02', 'manager',          true,  null),
  ('00000000-0000-0000-0000-00000000f203', '00000000-0000-0000-0000-0000000000c0', '00000000-0000-0000-0000-00000000cc03', 'door_staff',       true,  null),
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-00000000f302', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff02', 'door_staff',       true,  null);

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000a0')$$, '42501',
  'permission denied for function list_team_members', 'anon cannot list team members');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f004', 'manager')$$, '42501',
  'permission denied for function change_member_role', 'anon cannot change a role');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f004')$$, '42501',
  'permission denied for function remove_member', 'anon cannot remove a member');

-- ---------------------------------------------------------------------------
-- authenticated, but no signed-in user in the request
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000a0')$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot list');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f004', 'manager')$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot change a role');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f004')$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot remove');

-- ---------------------------------------------------------------------------
-- Owner of org A (aa01)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);

select is((select count(*) from public.list_team_members('00000000-0000-0000-0000-0000000000a0')), 11::bigint,
  'owner lists the 11 active members of org A');
select is((select array_agg(r) from (select member_role::text as r from public.list_team_members('00000000-0000-0000-0000-0000000000a0') limit 2) s),
  array['owner', 'owner'], 'owners come first in the list');
select is((select member_email from public.list_team_members('00000000-0000-0000-0000-0000000000a0')
            where member_user_id = '00000000-0000-0000-0000-00000000aa04'), 'door-a@test.dev',
  'the list carries the email of each member');
select is((select count(*) from public.list_team_members('00000000-0000-0000-0000-0000000000a0')
            where member_user_id = '00000000-0000-0000-0000-00000000aa07'), 0::bigint,
  'a removed member is not listed');
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000b0')$$, '42501',
  'not allowed', 'owner A cannot list the team of org B');
select throws_ok($$select * from public.list_team_members(null)$$, '42501',
  'not allowed', 'a null organization is refused');

select lives_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f011', 'manager')$$,
  'owner can promote door staff to manager');
select lives_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f009', 'door_staff')$$,
  'owner can move an RRPP to door staff');
select lives_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f008', 'manager')$$,
  'giving someone the role they already have is not an error');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f004', null)$$, '22023',
  'role_invalid', 'a null role is refused');
select throws_ok($$select public.change_member_role(gen_random_uuid(), 'manager')$$, 'P0002',
  'member_not_found', 'changing an unknown member says not found');
select throws_ok($$select public.change_member_role(null, 'manager')$$, 'P0002',
  'member_not_found', 'changing a null member says not found');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f007', 'manager')$$, 'P0001',
  'already_removed', 'a removed member cannot be given a role');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f101', 'manager')$$, '42501',
  'not allowed', 'owner A cannot change the owner of org B');

select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f007')$$, 'P0001',
  'already_removed', 'removing someone already removed says so');
select throws_ok($$select public.remove_member(gen_random_uuid())$$, 'P0002',
  'member_not_found', 'removing an unknown member says not found');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f101')$$, '42501',
  'not allowed', 'owner A cannot remove the owner of org B');
select lives_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f010')$$,
  'owner can remove an RRPP');
select lives_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f006')$$,
  'owner can remove another owner while one remains');

-- A removed owner loses access at once.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa06","role":"authenticated"}', true);
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000a0')$$, '42501',
  'not allowed', 'a removed owner can no longer list the team');

-- ---------------------------------------------------------------------------
-- Manager of org A (aa02): anyone except owners
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);

select is((select count(*) from public.list_team_members('00000000-0000-0000-0000-0000000000a0')), 9::bigint,
  'manager lists the 9 members still active');
select lives_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f008', 'door_staff')$$,
  'manager can change another manager');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f001', 'manager')$$, '42501',
  'not allowed', 'manager cannot change an owner');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f003', 'owner')$$, '42501',
  'not allowed', 'manager cannot give the owner role');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f002', 'owner')$$, '42501',
  'not allowed', 'manager cannot promote themselves to owner');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f001')$$, '42501',
  'not allowed', 'manager cannot remove an owner');
select lives_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f012')$$,
  'manager can remove door staff');

-- ---------------------------------------------------------------------------
-- Reviewer, door staff and RRPP of org A: no access to the team
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000a0')$$, '42501',
  'not allowed', 'a payment reviewer cannot list the team');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f004', 'manager')$$, '42501',
  'not allowed', 'a payment reviewer cannot change a role');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f004')$$, '42501',
  'not allowed', 'a payment reviewer cannot remove anyone');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000a0')$$, '42501',
  'not allowed', 'door staff cannot list the team');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f003', 'manager')$$, '42501',
  'not allowed', 'door staff cannot change a role');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f003')$$, '42501',
  'not allowed', 'door staff cannot remove anyone');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000a0')$$, '42501',
  'not allowed', 'an RRPP cannot list the team');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f003', 'manager')$$, '42501',
  'not allowed', 'an RRPP cannot change a role');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f003')$$, '42501',
  'not allowed', 'an RRPP cannot remove anyone');

-- ---------------------------------------------------------------------------
-- Owner of org B: another tenant
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000a0')$$, '42501',
  'not allowed', 'owner B cannot list the team of org A');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f004', 'manager')$$, '42501',
  'not allowed', 'owner B cannot change a member of org A');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f004')$$, '42501',
  'not allowed', 'owner B cannot remove a member of org A');

-- ---------------------------------------------------------------------------
-- Platform admin (member of nothing): reads, does not change the team
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select is((select count(*) from public.list_team_members('00000000-0000-0000-0000-0000000000a0')), 8::bigint,
  'a platform admin can list the team of any organization');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f004', 'manager')$$, '42501',
  'not allowed', 'a platform admin cannot change a role');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f004')$$, '42501',
  'not allowed', 'a platform admin cannot remove anyone');

-- ---------------------------------------------------------------------------
-- Owner of the suspended org D: a suspended organization loses all member access
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select * from public.list_team_members('00000000-0000-0000-0000-0000000000d0')$$, '42501',
  'not allowed', 'a suspended organization cannot list its team');
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f302', 'manager')$$, '42501',
  'not allowed', 'a suspended organization cannot change a role');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f302')$$, '42501',
  'not allowed', 'a suspended organization cannot remove anyone');

-- ---------------------------------------------------------------------------
-- Org C: the last owner
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc01","role":"authenticated"}', true);
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f201', 'manager')$$, 'P0001',
  'last_owner', 'the only owner cannot demote themselves');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f201')$$, 'P0001',
  'last_owner', 'the only owner cannot remove themselves');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc02","role":"authenticated"}', true);
select throws_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f201', 'manager')$$, '42501',
  'not allowed', 'a manager gets not allowed (not last_owner) when touching the only owner');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f201')$$, '42501',
  'not allowed', 'a manager cannot remove the only owner either');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc01","role":"authenticated"}', true);
select lives_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f202', 'owner')$$,
  'an owner can promote a manager to owner');
select lives_ok($$select public.change_member_role('00000000-0000-0000-0000-00000000f201', 'manager')$$,
  'with a second owner in place, an owner can step down');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc02","role":"authenticated"}', true);
select lives_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f201')$$,
  'the new owner can remove the former owner (now a manager)');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-00000000f202')$$, 'P0001',
  'last_owner', 'and is now the only owner, who cannot remove themselves');

-- ---------------------------------------------------------------------------
-- Integrity (as postgres)
-- ---------------------------------------------------------------------------
reset role;

select is((select role::text from public.memberships where id = '00000000-0000-0000-0000-00000000f011'), 'manager',
  'the promoted door staff member is a manager');
select is((select role = 'door_staff' and rrpp_code is null from public.memberships where id = '00000000-0000-0000-0000-00000000f009'), true,
  'moving an RRPP to door staff clears the code');
select is((select not active and role = 'rrpp' and rrpp_code = 'RRPPCODE3' from public.memberships where id = '00000000-0000-0000-0000-00000000f010'), true,
  'a removed RRPP keeps the row, the role and the code (so coming back keeps the same code)');
select is((select not active from public.memberships where id = '00000000-0000-0000-0000-00000000f006'), true,
  'the removed owner is kept as an inactive row, not deleted');
select is((select role::text from public.memberships where id = '00000000-0000-0000-0000-00000000f008'), 'door_staff',
  'the manager changed another manager to door staff');
select is((select not active from public.memberships where id = '00000000-0000-0000-0000-00000000f012'), true,
  'the manager removed the door staff member');
select is((select count(*) from public.memberships
            where (id = '00000000-0000-0000-0000-00000000f001' and role = 'owner' and active)
               or (id = '00000000-0000-0000-0000-00000000f002' and role = 'manager' and active)
               or (id = '00000000-0000-0000-0000-00000000f003' and role = 'payment_reviewer' and active)
               or (id = '00000000-0000-0000-0000-00000000f004' and role = 'door_staff' and active)), 4::bigint,
  'refused attempts changed nothing: owner, manager, reviewer and door staff are as they were');
select ok(exists (select 1 from public.memberships
                  where org_id = '00000000-0000-0000-0000-0000000000a0' and role = 'owner' and active),
  'organization A still has an active owner');

select is((select count(*) from public.memberships
            where org_id = '00000000-0000-0000-0000-0000000000c0' and role = 'owner' and active), 1::bigint,
  'organization C ends with exactly one active owner');
select is((select user_id from public.memberships
            where org_id = '00000000-0000-0000-0000-0000000000c0' and role = 'owner' and active),
  '00000000-0000-0000-0000-00000000cc02'::uuid, 'and it is the promoted manager');
select is((select not active from public.memberships where id = '00000000-0000-0000-0000-00000000f201'), true,
  'the former owner of C was removed');
select is((select count(*) from public.memberships
            where (id = '00000000-0000-0000-0000-00000000f301' and role = 'owner' and active)
               or (id = '00000000-0000-0000-0000-00000000f302' and role = 'door_staff' and active)
               or (id = '00000000-0000-0000-0000-00000000f101' and role = 'owner' and active)), 3::bigint,
  'the suspended organization and organization B were not touched');

-- Audit log
select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'member.role_changed'), 3::bigint,
  'three role changes in org A were audited (the no-op and the refusals wrote nothing)');
select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'member.removed'), 3::bigint,
  'three removals in org A were audited (refusals wrote nothing)');
select is((select count(*) from public.audit_log where org_id = '00000000-0000-0000-0000-0000000000c0'), 3::bigint,
  'org C audited exactly its two role changes and one removal');
select is((select count(*) from public.audit_log
            where org_id in ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-0000000000d0')), 0::bigint,
  'refused attempts against other tenants and the suspended organization wrote nothing');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa01'
                  and metadata ->> 'from' = 'rrpp' and metadata ->> 'to' = 'door_staff'
                  and (metadata ->> 'rrpp_code_cleared')::boolean
                  and metadata ->> 'user_id' = '00000000-0000-0000-0000-00000000aa09'
             from public.audit_log
            where action = 'member.role_changed' and entity_id = '00000000-0000-0000-0000-00000000f009'), true,
  'the role change records who did it, from and to, whether the code was cleared, and whose membership');
select is((select actor_id from public.audit_log
            where action = 'member.removed' and entity_id = '00000000-0000-0000-0000-00000000f012'),
  '00000000-0000-0000-0000-00000000aa02'::uuid, 'a removal records the manager who did it');
select ok(not exists (select 1 from public.audit_log where metadata::text like '%@%'),
  'no audit entry contains an email address');

select * from finish();
rollback;
