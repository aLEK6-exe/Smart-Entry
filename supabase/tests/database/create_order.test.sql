-- Tests for order creation and stock reservation (step 2.1): public.create_order, its grants (only
-- service_role may call it: the secret-key client is the only door), every refusal rule in the order the
-- migration header fixes, the success path, the reference, and the reservation itself (committed).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The orders, events and ticket types are inserted DIRECTLY, as the postgres role: create_order has no
-- organizer authority to fake (the buyer is anonymous and the caller is the server), so no auth.users and
-- no memberships are needed. Event short addresses are unique across ALL organizations, so every address,
-- slug and e-mail here starts with 'pgtap-co-'. The events' statuses are set directly too, as postgres.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261117130000_create_order.sql (the spec of this step; 2.2 writes the friendly map).
--
-- Not covered here (and why): two calls at the same instant (the row locks; the check of "what may be
-- bought" against a concurrent publish, settings change or suspension while a call waits): that needs real
-- parallel sessions and lives in create_order_concurrency.test.sql, the dblink file of this step. The
-- reference collision (a 8-character draw taken twice in one event, five times in a row) cannot be built
-- with 32^8 per event. What happens after the order exists (proof, approval, expiry) is 2.3 to 2.8.
begin;
create extension if not exists pgtap with schema extensions;
select plan(101);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs:  c0a000 (active) · c0b000 (suspended)
-- Events (ids kept in settings co.e*): e001 main (published, USD, hold 45, max default 10) ·
--   e002 draft · e003 sales_closed · e004 ended · e005 cancelled · e006 published but past its end ·
--   e007 published, of the SUSPENDED org · e008 maxent (published, max 10, two roomy types) ·
--   e009 lines (published, two types for the line-order rule)
-- Ticket types of e001: t01 General (public, 50000, qty 100) · t02 Free (public, 0, qty 50) ·
--   t03 inactive · t04 rrpp_only · t05 link_only (7000, qty 20) · t06 future window · t07 ended window ·
--   t08 min 3 max 5 · t09 stock (1000, qty 5) ·
--   t0a foreign (belongs to e008, not to e001)
-- e008: m01, m02 (roomy).  e009: l01 (ended window, smaller id), l02 (qty 1, larger id).
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-000000c0a000', 'CO Org A', 'pgtap-co-org-a', null),
  ('00000000-0000-0000-0000-000000c0b000', 'CO Org B', 'pgtap-co-org-b', now());

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-000000c0e001', '00000000-0000-0000-0000-000000c0a000', 'CO main', 'pgtap-co-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 45),
  ('00000000-0000-0000-0000-000000c0e002', '00000000-0000-0000-0000-000000c0a000', 'CO draft', 'pgtap-co-draft', now() + interval '2 days', now() + interval '3 days', 'draft', 'PYG', 45),
  ('00000000-0000-0000-0000-000000c0e003', '00000000-0000-0000-0000-000000c0a000', 'CO closed', 'pgtap-co-closed', now() + interval '2 days', now() + interval '3 days', 'sales_closed', 'PYG', 45),
  ('00000000-0000-0000-0000-000000c0e004', '00000000-0000-0000-0000-000000c0a000', 'CO ended', 'pgtap-co-ended', now() - interval '3 days', now() - interval '2 days', 'ended', 'PYG', 45),
  ('00000000-0000-0000-0000-000000c0e005', '00000000-0000-0000-0000-000000c0a000', 'CO cancelled', 'pgtap-co-cancelled', now() + interval '2 days', now() + interval '3 days', 'cancelled', 'PYG', 45),
  ('00000000-0000-0000-0000-000000c0e006', '00000000-0000-0000-0000-000000c0a000', 'CO pastend', 'pgtap-co-pastend', now() - interval '3 days', now() - interval '1 day', 'published', 'PYG', 45),
  ('00000000-0000-0000-0000-000000c0e007', '00000000-0000-0000-0000-000000c0b000', 'CO suspended org', 'pgtap-co-susp', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 45),
  ('00000000-0000-0000-0000-000000c0e008', '00000000-0000-0000-0000-000000c0a000', 'CO maxent', 'pgtap-co-maxent', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 45),
  ('00000000-0000-0000-0000-000000c0e009', '00000000-0000-0000-0000-000000c0a000', 'CO lines', 'pgtap-co-lines', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 45);

