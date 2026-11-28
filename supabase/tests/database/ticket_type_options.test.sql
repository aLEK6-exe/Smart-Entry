-- Tests for ticket type options (step 1.12 Part 2.1): set_ticket_type_options, the last-place sort_order of
-- create_ticket_type, the two named table checks and the revoked UPDATE (and dropped policy) of ticket_types.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of src/lib/ticket-type-options.ts (the spec
-- of this part). pgTAP cannot run TypeScript, so "every message goes through the real mapTicketTypeOptionsError"
-- is checked outside this file, by a script that reads every `raise exception` of the migration and feeds it to
-- mapTicketTypeOptionsError (the same way as for 1.11).
--
-- Event short addresses are unique across ALL organizations: every address here starts with 'pgtap-to-'. Events are
-- made with create_event (postgres role, owner's claims), statuses set directly; ticket types are inserted as the
-- postgres role (the browser has no INSERT grant). "No UPDATE ran" is proved with the row's ctid, not updated_at
-- (inside one transaction now() never moves).
--
-- Not covered (needs two connections): the organization, event and ticket type row locks; a manager removed or an
-- organization suspended while a call waits.
begin;
create extension if not exists pgtap with schema extensions;
select plan(88);

-- Fixtures. Org A: aa01 owner, aa02 manager, aa03 reviewer, aa04 door staff, aa05 RRPP, aa07 removed owner.
-- Org D: ff01 owner (suspended after its event is made). dd01 platform admin. ee01 stranger.
-- Events (settings to.*): draft1 (types 0701 Alpha, 0702 Beta, 0703 Gamma, all tied at sort_order 0), draft2 (0711),
-- pub1 (0721), closed1 (0731), endedev (0741), cancelledev (0751), d (0761, org D).
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa03', 'authenticated', 'authenticated', 'reviewer-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa05', 'authenticated', 'authenticated', 'rrpp-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa07', 'authenticated', 'authenticated', 'removed-a@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin@test.dev'),
  ('00000000-0000-0000-0000-00000000ee01', 'authenticated', 'authenticated', 'stranger@test.dev'),
  ('00000000-0000-0000-0000-00000000ff01', 'authenticated', 'authenticated', 'owner-d@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000dd01');
insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a', null),
  ('00000000-0000-0000-0000-0000000000d0', 'Org D', 'org-d', null);
insert into public.memberships (org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp', true, 'RRPPCODE1'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'owner', false, null),
  ('00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner', true, null);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select set_config('to.draft1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TO draft1', 'pgtap-to-draft1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('to.draft2', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TO draft2', 'pgtap-to-draft2', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('to.pub1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TO pub1', 'pgtap-to-pub1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('to.closed1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TO closed1', 'pgtap-to-closed1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('to.endedev', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TO endedev', 'pgtap-to-endedev', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('to.cancelledev', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TO cancelledev', 'pgtap-to-cancelledev', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('to.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'TO d', 'pgtap-to-d', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published' where id = current_setting('to.pub1')::uuid;
update public.events set status = 'sales_closed' where id = current_setting('to.closed1')::uuid;
update public.events set status = 'ended' where id = current_setting('to.endedev')::uuid;
update public.events set status = 'cancelled' where id = current_setting('to.cancelledev')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-000000000701', current_setting('to.draft1')::uuid, 'Alpha', 1000, 10),
  ('00000000-0000-0000-0000-000000000702', current_setting('to.draft1')::uuid, 'Beta', 1000, 10),
  ('00000000-0000-0000-0000-000000000703', current_setting('to.draft1')::uuid, 'Gamma', 1000, 10),
  ('00000000-0000-0000-0000-000000000711', current_setting('to.draft2')::uuid, 'Other event', 1000, 10),
  ('00000000-0000-0000-0000-000000000721', current_setting('to.pub1')::uuid, 'Pub one', 1000, 10),
  ('00000000-0000-0000-0000-000000000731', current_setting('to.closed1')::uuid, 'Closed one', 1000, 10),
  ('00000000-0000-0000-0000-000000000741', current_setting('to.endedev')::uuid, 'Ended one', 1000, 10),
  ('00000000-0000-0000-0000-000000000751', current_setting('to.cancelledev')::uuid, 'Cancelled one', 1000, 10),
  ('00000000-0000-0000-0000-000000000761', current_setting('to.d')::uuid, 'D one', 1000, 10);

-- The two named table checks exist (the mapper already knows both names).
select is((select count(*) from pg_constraint where conrelid = 'public.ticket_types'::regclass and conname = 'ticket_types_sale_window_check'), 1::bigint,
  'the window check is named ticket_types_sale_window_check');
select is((select count(*) from pg_constraint where conrelid = 'public.ticket_types'::regclass and conname = 'ticket_types_max_per_order_check'), 1::bigint,
  'the max-against-min check is named ticket_types_max_per_order_check');

-- anon, and a request with no signed-in user
set local role anon;
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'permission denied for function set_ticket_type_options', 'anon cannot call set_ticket_type_options');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '28000',
  'not authenticated', 'a request without a signed-in user is refused');

-- Refused: reviewer, door staff, RRPP, stranger, removed owner, owner of a suspended organization, platform admin, unknown id.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'reviewer is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'door staff is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'RRPP is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'a stranger is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'a removed owner is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000761'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'an owner of a suspended organization is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'a platform admin (goes through the server) is not allowed');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000999'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '42501',
  'not allowed', 'an unknown ticket type answers not allowed (no probing of ids)');
reset role;
select is((select count(*) from public.audit_log where action = 'ticket_type.updated' and entity_id::text like '00000000-0000-0000-0000-000000000%'), 0::bigint, 'nothing so far wrote an audit entry for these ticket types');

-- Owner and manager can set the options; draft, published and sales_closed work.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$,
  'an owner can set the options on a draft event');
reset role;
select is((select to_char(sale_starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || '|' || coalesce(to_char(sale_ends_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI'), '~') || '|' || min_per_order::text || '|' || coalesce(max_per_order::text, '~') || '|' || visibility::text || '|' || coalesce(perk_label, '~') from public.ticket_types where id = '00000000-0000-0000-0000-000000000701'::uuid), '2027-01-01 10:00|2027-01-02 10:00|2|6|link_only|VIP', 'the six values were stored');
select is((select metadata -> 'changed' from public.audit_log where action = 'ticket_type.updated' and entity_id = '00000000-0000-0000-0000-000000000701'::uuid), '["sale_starts_at","sale_ends_at","min_per_order","max_per_order","visibility","perk_label"]'::jsonb, 'one audit entry lists the six field names');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000702'::uuid, null, null, 1, null, 'rrpp_only', null)$$,
  'a manager can set the options (only the visibility changes)');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000721'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$,
  'on a published event');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000731'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$,
  'on a sales_closed event');
reset role;
select is((select coalesce(to_char(sale_starts_at, 'x'), '') || '|' || coalesce(to_char(sale_ends_at, 'x'), '~') || '|' || min_per_order::text || '|' || coalesce(max_per_order::text, '~') || '|' || visibility::text || '|' || coalesce(perk_label, '~') from public.ticket_types where id = '00000000-0000-0000-0000-000000000702'::uuid), '|~|1|~|rrpp_only|~', 'null window, minimum 1, no maximum, no label are stored'); 
select is((select metadata -> 'changed' from public.audit_log where action = 'ticket_type.updated' and entity_id = '00000000-0000-0000-0000-000000000702'::uuid), '["visibility"]'::jsonb, 'only the field that changed is listed');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000741'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '55000',
  'event_locked', 'an ended event is event_locked');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000751'::uuid, '2027-01-01 10:00+00', '2027-01-02 10:00+00', 2, 6, 'link_only', 'VIP')$$, '55000',
  'event_locked', 'a cancelled event is event_locked');
reset role;
select is((select count(*) from public.ticket_types where id in ('00000000-0000-0000-0000-000000000741'::uuid, '00000000-0000-0000-0000-000000000751'::uuid) and (visibility <> 'public' or perk_label is not null)), 0::bigint, 'and nothing was written there');

-- Bad values, each with its own message; the first problem in the order of the form wins.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-03-01 10:00+00', '2027-03-01 10:00+00', 1, null, 'public', null)$$, '22023',
  'sale_window_invalid', 'an end equal to the start is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-03-02 10:00+00', '2027-03-01 10:00+00', 1, null, 'public', null)$$, '22023',
  'sale_window_invalid', 'an end before the start is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, 'infinity', null, 1, null, 'public', null)$$, '22023',
  'sale_window_invalid', 'infinity is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, '-infinity', 1, null, 'public', null)$$, '22023',
  'sale_window_invalid', '-infinity is refused');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-03-01 10:00+00', null, 1, null, 'public', null)$$,
  'a start alone is fine');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, '2027-03-01 10:00+00', 1, null, 'public', null)$$,
  'an end alone is fine (and it may be after the event ends)');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, null, null, 'public', null)$$, '22023',
  'min_per_order_invalid', 'a null minimum is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 0, null, 'public', null)$$, '22023',
  'min_per_order_invalid', 'a minimum of 0 is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 100001, null, 'public', null)$$, '22023',
  'min_per_order_invalid', 'a minimum above 100,000 is refused');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 100000, null, 'public', null)$$,
  'a minimum of 100,000 is fine (it is not compared with the quantity of 10)');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 5, 4, 'public', null)$$, '22023',
  'max_per_order_invalid', 'a maximum below the minimum is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, 0, 'public', null)$$, '22023',
  'max_per_order_invalid', 'a maximum of 0 is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, 100001, 'public', null)$$, '22023',
  'max_per_order_invalid', 'a maximum above 100,000 is refused');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 5, 5, 'public', null)$$,
  'a maximum equal to the minimum is fine');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, null, 'secret', null)$$, '22023',
  'visibility_invalid', 'an unknown visibility word is visibility_invalid, not 22P02');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, null, null, null)$$, '22023',
  'visibility_invalid', 'a null visibility is refused');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, null, 'public', repeat('x', 41))$$, '22023',
  'perk_label_invalid', 'a label of 41 characters is refused, never cut');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, null, 'public', repeat('x', 40))$$,
  'a label of 40 characters is fine');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, null, 'public', repeat('🎉', 40))$$,
  '40 emoji are 40 characters');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, null, 'public', repeat('🎉', 41))$$, '22023',
  'perk_label_invalid', '41 emoji are too many');
