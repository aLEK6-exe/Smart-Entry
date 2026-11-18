-- Tests for organization settings (step 1.7 Part B): update_organization and private.bank_details_shape_ok.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Not covered here: two owners saving at the same instant (the organization-row lock) and an owner who is
-- removed while waiting for that lock. Both need two connections, and a pgTAP file is a single transaction.
begin;
create extension if not exists pgtap with schema extensions;
select plan(63);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general): aa01 owner · aa02 manager · aa03 reviewer · aa04 door staff · aa05 RRPP
--                  aa06 second owner · aa07 former owner (removed, active = false)
-- Org B: bb01 owner.  Org D: suspended, ff01 owner.  dd01: platform admin, member of nothing.
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa03', 'authenticated', 'authenticated', 'reviewer-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa05', 'authenticated', 'authenticated', 'rrpp-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa06', 'authenticated', 'authenticated', 'owner2-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa07', 'authenticated', 'authenticated', 'removed-a@test.dev'),
  ('00000000-0000-0000-0000-00000000bb01', 'authenticated', 'authenticated', 'owner-b@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin@test.dev'),
  ('00000000-0000-0000-0000-00000000ff01', 'authenticated', 'authenticated', 'owner-d@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000dd01');

insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a', null),
  ('00000000-0000-0000-0000-0000000000b0', 'Org B', 'org-b', null),
  ('00000000-0000-0000-0000-0000000000d0', 'Org D', 'org-d', now());

insert into public.memberships (org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager',          true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff',       true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp',             true,  'RRPPCODE1'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa06', 'owner',            true,  null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'owner',            false, null),
  ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner',            true,  null);

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Anon Name', 'USD', '{}')$$, '42501',
  'permission denied for function update_organization', 'anon cannot update an organization');

-- ---------------------------------------------------------------------------
-- authenticated, but no signed-in user in the request
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'No User', 'USD', '{}')$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot update an organization');

-- ---------------------------------------------------------------------------
-- Owner of org A (aa01): the happy path
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);

select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access', 'USD',
  '{"bank":"Banco Familiar","holder":"Ana Gomez","account":"1234567","notes":"Line one\nLine two"}')$$,
  'owner saves name, currency and bank details together');
select is((select name from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), 'Under Access',
  'the name was saved');
select is((select default_currency::text from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), 'USD',
  'the default currency was saved');
select is((select bank_details from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'),
  '{"bank":"Banco Familiar","holder":"Ana Gomez","account":"1234567","notes":"Line one\nLine two"}'::jsonb,
  'the bank details were saved, line break in the notes included');

select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', '  Under Access Live  ', 'USD',
  '{"bank":"Banco Familiar","holder":"Ana Gomez","account":"1234567","notes":"Line one\nLine two"}')$$,
  'a name with spaces around it is accepted');
select is((select name from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), 'Under Access Live',
  'the name is stored trimmed');

-- ---------------------------------------------------------------------------
-- Owner of org A: refused input (valid values everywhere except the one under test)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'A', 'USD', '{}')$$, '22023',
  'name_invalid', 'a one-character name is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', null, 'USD', '{}')$$, '22023',
  'name_invalid', 'a null name is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', repeat('x', 101), 'USD', '{}')$$, '22023',
  'name_invalid', 'a 101-character name is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', '     ', 'USD', '{}')$$, '22023',
  'name_invalid', 'a name of only spaces is refused');

select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'usd', '{}')$$, '22023',
  'currency_invalid', 'a lower-case currency is refused (the database does not normalise it)');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'US', '{}')$$, '22023',
  'currency_invalid', 'a two-letter currency is refused (char(3) would have padded it)');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USDX', '{}')$$, '22023',
  'currency_invalid', 'a four-letter currency is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', '1AB', '{}')$$, '22023',
  'currency_invalid', 'a currency with a digit is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', null, '{}')$$, '22023',
  'currency_invalid', 'a null currency is refused');

select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', null)$$, '22023',
  'bank_details_invalid', 'null bank details are refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '[]')$$, '22023',
  'bank_details_invalid', 'bank details that are a list are refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '"text"')$$, '22023',
  'bank_details_invalid', 'bank details that are plain text are refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '{"iban":"x"}')$$, '22023',
  'bank_details_invalid', 'a key that is not bank, holder, account or notes is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '{"bank":5}')$$, '22023',
  'bank_details_invalid', 'a value that is not a string is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '{"bank":""}')$$, '22023',
  'bank_details_invalid', 'an empty value is refused (empty fields are left out, not stored)');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '{"bank":"   "}')$$, '22023',
  'bank_details_invalid', 'a value of only spaces is refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD',
  jsonb_build_object('bank', repeat('b', 101)))$$, '22023',
  'bank_details_invalid', 'a 101-character bank name is refused, never cut short');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD',
  jsonb_build_object('notes', repeat('n', 501)))$$, '22023',
  'bank_details_invalid', 'notes of 501 characters are refused');
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD',
  jsonb_build_object('bank', repeat('ñ', 101)))$$, '22023',
  'bank_details_invalid', 'lengths count characters: 101 two-byte characters are refused');

-- A refused save changes nothing, not even the parts that were fine.
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Should Not Stick', 'usd', '{}')$$, '22023',
  'currency_invalid', 'a save with one bad field is refused as a whole');
select is((select name from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), 'Under Access Live',
  'the refused save did not change the name');

-- ---------------------------------------------------------------------------
-- Owner of org A: the edges that are allowed
-- ---------------------------------------------------------------------------
select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', repeat('x', 100), 'USD',
  '{"bank":"Banco Familiar","holder":"Ana Gomez","account":"1234567","notes":"Line one\nLine two"}')$$,
  'a 100-character name is accepted');
