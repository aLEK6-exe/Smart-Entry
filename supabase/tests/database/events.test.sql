-- Tests for creating events (step 1.8 Part B): create_event, private.timezone_ok and the revoked INSERT grant.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Event short addresses are unique across ALL organizations, and a development database may already hold
-- real events made on the create form (step 1.8 Part C). Every address used here starts with 'pgtap-'
-- (or is the odd 3-letter 'zq9'), so a real event is very unlikely to be in the way.
--
-- Not covered here: two calls at the same instant (the organization-row lock, and a manager who is removed
-- while waiting for it) and two people taking the same short address at the same instant. Both need two
-- connections, and a pgTAP file is a single transaction.
begin;
create extension if not exists pgtap with schema extensions;
select plan(98);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general): aa01 owner · aa02 manager · aa03 reviewer · aa04 door staff · aa05 RRPP
--                  aa07 former owner (removed, active = false)
-- Org B: bb01 owner.  Org D: suspended, ff01 owner.
-- dd01: platform admin, member of nothing.  ee01: a stranger, member of nothing.
--
-- The payload used in most calls (only the value under test changes):
--   title 'Opening Night', starts '2026-12-05 22:00:00+00', ends '2026-12-06 04:00:00+00',
--   timezone 'America/Asuncion', currency 'USD'
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa03', 'authenticated', 'authenticated', 'reviewer-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa05', 'authenticated', 'authenticated', 'rrpp-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa07', 'authenticated', 'authenticated', 'removed-a@test.dev'),
  ('00000000-0000-0000-0000-00000000bb01', 'authenticated', 'authenticated', 'owner-b@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger@test.dev'),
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
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'owner',            false, null),
  ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner',            true,  null),
  ('00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner',            true,  null);

-- ---------------------------------------------------------------------------
-- private.timezone_ok (as the postgres role): an exact name in pg_timezone_names
-- ---------------------------------------------------------------------------
select is(private.timezone_ok('America/Asuncion'), true, 'America/Asuncion is a timezone');
select is(private.timezone_ok('UTC'), true, 'UTC is a timezone');
select is(private.timezone_ok('America/Argentina/Buenos_Aires'), true, 'a name with three parts is a timezone');
select is(private.timezone_ok('Mars/Olympus'), false, 'an invented name is not a timezone');
select is(private.timezone_ok('america/asuncion'), false, 'the letter case has to be exact');
select is(private.timezone_ok(' America/Asuncion'), false, 'spaces around the name are not ignored');
select is(private.timezone_ok('+03:00'), false, 'an offset is not a timezone name');
select is(private.timezone_ok(''), false, 'an empty name is not a timezone');
select is(private.timezone_ok(null), false, 'null is not a timezone (false, not null)');

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-anon', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'permission denied for function create_event', 'anon cannot create an event');

-- ---------------------------------------------------------------------------
-- authenticated, but no signed-in user in the request
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-no-user', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot create an event');

-- ---------------------------------------------------------------------------
-- Owner of org A (aa01): the happy path
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);

-- Called on its own (not inside lives_ok) so the id it returns can be kept and compared.
select set_config('events_test.opening_night', public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-opening-night',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')::text, true);
select is(current_setting('events_test.opening_night')::uuid, (select id from public.events where slug = 'pgtap-opening-night'),
  'create_event returns the id of the new event');
select is((select status::text from public.events where slug = 'pgtap-opening-night'), 'draft',
  'the new event is a draft');
select is((select listed_publicly from public.events where slug = 'pgtap-opening-night'), false,
  'the new event is not listed in the public agenda');
select is((select created_by from public.events where slug = 'pgtap-opening-night'), '00000000-0000-0000-0000-00000000aa01'::uuid,
  'created_by is the person who made the event');
select is((select org_id = '00000000-0000-0000-0000-0000000000a0' and title = 'Opening Night' from public.events where slug = 'pgtap-opening-night'), true,
  'the event belongs to org A and has the title given');
select is((select currency::text from public.events where slug = 'pgtap-opening-night'), 'USD',
  'the currency passed in is stored (the column default is PYG)');
select is((select timezone from public.events where slug = 'pgtap-opening-night'), 'America/Asuncion',
  'the timezone is stored as given');