insert into public.ticket_types (id, event_id, name, price_minor, quantity, is_active, visibility, sale_starts_at, sale_ends_at, min_per_order, max_per_order) values
  ('00000000-0000-0000-0000-000000c0a001', '00000000-0000-0000-0000-000000c0e001', 'CO General', 50000, 100, true,  'public',   null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a002', '00000000-0000-0000-0000-000000c0e001', 'CO Free', 0, 50, true, 'public', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a003', '00000000-0000-0000-0000-000000c0e001', 'CO Hidden', 1000, 50, false, 'public', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a004', '00000000-0000-0000-0000-000000c0e001', 'CO RRPP', 1000, 50, true,  'rrpp_only', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a005', '00000000-0000-0000-0000-000000c0e001', 'CO Link', 7000, 20, true,  'link_only', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a006', '00000000-0000-0000-0000-000000c0e001', 'CO Future window', 1000, 50, true,  'public', now() + interval '1 hour', null, 1, null),
  ('00000000-0000-0000-0000-000000c0a007', '00000000-0000-0000-0000-000000c0e001', 'CO Ended window', 1000, 50, true,  'public', now() - interval '2 hours', now() - interval '1 hour', 1, null),
  ('00000000-0000-0000-0000-000000c0a008', '00000000-0000-0000-0000-000000c0e001', 'CO MinMax', 1000, 100, true, 'public', null, null, 3, 5),
  ('00000000-0000-0000-0000-000000c0a009', '00000000-0000-0000-0000-000000c0e001', 'CO Stock', 1000, 5, true,  'public', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a00a', '00000000-0000-0000-0000-000000c0e008', 'CO Foreign', 1000, 50, true,  'public', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a011', '00000000-0000-0000-0000-000000c0e008', 'CO Max 1', 1000, 50, true,  'public', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a012', '00000000-0000-0000-0000-000000c0e008', 'CO Max 2', 2000, 50, true,  'public', null, null, 1, null),
  ('00000000-0000-0000-0000-000000c0a021', '00000000-0000-0000-0000-000000c0e009', 'CO Line 1', 1000, 50, true,  'public', now() - interval '2 hours', now() - interval '1 hour', 1, null),
  ('00000000-0000-0000-0000-000000c0a022', '00000000-0000-0000-0000-000000c0e009', 'CO Line 2', 1000, 1, true,  'public', null, null, 1, null);

-- 2.6 Part 1 fixtures (ORD-19/20, EVT-10): e00a collects no names (recipient_names off) ·
--   e00b demands them (required) · e00c allows only group (allow_separate off) ·
--   e00d allows only separate (allow_group off). One roomy type each.
insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes, recipient_names, allow_separate, allow_group) values
  ('00000000-0000-0000-0000-000000c0e00a', '00000000-0000-0000-0000-000000c0a000', 'CO names off', 'pgtap-co-noff', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 45, 'off', true, true),
  ('00000000-0000-0000-0000-000000c0e00b', '00000000-0000-0000-0000-000000c0a000', 'CO names req', 'pgtap-co-nreq', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 45, 'required', true, true),
  ('00000000-0000-0000-0000-000000c0e00c', '00000000-0000-0000-0000-000000c0a000', 'CO group only', 'pgtap-co-ngrp', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 45, 'optional', false, true),
  ('00000000-0000-0000-0000-000000c0e00d', '00000000-0000-0000-0000-000000c0a000', 'CO sep only', 'pgtap-co-nsep', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 45, 'optional', true, false);

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-000000c0a0b1', '00000000-0000-0000-0000-000000c0e00a', 'CO Off type', 1000, 100),
  ('00000000-0000-0000-0000-000000c0a0b2', '00000000-0000-0000-0000-000000c0e00b', 'CO Req type', 1000, 100),
  ('00000000-0000-0000-0000-000000c0a0c1', '00000000-0000-0000-0000-000000c0e00c', 'CO Grp type', 1000, 100),
  ('00000000-0000-0000-0000-000000c0a0d1', '00000000-0000-0000-0000-000000c0e00d', 'CO Sep type', 1000, 100);

-- The two side-effect tables must not learn about a buyer's order (2.5 starts the audit trail, 2.2 the mail).
select set_config('co.audit_before', (select count(*)::text from public.audit_log), true);
select set_config('co.email_before', (select count(*)::text from public.email_log), true);

-- ---------------------------------------------------------------------------
-- Grants: only service_role may call it (the secret-key client is the only door)
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Anon', 'anon@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  42501, null,
  'anon (a browser with the publishable key) cannot call create_order');