-- Order of the checks.
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, '2027-03-02 10:00+00', '2027-03-01 10:00+00', 0, 5, 'secret', repeat('x', 41))$$, '22023',
  'sale_window_invalid', 'window before min, max, visibility and label');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 0, 5, 'secret', repeat('x', 41))$$, '22023',
  'min_per_order_invalid', 'min before max, visibility and label');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 5, 4, 'secret', repeat('x', 41))$$, '22023',
  'max_per_order_invalid', 'max before visibility and label');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000701'::uuid, null, null, 1, null, 'secret', repeat('x', 41))$$, '22023',
  'visibility_invalid', 'visibility before label');
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000741'::uuid, '2027-03-02 10:00+00', '2027-03-01 10:00+00', 0, 5, 'secret', repeat('x', 41))$$, '55000',
  'event_locked', 'event_locked outranks bad values');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000741'::uuid, '2027-03-02 10:00+00', '2027-03-01 10:00+00', 0, 5, 'secret', repeat('x', 41))$$, '42501',
  'not allowed', 'not allowed outranks event_locked and bad values');
reset role;
select is((select count(*) from public.audit_log where action = 'ticket_type.updated' and entity_id = '00000000-0000-0000-0000-000000000701'::uuid), 7::bigint, 'refused calls wrote no audit entry: Alpha has exactly one entry per lives_ok that changed something (seven)');