select is((select starts_at = '2026-12-05 22:00:00+00'::timestamptz and ends_at = '2026-12-06 04:00:00+00'::timestamptz
             from public.events where slug = 'pgtap-opening-night'), true,
  'the start and end are stored as the instants given');

select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', '  Trimmed Title  ', 'pgtap-trimmed',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'UTC', 'EUR')$$,
  'a title with spaces around it is accepted');
select is((select title from public.events where slug = 'pgtap-trimmed'), 'Trimmed Title',
  'the title is stored trimmed');

-- ---------------------------------------------------------------------------
-- Owner of org A: the edges that are allowed
-- ---------------------------------------------------------------------------
select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Hi', 'pgtap-two-char-title',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$,
  'a 2-character title is accepted');
select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', repeat('ñ', 140), 'pgtap-long-title',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$,
  'a 140-character title is accepted (lengths count characters: 140 two-byte characters)');
select is((select length(title) from public.events where slug = 'pgtap-long-title'), 140,
  'all 140 characters of the title were stored');
select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-' || repeat('a', 54),
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$,
  'a 60-character short address is accepted');
select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'zq9',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$,
  'a 3-character short address is accepted');
select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-one-second',
  '2026-12-05 22:00:00+00', '2026-12-05 22:00:01+00', 'America/Asuncion', 'USD')$$,
  'an event that ends one second after it starts is accepted');
select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-past-event',
  '2020-01-10 22:00:00+00', '2020-01-11 04:00:00+00', 'America/Asuncion', 'USD')$$,
  'a draft that starts in the past is accepted (step 1.10 refuses to publish it)');

-- ---------------------------------------------------------------------------
-- Owner of org A: refused input (valid values everywhere except the one under test)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'A', 'pgtap-bad-title',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'title_invalid', 'a one-character title is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', null, 'pgtap-bad-title',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'title_invalid', 'a null title is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', repeat('x', 141), 'pgtap-bad-title',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'title_invalid', 'a 141-character title is refused, never cut short');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', '     ', 'pgtap-bad-title',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'title_invalid', 'a title of only spaces is refused');

select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', null,
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'a null short address is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', '',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'an empty short address is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'ab',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'a 2-character short address is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-' || repeat('a', 55),
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'a 61-character short address is refused (the table would allow up to 80)');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'Pgtap-Upper',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'capital letters in the short address are refused (not lower-cased for the caller)');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap_underscore',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'an underscore in the short address is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', '-pgtap-lead',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'a short address that starts with a hyphen is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-trail-',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'a short address that ends with a hyphen is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap--double',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'two hyphens in a row in the short address are refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap with space',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'a space in the short address is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', E'pgtap-newline\n',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'slug_invalid', 'a line break after the short address is refused');

select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-zone',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'Mars/Olympus', 'USD')$$, '22023',
  'timezone_invalid', 'an invented timezone is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-zone',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', '+03:00', 'USD')$$, '22023',
  'timezone_invalid', 'an offset instead of a timezone name is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-zone',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'america/asuncion', 'USD')$$, '22023',
  'timezone_invalid', 'a timezone with the wrong letter case is refused (not fixed for the caller)');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-zone',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', null, 'USD')$$, '22023',
  'timezone_invalid', 'a null timezone is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-zone',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', '', 'USD')$$, '22023',
  'timezone_invalid', 'an empty timezone is refused');

select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-dates',
  '2026-12-06 04:00:00+00', '2026-12-05 22:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'dates_invalid', 'an end before the start is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-dates',
  '2026-12-05 22:00:00+00', '2026-12-05 22:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'dates_invalid', 'an end equal to the start is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-dates',
  null, '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '22023',
  'dates_invalid', 'a missing start is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-dates',
  '2026-12-05 22:00:00+00', null, 'America/Asuncion', 'USD')$$, '22023',
  'dates_invalid', 'a missing end is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-dates',
  '2026-12-05 22:00:00+00', 'infinity', 'America/Asuncion', 'USD')$$, '22023',
  'dates_invalid', 'an end that is "infinity" is refused');