reset role;

set local role authenticated;
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Auth', 'auth@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  42501, null,
  'authenticated (a signed-in organizer) cannot call create_order either');
reset role;

-- The one success call most of the file builds on: 4 entries of General (50.000 each) + 1 of Free (0),
-- on the published USD event with hold 45. The input is deliberately dirty: padded name, mixed-case
-- e-mail, decorated phone, an id number of one space.
set local role service_role;
select set_config('co.order1', public.create_order(
  '00000000-0000-0000-0000-000000c0e001'::uuid,
  '  Ana Perez  ',
  'ANA@Example.COM',
  ' (595) 981 234-567 ',
  ' ',
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":4},{"ticket_type_id":"00000000-0000-0000-0000-000000c0a002","quantity":1}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order1')::jsonb ->> 'status', 'pending_payment',
  'service_role (the secret-key client) places the order: status pending_payment');

-- ---------------------------------------------------------------------------
-- Buyer fields, before anything that touches the database
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, null, 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_name_invalid',
  'a missing name is buyer_name_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, '   ', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_name_invalid',
  'a name of spaces is buyer_name_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, repeat('A', 201), 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_name_invalid',
  'a name over 200 characters is buyer_name_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'no-at-sign', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_email_invalid',
  'an e-mail without the shape local@host.tld is buyer_email_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', null, '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_email_invalid',
  'a missing e-mail is buyer_email_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'a@b' || repeat('.c', 200) || '.co', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_email_invalid',
  'an e-mail over 320 characters is buyer_email_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', null, null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_phone_invalid',
  'a missing phone is buyer_phone_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '9812ABCD', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_phone_invalid',
  'a phone with letters in it is buyer_phone_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '9812', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_phone_invalid',
  'four digits are not a phone: buyer_phone_invalid (5-15 digits)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '9812345678901234', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_phone_invalid',
  'sixteen digits are not a phone: buyer_phone_invalid (5-15 digits)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', repeat('X', 51), '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '22023', 'buyer_id_number_invalid',
  'an id number over 50 characters is buyer_id_number_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, null, 'no-at-sign', null, null, null)$$,
  '22023', 'buyer_name_invalid',
  'the checks run in order: the name outranks the e-mail, the phone and the items');

-- ---------------------------------------------------------------------------
-- The lines: shape first, then duplicates
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, null)$$,
  '22023', 'items_invalid',
  'no items at all is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '{}'::jsonb)$$,
  '22023', 'items_invalid',
  'an empty items array is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}'::jsonb)$$,
  '22023', 'items_invalid',
  'a single object instead of an array is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null,
    (select jsonb_agg(jsonb_build_object('ticket_type_id', '00000000-0000-0000-0000-' || lpad(g::text, 12, '0'), 'quantity', 1)) from generate_series(1, 31) g))$$,
  '22023', 'items_invalid',
  '31 lines are refused (TICKET_TYPES_MAX_PER_EVENT is 30)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"quantity":1}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a line without a ticket type is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1,"price":0}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a line with an extra key is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":"3"}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a quantity sent as a string is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1.5}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a fractional quantity is items_invalid (entries are whole people)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":0}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a quantity of zero is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":-2}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a negative quantity is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":12345678}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a quantity of eight digits is items_invalid (at most seven)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"not-a-uuid","quantity":1}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a ticket type that is not a uuid is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null,
    '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1},{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2}]'::jsonb)$$,
  '22023', 'duplicate_ticket_type',
  'two lines for one ticket type are duplicate_ticket_type (the form merges them)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, '', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a009","quantity":99}]'::jsonb)$$,
  '22023', 'buyer_name_invalid',
  'the buyer fields outrank the lines: the empty name is reported even though the line would be sold out');