select is((select length(name) from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), 100,
  'all 100 characters of the name were stored');

select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD',
  jsonb_build_object('bank', repeat('b', 100), 'holder', repeat('h', 100), 'account', repeat('a', 100), 'notes', repeat('n', 500)))$$,
  'every bank field at its longest (100, 100, 100 and 500) is accepted');

select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD',
  jsonb_build_object('bank', repeat('ñ', 100)))$$,
  'lengths count characters: 100 two-byte characters are accepted');

select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '{}')$$,
  'owner can clear the bank details back to not set yet');
select is((select bank_details from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), '{}'::jsonb,
  'cleared bank details are stored as {}');

select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'USD', '{}')$$,
  'saving the same values again is not an error');

-- ---------------------------------------------------------------------------
-- Owner of org A: the plain table path is closed, except accent_color
-- ---------------------------------------------------------------------------
select throws_ok($$update public.organizations set name = 'Direct write' where id = '00000000-0000-0000-0000-0000000000a0'$$,
  '42501', 'permission denied for table organizations', 'the owner cannot change the name with a plain update');
select throws_ok($$update public.organizations set bank_details = '{"bank":"Direct"}' where id = '00000000-0000-0000-0000-0000000000a0'$$,
  '42501', 'permission denied for table organizations', 'the owner cannot change the bank details with a plain update');
select throws_ok($$update public.organizations set default_currency = 'EUR' where id = '00000000-0000-0000-0000-0000000000a0'$$,
  '42501', 'permission denied for table organizations', 'the owner cannot change the currency with a plain update');
select lives_ok($$update public.organizations set accent_color = '#112233' where id = '00000000-0000-0000-0000-0000000000a0'$$,
  'the accent colour keeps its direct update grant');
select is((select accent_color from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), '#112233',
  'the accent colour was changed by the plain update');

-- ---------------------------------------------------------------------------
-- Second owner of org A (aa06): any owner can save
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa06","role":"authenticated"}', true);
select lives_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Under Access Live', 'PYG', '{}')$$,
  'a second owner can save too');
select is((select default_currency::text from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), 'PYG',
  'the second owner changed the currency');

-- ---------------------------------------------------------------------------
-- Everyone else is refused, with a valid payload, so only the role is being tested
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'a manager cannot update organization settings');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'a payment reviewer cannot update organization settings');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'door staff cannot update organization settings');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'an RRPP cannot update organization settings');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'a removed owner cannot update organization settings');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'the owner of org B cannot update org A');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000a0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'a platform admin cannot update settings through the browser');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.update_organization('00000000-0000-0000-0000-0000000000d0', 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot update it');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.update_organization(null, 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'a null organization is refused');
select throws_ok($$select public.update_organization(gen_random_uuid(), 'Hacked', 'USD', '{}')$$, '42501',
  'not allowed', 'an unknown organization is refused the same way as a foreign one');

-- ---------------------------------------------------------------------------
-- What is stored, and what was audited (read as the postgres role again)
-- ---------------------------------------------------------------------------
reset role;

select is((select name from public.organizations where id = '00000000-0000-0000-0000-0000000000a0'), 'Under Access Live',
  'org A ends with the name the owners saved, not any refused one');
select is((select count(*) from public.organizations
            where (id = '00000000-0000-0000-0000-0000000000b0' and name = 'Org B' and bank_details = '{}'::jsonb)
               or (id = '00000000-0000-0000-0000-0000000000d0' and name = 'Org D' and bank_details = '{}'::jsonb)), 2::bigint,
  'org B and the suspended org D were not touched');

select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'organization.updated'), 7::bigint,
  'seven real changes to org A were audited (the repeated save and every refusal wrote nothing)');
select is((select count(*) from public.audit_log
            where org_id in ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-0000000000d0')), 0::bigint,
  'refused attempts against other tenants and the suspended organization wrote nothing');

-- The entries below are read by position, so they are limited to org A. A development database can
-- already hold 'organization.updated' rows from real saves on the settings page (this test rolls
-- back its own rows, but not those). Without the org filter, `order by id` would start with them
-- and every offset would be shifted.
select is((select actor_id = '00000000-0000-0000-0000-00000000aa01'
                  and entity = 'organization'
                  and entity_id = '00000000-0000-0000-0000-0000000000a0'
                  and org_id = '00000000-0000-0000-0000-0000000000a0'
             from public.audit_log where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'organization.updated' order by id limit 1), true,
  'the first entry records who saved, and which organization');
select is((select metadata from public.audit_log where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'organization.updated' order by id limit 1),
  '{"changed":["name","default_currency","bank_details"],"bank_fields":["bank","holder","account","notes"]}'::jsonb,
  'the first save lists what changed and which bank fields, with no values');
select is((select metadata from public.audit_log where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'organization.updated' order by id limit 1 offset 1),
  '{"changed":["name"]}'::jsonb,
  'a save that only changes the name lists only the name, and no bank fields');
select is((select metadata from public.audit_log where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'organization.updated' order by id limit 1 offset 5),
  '{"changed":["bank_details"],"bank_fields":["bank"]}'::jsonb,
  'removing a bank field is logged by its key');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa06' and metadata = '{"changed":["default_currency"]}'::jsonb
             from public.audit_log where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'organization.updated' order by id limit 1 offset 6), true,
  'the second owner is the actor of their own change');
select ok(not exists (select 1 from public.audit_log where metadata::text ~ 'Banco|1234567|Gomez|Under Access|Line one'),
  'no audit entry contains a value from the settings');

select * from finish();
rollback;