select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-currency',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'usd')$$, '22023',
  'currency_invalid', 'a lower-case currency is refused (the database does not normalise it)');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-currency',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'US')$$, '22023',
  'currency_invalid', 'a two-letter currency is refused (char(3) would have padded it)');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-currency',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USDX')$$, '22023',
  'currency_invalid', 'a four-letter currency is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-currency',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', '1AB')$$, '22023',
  'currency_invalid', 'a currency with a digit is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-currency',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', null)$$, '22023',
  'currency_invalid', 'a null currency is refused');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-bad-currency',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'US ')$$, '22023',
  'currency_invalid', 'a currency with a space in it is refused (it would pass as three characters)');

-- The first problem is the one reported: title, slug, timezone, dates, currency.
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'A', 'Bad Slug',
  '2026-12-06 04:00:00+00', '2026-12-05 22:00:00+00', 'Mars/Olympus', 'x')$$, '22023',
  'title_invalid', 'with everything wrong, the title is reported first');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-order',
  '2026-12-06 04:00:00+00', '2026-12-05 22:00:00+00', 'Mars/Olympus', 'x')$$, '22023',
  'timezone_invalid', 'with the timezone, dates and currency wrong, the timezone is reported first');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-order',
  '2026-12-06 04:00:00+00', '2026-12-05 22:00:00+00', 'America/Asuncion', 'x')$$, '22023',
  'dates_invalid', 'with the dates and currency wrong, the dates are reported first');

-- ---------------------------------------------------------------------------
-- Owner of org A: the short address is taken
-- ---------------------------------------------------------------------------
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Another Night', 'pgtap-opening-night',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '23505',
  'slug_taken', 'an address already used by one of the same organization''s events is slug_taken');

-- ---------------------------------------------------------------------------
-- Owner of org A: the plain table path is closed for creating and, since step 1.9a, for changing the title; deleting is still open
-- ---------------------------------------------------------------------------
select throws_ok($$insert into public.events (org_id, slug, title, starts_at, ends_at)
  values ('00000000-0000-0000-0000-0000000000a0', 'pgtap-direct', 'Direct', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00')$$,
  '42501', 'permission denied for table events', 'the owner cannot insert an event with a plain insert');
select throws_ok($$insert into public.events (org_id, slug, title, starts_at, ends_at, status, listed_publicly)
  values ('00000000-0000-0000-0000-0000000000a0', 'pgtap-direct', 'Direct', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'published', true)$$,
  '42501', 'permission denied for table events', 'nor one that is already published and listed');

select throws_ok($$update public.events set title = 'Edited by owner' where slug = 'pgtap-trimmed'$$,
  '42501', 'permission denied for table events', 'the owner can no longer change the title with a plain update (update_event does it, step 1.9a)');
select is((select title from public.events where slug = 'pgtap-trimmed'), 'Trimmed Title',
  'the plain update did not change the title');
select lives_ok($$delete from public.events where slug = 'pgtap-past-event'$$,
  'the owner can still delete a draft with a plain delete');
select is((select count(*) from public.events where slug = 'pgtap-past-event'), 0::bigint,
  'the deleted draft is gone');

-- ---------------------------------------------------------------------------
-- Manager of org A (aa02): can create, and cannot insert directly either
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);

select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Manager Event', 'pgtap-manager-event',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/New_York', 'PYG')$$,
  'a manager can create an event');
select is((select created_by from public.events where slug = 'pgtap-manager-event'), '00000000-0000-0000-0000-00000000aa02'::uuid,
  'created_by is the manager, not the owner');
select throws_ok($$insert into public.events (org_id, slug, title, starts_at, ends_at)
  values ('00000000-0000-0000-0000-0000000000a0', 'pgtap-direct', 'Direct', '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00')$$,
  '42501', 'permission denied for table events', 'the manager cannot insert an event with a plain insert');

-- ---------------------------------------------------------------------------
-- Everyone else is refused, with a valid payload, so only the role is being tested
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'a payment reviewer cannot create an event');
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'A', 'Bad Slug',
  '2026-12-06 04:00:00+00', '2026-12-05 22:00:00+00', 'Mars/Olympus', 'x')$$, '42501',
  'not allowed', 'authority comes first: a reviewer with bad values is told "not allowed", not what is wrong');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'door staff cannot create an event');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'an RRPP cannot create an event');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'a removed owner cannot create an event');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'a stranger who belongs to no organization cannot create an event');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'a platform admin cannot create an event through the browser');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000d0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot create an event');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000a0', 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'the owner of org B cannot create an event in org A');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.create_event(null, 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'a null organization is refused');