-- ---------------------------------------------------------------------------
-- The event gate: one message, so ids cannot be probed
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000ffff01'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale',
  'an unknown event answers event_not_on_sale, like every closed one');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e002'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale',
  'a draft event is event_not_on_sale');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e003'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale',
  'a sales_closed event is event_not_on_sale (EVT-02: sales closed stops new orders)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e004'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale',
  'an ended event is event_not_on_sale');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e005'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale',
  'a cancelled event is event_not_on_sale');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e006'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale',
  'a published event past its end is event_not_on_sale');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e007'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1}]'::jsonb)$$,
  '55000', 'event_not_on_sale',
  'a published event of a suspended organization is event_not_on_sale');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000ffff01'::uuid, '   ', 'x@co.dev', '0981 234 567', null, null)$$,
  '22023', 'buyer_name_invalid',
  'the buyer fields are checked before the event, so a bad request never takes a lock');

-- ---------------------------------------------------------------------------
-- EVT-05: the event cap on entries per order
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e008'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null,
    '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a011","quantity":6},{"ticket_type_id":"00000000-0000-0000-0000-000000c0a012","quantity":6}]'::jsonb)$$,
  '22023', 'too_many_entries',
  '12 entries over two lines against a max of 10 is too_many_entries (people, not QR codes: ORD-21)');

-- ---------------------------------------------------------------------------
-- The lines, one by one, under the ticket type locks
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000ffff01","quantity":1}]'::jsonb)$$,
  '55000', 'ticket_type_not_available',
  'an unknown ticket type is ticket_type_not_available');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a00a","quantity":1}]'::jsonb)$$,
  '55000', 'ticket_type_not_available',
  'another event''s ticket type is ticket_type_not_available');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a003","quantity":1}]'::jsonb)$$,
  '55000', 'ticket_type_not_available',
  'an inactive ticket type is ticket_type_not_available (hiding takes it away from everybody)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a004","quantity":1}]'::jsonb)$$,
  '55000', 'ticket_type_not_available',
  'an rrpp_only type is ticket_type_not_available (Phase 4 owns its way in)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a006","quantity":1}]'::jsonb)$$,
  '55000', 'window_not_open',
  'a sale window that has not started is window_not_open');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a007","quantity":1}]'::jsonb)$$,
  '55000', 'window_not_open',
  'a sale window that has ended is window_not_open');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a008","quantity":2}]'::jsonb)$$,
  '22023', 'quantity_below_min',
  'two entries against a min_per_order of 3 is quantity_below_min');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a008","quantity":6}]'::jsonb)$$,
  '22023', 'quantity_above_max',
  'six entries against a max_per_order of 5 is quantity_above_max');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a009","quantity":6}]'::jsonb)$$,
  '55000', 'sold_out',
  'six entries against five left is sold_out (quantity minus committed)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e009'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null,
    '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a021","quantity":1},{"ticket_type_id":"00000000-0000-0000-0000-000000c0a022","quantity":2}]'::jsonb)$$,
  '55000', 'window_not_open',
  'lines are checked in ticket type id order: the ended window (smaller id) is reported, not the stock');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e009'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a022","quantity":2}]'::jsonb)$$,
  '55000', 'sold_out',
  'alone on its line, the same stock problem is sold_out');