-- Stored cleaned; a repeat changes nothing (ctid), writes no audit entry; a blank label is none.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000703'::uuid, '2027-03-01 10:00+00', '2027-03-02 10:00+00', 3, 9, 'link_only', '  Free   drink ')$$,
  'a label with extra spaces is accepted');
reset role;
select is((select perk_label from public.ticket_types where id = '00000000-0000-0000-0000-000000000703'::uuid), 'Free drink', 'and is stored trimmed with inner whitespace collapsed');
create temp table ctid_before as select ctid::text as c from public.ticket_types where id = '00000000-0000-0000-0000-000000000703'::uuid;
select set_config('to.audit_n', (select count(*) from public.audit_log where entity_id = '00000000-0000-0000-0000-000000000703'::uuid)::text, true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000703'::uuid, '2027-03-01 10:00+00', '2027-03-02 10:00+00', 3, 9, 'link_only', 'Free drink')$$,
  'the same options again are a success');
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000703'::uuid, '2027-03-01 10:00+00', '2027-03-02 10:00+00', 3, 9, 'link_only', 'Free 	 drink')$$,
  'the same label with other spacing is the same value');
reset role;
select is((select ctid::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000703'::uuid), (select c from ctid_before), 'a repeat ran no UPDATE (same ctid)');
select is((select count(*) from public.audit_log where entity_id = '00000000-0000-0000-0000-000000000703'::uuid)::text, current_setting('to.audit_n'), 'and wrote no audit entry');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000703'::uuid, '2027-03-01 10:00+00', '2027-03-02 10:00+00', 3, 9, 'link_only', '   ')$$,
  'a blank label is accepted');
reset role;
select is((select perk_label from public.ticket_types where id = '00000000-0000-0000-0000-000000000703'::uuid), null, 'and means none (null)');
select is((select metadata -> 'changed' from public.audit_log where action = 'ticket_type.updated' and entity_id = '00000000-0000-0000-0000-000000000703'::uuid order by created_at desc, id desc limit 1), '["perk_label"]'::jsonb, 'only the label is listed as changed');

-- Max is checked against the min that is being saved, also when only the min changes.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.set_ticket_type_options('00000000-0000-0000-0000-000000000703'::uuid, '2027-03-01 10:00+00', '2027-03-02 10:00+00', 10, 9, 'link_only', null)$$, '22023',
  'max_per_order_invalid', 'raising only the minimum above the stored maximum is refused');