select throws_ok($$select public.create_event(gen_random_uuid(), 'Opening Night', 'pgtap-refused',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '42501',
  'not allowed', 'an unknown organization is refused the same way as a foreign one');
select throws_ok($$select public.create_event(gen_random_uuid(), 'A', 'Bad Slug',
  '2026-12-06 04:00:00+00', '2026-12-05 22:00:00+00', 'Mars/Olympus', 'x')$$, '42501',
  'not allowed', 'an unknown organization with bad values is still just "not allowed"');

-- ---------------------------------------------------------------------------
-- Owner of org B (bb01): an address used by another organization is taken, and their own event works
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.create_event('00000000-0000-0000-0000-0000000000b0', 'Opening Night', 'pgtap-opening-night',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'USD')$$, '23505',
  'slug_taken', 'an address already used in org A is slug_taken for org B (it is unique across all organizations)');
select lives_ok($$select public.create_event('00000000-0000-0000-0000-0000000000b0', 'Org B Event', 'pgtap-org-b-event',
  '2026-12-05 22:00:00+00', '2026-12-06 04:00:00+00', 'America/Asuncion', 'PYG')$$,
  'the owner of org B can create an event with an address that is free');

-- ---------------------------------------------------------------------------
-- What is stored, and what was audited (read as the postgres role again)
--
-- Made in org A: owner 8 (opening-night, trimmed, two-char-title, long-title, the 60-character one, zq9,
-- one-second, past-event) minus past-event deleted above, plus the manager's 1 = 8 events, 9 audit entries
-- (deleting an event does not touch its audit entry). Made in org B: 1. Nothing in org D.
-- ---------------------------------------------------------------------------
reset role;

select is((select count(*) from public.events where org_id = '00000000-0000-0000-0000-0000000000a0'), 8::bigint,
  'org A ends with the events its owner and manager created, and none from any refused call');
select is((select count(*) from public.events where org_id = '00000000-0000-0000-0000-0000000000b0'), 1::bigint,
  'org B has only the event its owner created');
select is((select count(*) from public.events where org_id = '00000000-0000-0000-0000-0000000000d0'), 0::bigint,
  'the suspended organization got no event');
select is((select count(*) from public.events where slug = 'pgtap-opening-night'), 1::bigint,
  'the refused duplicates left exactly one event with that address');
select is((select count(*) from public.events
            where org_id in ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-0000000000b0')
              and (status <> 'draft' or listed_publicly)), 0::bigint,
  'every event made through create_event is an unlisted draft');

select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000a0' and action = 'event.created'), 9::bigint,
  'nine events were made in org A, so nine audit entries (the delete and every refusal wrote nothing)');
select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000b0' and action = 'event.created'), 1::bigint,
  'one entry for the event made in org B');
select is((select count(*) from public.audit_log
            where org_id = '00000000-0000-0000-0000-0000000000d0'), 0::bigint,
  'the refused attempt against the suspended organization wrote nothing');
select is((select count(*) from public.audit_log
            where org_id in ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-0000000000b0',
                             '00000000-0000-0000-0000-0000000000d0')
              and action <> 'event.created'), 0::bigint,
  'no other kind of entry was written for these organizations');

select is((select a.actor_id = '00000000-0000-0000-0000-00000000aa01'
                  and a.entity = 'event'
                  and a.entity_id = e.id
                  and a.event_id = e.id
                  and a.org_id = e.org_id
             from public.audit_log a
             join public.events e on e.id = a.event_id
            where a.action = 'event.created' and e.slug = 'pgtap-opening-night'), true,
  'the entry records who made the event, which event (entity_id and event_id) and which organization');
select is((select a.metadata = jsonb_build_object('event_id', e.id, 'slug', e.slug)
             from public.audit_log a
             join public.events e on e.id = a.event_id
            where a.action = 'event.created' and e.slug = 'pgtap-opening-night'), true,
  'the entry carries the event id and the short address, nothing else (no title, dates or currency)');
select is((select a.actor_id
             from public.audit_log a
             join public.events e on e.id = a.event_id
            where a.action = 'event.created' and e.slug = 'pgtap-manager-event'), '00000000-0000-0000-0000-00000000aa02'::uuid,
  'the manager is the actor of their own event');

select * from finish();
rollback;