-- ---------------------------------------------------------------------------
-- The success path: what was written, and the reservation itself
-- ---------------------------------------------------------------------------
select is((select reference from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  current_setting('co.order1')::jsonb ->> 'reference',
  'the order row exists with the reference the call returned');
select is((select buyer_name from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  'Ana Perez',
  'the name is stored trimmed');
select is((select buyer_email from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  'ana@example.com',
  'the e-mail is stored lower-cased, whatever the buyer typed');
select is((select buyer_phone from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  '(595) 981 234-567',
  'the phone is stored as typed, trimmed (the digits are what the organizer dials)');
select is((select buyer_id_number is null from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  true,
  'an id number of one space is stored as not given');
select is((select source::text from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  'buyer',
  'the order is a buyer order (comp and cash are 2.9)');
select is((select currency from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  'USD',
  'the currency is the event''s, copied at creation');
select is((select total_minor from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  200000::bigint,
  'the total is 4 x 50.000 + 1 x 0');
select is((select expires_at = now() + interval '45 minutes' from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  true,
  'the hold is hold_minutes long (EVT-05, ORD-02)');
select is((select count(*) from public.order_items where order_id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  2::bigint,
  'one order_items row per line');
select is((select jsonb_agg(jsonb_build_object('qty', quantity, 'price', unit_price_minor) order by ticket_type_id)
            from public.order_items where order_id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  '[{"qty": 4, "price": 50000}, {"qty": 1, "price": 0}]'::jsonb,
  'the lines carry their quantities and the prices COPIED from the types (TKT-04)');
select is((select delivery_mode::text from public.order_items where order_id = (current_setting('co.order1')::jsonb ->> 'id')::uuid and ticket_type_id = '00000000-0000-0000-0000-000000c0a001'),
  'separate',
  'a line that sends no mode keeps the default ''separate'' (the shape every order had until 2.6)');
select is((select holder_names from public.order_items where order_id = (current_setting('co.order1')::jsonb ->> 'id')::uuid and ticket_type_id = '00000000-0000-0000-0000-000000c0a001'),
  array['Ana Perez', 'Ana Perez · guest 2', 'Ana Perez · guest 3', 'Ana Perez · guest 4']::text[],
  'a separate line with no names gets the ORD-20 defaults: the buyer for the first, guest numbers after');
select is((select holder_names from public.order_items where order_id = (current_setting('co.order1')::jsonb ->> 'id')::uuid and ticket_type_id = '00000000-0000-0000-0000-000000c0a002'),
  array['Ana Perez']::text[],
  'a line of one needs no guest number: the buyer''s own name');
select is(current_setting('co.order1')::jsonb -> 'expires_at' > to_jsonb(now()),
  true,
  'the call returns the expiry it wrote');
select is(private.ticket_type_committed('00000000-0000-0000-0000-000000c0a001'),
  4::bigint,
  'the reservation: the 4 entries are committed the moment the order exists (TKT-04)');
select is(private.ticket_type_committed('00000000-0000-0000-0000-000000c0a002'),
  1::bigint,
  'and the 1 entry of the free line too');

-- The reference: 8 characters of the lookalike-free alphabet, unique per event.
select is((select reference ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ123456789]{8}$' from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  true,
  'the reference is 8 characters from the 32-symbol alphabet (no I, L, O, 0)');
select matches((select reference from public.orders where id = (current_setting('co.order1')::jsonb ->> 'id')::uuid),
  '^[A-Z0-9]{8}$',
  'the reference is short and upper-case, what a buyer reads over a counter');

-- link_only is on sale through its own link (1.14 Part 4): the second success, and a second reference.
set local role service_role;
select set_config('co.order2', public.create_order(
  '00000000-0000-0000-0000-000000c0e001'::uuid,
  'Beto', 'beto@co.dev', '+595 981 987 654', '1234567',
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a005","quantity":2}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order2')::jsonb ->> 'status', 'pending_payment',
  'a link_only type is on sale through its link (ticket_type_not_available is for unknown, inactive, rrpp_only)');
select is((select count(distinct reference) from public.orders where event_id = '00000000-0000-0000-0000-000000c0e001'),
  2::bigint,
  'two orders of one event, two distinct references');

-- Taking the whole remaining stock is allowed; the next one is sold out (TKT-04/TKT-05).
set local role service_role;
select set_config('co.order3', public.create_order(
  '00000000-0000-0000-0000-000000c0e001'::uuid,
  'Cara', 'cara@co.dev', '0971 000 111', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a009","quantity":5}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order3')::jsonb ->> 'status', 'pending_payment',
  'taking exactly what is left is allowed (5 of 5)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Dani', 'dani@co.dev', '0971 000 222', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a009","quantity":1}]'::jsonb)$$,
  '55000', 'sold_out',
  'and the next buyer, even for 1, is sold_out: the hold is the reservation');

-- A later price change must not rewrite the order (TKT-04 again, from the other side).
update public.ticket_types set price_minor = 99000 where id = '00000000-0000-0000-0000-000000c0a001';
select is((select unit_price_minor from public.order_items where order_id = (current_setting('co.order1')::jsonb ->> 'id')::uuid and ticket_type_id = '00000000-0000-0000-0000-000000c0a001'),
  50000::bigint,
  'a price change after the order does not rewrite its lines');

-- ---------------------------------------------------------------------------
-- 2.6 Part 1: the line's structure — delivery mode and holder names (ORD-19/20, EVT-10)
-- ---------------------------------------------------------------------------
-- Shape, before any lock, in arrival order like the rest of the items pass.
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1,"bogus":1}]'::jsonb)$$,
  '22023', 'items_invalid',
  'an unknown key in a line is still items_invalid (delivery_mode and holder_names are the only extras)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2,"delivery_mode":"solo"}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a delivery mode that is not one of the two words is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2,"delivery_mode":"Group"}]'::jsonb)$$,
  '22023', 'items_invalid',
  'the mode words are case-sensitive: Group is not group (the proof mime''s own strictness)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2,"delivery_mode":3}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a mode that is not a json string is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1,"delivery_mode":"group"}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a group line of quantity 1 is items_invalid (ORD-19: a line of one has no choice)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1,"holder_names":"Ana"}]'::jsonb)$$,
  '22023', 'items_invalid',
  'holder_names that is not an array is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2,"holder_names":["Ana",3]}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a name that is not a string is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2,"holder_names":["   "]}]'::jsonb)$$,
  '22023', 'items_invalid',
  'a name of only spaces cleans to nothing and is items_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, ('[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":1,"holder_names":["' || repeat('A', 201) || '"]}]')::jsonb)$$,
  '22023', 'items_invalid',
  'a name of 201 characters after cleaning is items_invalid (the buyer name''s own limit)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2,"holder_names":["A","B","C"]}]'::jsonb)$$,
  '22023', 'names_invalid',
  'three names for two separate entries is names_invalid (the table''s own cardinality check)');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e001'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":2,"delivery_mode":"group","holder_names":["A","B"]}]'::jsonb)$$,
  '22023', 'names_invalid',
  'two names on a group pass is names_invalid (a group carries one name)');

-- The event's settings (EVT-10), re-read under the event row lock, per line in ticket type id order.
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e00a'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0b1","quantity":1,"holder_names":["Ana"]}]'::jsonb)$$,
  '22023', 'names_invalid',
  'a name on an event that collects none (recipient_names off) is names_invalid');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e00b'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0b2","quantity":3,"holder_names":["A","B"]}]'::jsonb)$$,
  '22023', 'names_required',
  'two names for three entries on a required event is names_required');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e00b'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0b2","quantity":4,"delivery_mode":"group"}]'::jsonb)$$,
  '22023', 'names_required',
  'a group pass without its one name on a required event is names_required');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e00c'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0c1","quantity":2,"delivery_mode":"separate"}]'::jsonb)$$,
  '22023', 'delivery_mode_not_allowed',
  'separate on an event that only allows group is delivery_mode_not_allowed');