reset role;
select is((select to_char(sale_starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || '|' || coalesce(to_char(sale_ends_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI'), '~') || '|' || min_per_order::text || '|' || coalesce(max_per_order::text, '~') || '|' || visibility::text || '|' || coalesce(perk_label, '~') from public.ticket_types where id = '00000000-0000-0000-0000-000000000703'::uuid), '2027-03-01 10:00|2027-03-02 10:00|3|9|link_only|~', 'a refused call left the row as it was');

-- create_ticket_type: a new type is last, also while old types tie at 0; other events are untouched.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select set_config('to.delta', public.create_ticket_type(current_setting('to.draft1')::uuid, 'Delta', null, 100, 5)::text, true)$$, 'a type is created after three types that all tie at 0');
select lives_ok($$select set_config('to.epsilon', public.create_ticket_type(current_setting('to.draft1')::uuid, 'Epsilon', null, 100, 5)::text, true)$$, 'and another');
select lives_ok($$select set_config('to.other', public.create_ticket_type(current_setting('to.draft2')::uuid, 'Other new', null, 100, 5)::text, true)$$, 'and one in another event');
reset role;
select is((select sort_order from public.ticket_types where id = current_setting('to.delta')::uuid), 1, 'the first new type is last: max(0) + 1');
select is((select sort_order from public.ticket_types where id = current_setting('to.epsilon')::uuid), 2, 'the next one is after it');
select is((select sort_order from public.ticket_types where id = current_setting('to.other')::uuid), 1, 'another event counts on its own');
select is((select count(*) from public.ticket_types where event_id = current_setting('to.draft1')::uuid and id in ('00000000-0000-0000-0000-000000000701'::uuid, '00000000-0000-0000-0000-000000000702'::uuid, '00000000-0000-0000-0000-000000000703'::uuid) and sort_order <> 0), 0::bigint, 'the old types were not touched');
select is((select sort_order from public.ticket_types where id = '00000000-0000-0000-0000-000000000711'::uuid), 0, 'a type of another event was not touched');
update public.ticket_types set sort_order = 9 where id = '00000000-0000-0000-0000-000000000703'::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select set_config('to.zeta', public.create_ticket_type(current_setting('to.draft1')::uuid, 'Zeta', null, 100, 5)::text, true)$$, 'a type is created after a gap');
reset role;
select is((select sort_order from public.ticket_types where id = current_setting('to.zeta')::uuid), 10, 'it takes the maximum plus one, not the count');
select is((select coalesce(to_char(sale_starts_at, 'x'), '') || '|' || coalesce(to_char(sale_ends_at, 'x'), '~') || '|' || min_per_order::text || '|' || coalesce(max_per_order::text, '~') || '|' || visibility::text || '|' || coalesce(perk_label, '~') from public.ticket_types where id = current_setting('to.zeta')::uuid), '|~|1|~|public|~', 'and a new type still has the table defaults for every option');

-- The plain-table path is closed: no direct UPDATE of any of the eight columns, and no UPDATE policy is left.
select is((select count(*) from unnest(array['sale_starts_at', 'sale_ends_at', 'min_per_order', 'max_per_order', 'visibility', 'perk_label', 'sort_order', 'is_active', 'name', 'description', 'price_minor', 'quantity']) as t(col)
            where has_column_privilege('authenticated', 'public.ticket_types', t.col, 'update')), 0::bigint,
  'authenticated has no UPDATE privilege on any column of ticket_types');
select is((select count(*) from pg_policies where schemaname = 'public' and tablename = 'ticket_types' and cmd = 'UPDATE'), 0::bigint, 'the UPDATE policy of ticket_types was dropped');
select ok(has_table_privilege('authenticated', 'public.ticket_types', 'select'), 'authenticated can still SELECT ticket types');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$update public.ticket_types set sale_starts_at = now() where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE sale_starts_at directly');
select throws_ok($$update public.ticket_types set sale_ends_at = now() where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE sale_ends_at directly');
select throws_ok($$update public.ticket_types set min_per_order = 1 where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE min_per_order directly');
select throws_ok($$update public.ticket_types set max_per_order = 1 where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE max_per_order directly');
select throws_ok($$update public.ticket_types set visibility = 'public' where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE visibility directly');
select throws_ok($$update public.ticket_types set perk_label = 'x' where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE perk_label directly');
select throws_ok($$update public.ticket_types set sort_order = 5 where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE sort_order directly');
select throws_ok($$update public.ticket_types set is_active = false where id = '00000000-0000-0000-0000-000000000701'::uuid$$, '42501', null,
  'the browser cannot UPDATE is_active directly');
reset role;

-- The audit log: ids and field names only.
-- "created_at = now()" means "written by this file": now() is the transaction's own time, every
-- audit row takes it as its default, and this file is one transaction. Without it these
-- assertions read the whole table, and fail on a database that already holds data.
select is((select count(*) from public.audit_log where action = 'ticket_type.updated' and created_at = now() and (select array_agg(kk.name) from jsonb_object_keys(metadata) as kk(name)) is distinct from array['changed']), 0::bigint, 'every ticket_type.updated entry holds exactly the key changed');
select is((select count(*) from public.audit_log a, jsonb_array_elements_text(a.metadata -> 'changed') as f(field) where a.action = 'ticket_type.updated' and a.created_at = now() and f.field not in ('sale_starts_at', 'sale_ends_at', 'min_per_order', 'max_per_order', 'visibility', 'perk_label')), 0::bigint, 'and what it lists is only ever one of the six option field names');
select is((select count(*) from public.audit_log where action like 'ticket_type.%' and created_at = now() and metadata::text ~* '(vip|free|drink|2027|link_only|rrpp_only|alpha|beta|gamma)'), 0::bigint, 'no value reached the audit log');
select is((select count(*) from public.audit_log where action = 'ticket_type.updated' and created_at = now() and (actor_id is null or org_id is null or event_id is null or entity <> 'ticket_type' or entity_id is null)), 0::bigint, 'every entry has an actor, an organization, an event, entity ticket_type and an entity id');

select * from finish();
rollback;