select throws_ok(
  $$select public.create_order('00000000-0000-0000-0000-000000c0e00d'::uuid, 'Ana', 'x@co.dev', '0981 234 567', null, '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0d1","quantity":2,"delivery_mode":"group"}]'::jsonb)$$,
  '22023', 'delivery_mode_not_allowed',
  'group on an event that only allows separate is delivery_mode_not_allowed');

-- An off event takes an order without names, and the rows keep '{}': no defaults are invented there
-- (Part 2's defensive default makes the TICKET honest at issuance, not the line).
set local role service_role;
select set_config('co.order4', public.create_order(
  '00000000-0000-0000-0000-000000c0e00a'::uuid,
  'Ana', 'off@co.dev', '0981 234 567', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0b1","quantity":2}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order4')::jsonb ->> 'status', 'pending_payment',
  'an order without names is placed on an off event');
select is((select holder_names from public.order_items where order_id = (current_setting('co.order4')::jsonb ->> 'id')::uuid),
  '{}'::text[],
  'and its line keeps holder_names empty (the defaults are an optional-event rule)');

-- A required event takes the names, and the CLEANED names are what is stored.
set local role service_role;
select set_config('co.order5', public.create_order(
  '00000000-0000-0000-0000-000000c0e00b'::uuid,
  'Ana', 'req@co.dev', '0981 234 567', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0b2","quantity":2,"holder_names":["  Luz  Sol ","Ana Perez"]}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order5')::jsonb ->> 'status', 'pending_payment',
  'an order with every name is placed on a required event');
select is((select holder_names from public.order_items where order_id = (current_setting('co.order5')::jsonb ->> 'id')::uuid),
  array['Luz Sol', 'Ana Perez']::text[],
  'the names are stored CLEANED (clean_one_line, the buyer name''s own cleaner)');

-- Group on the group-only event: the single default is the buyer's own name.
set local role service_role;
select set_config('co.order6', public.create_order(
  '00000000-0000-0000-0000-000000c0e00c'::uuid,
  'Beto', 'grp@co.dev', '+595 981 987 654', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a0c1","quantity":2,"delivery_mode":"group"}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order6')::jsonb ->> 'status', 'pending_payment',
  'a group pass is placed on a group-only event');
select is((select holder_names from public.order_items where order_id = (current_setting('co.order6')::jsonb ->> 'id')::uuid),
  array['Beto']::text[],
  'a group''s single default name is the buyer''s own (ORD-20)');

-- Back on the optional main event: a group pass with its given name, and a half-named separate line.
set local role service_role;
select set_config('co.order7', public.create_order(
  '00000000-0000-0000-0000-000000c0e001'::uuid,
  'Ana', 'grp2@co.dev', '0981 234 567', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a001","quantity":4,"delivery_mode":"group","holder_names":["Familia Perez"]}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order7')::jsonb ->> 'status', 'pending_payment',
  'a group pass with its name is placed on the optional event');
select is((select holder_names from public.order_items where order_id = (current_setting('co.order7')::jsonb ->> 'id')::uuid),
  array['Familia Perez']::text[],
  'the group''s one name is stored as given (cleaned), no guest numbering on a named group');

set local role service_role;
select set_config('co.order8', public.create_order(
  '00000000-0000-0000-0000-000000c0e001'::uuid,
  'Ana', 'mix@co.dev', '0981 234 567', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-000000c0a002","quantity":3,"holder_names":["Luz"]}]'::jsonb
)::text, true);
reset role;

select is(current_setting('co.order8')::jsonb ->> 'status', 'pending_payment',
  'a half-named separate line is placed on the optional event');
select is((select holder_names from public.order_items where order_id = (current_setting('co.order8')::jsonb ->> 'id')::uuid),
  array['Luz', 'Ana · guest 2', 'Ana · guest 3']::text[],
  'the given name fills the first place and the defaults the rest, numbered from 2 (ORD-20)');

-- ---------------------------------------------------------------------------
-- Side effects: a buyer's order touches no audit and no e-mail
-- ---------------------------------------------------------------------------
select is((select count(*)::text from public.audit_log), current_setting('co.audit_before'),
  'create_order writes no audit entry (the buyer is anonymous; the organizer''s moves start at 2.5)');
select is((select count(*)::text from public.email_log), current_setting('co.email_before'),
  'and no e-mail row (the first e-mail of an order''s life is 2.2''s)');

select * from finish();
rollback;
