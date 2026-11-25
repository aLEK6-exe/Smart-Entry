-- Tests for the comp/cash door (step 2.9 Part 1): public.create_comp_cash_order — its grants
-- (anon is refused at the grant; the server, which Supabase's default privileges let reach every
-- door, is refused inside — it has no organizer identity), every
-- refusal rule of the door itself in the migration header's order (authority, source, kid), a
-- representative sample of create_order's rules firing verbatim through the composition (the
-- create_order suite owns their full list), the success paths field by field (the born-approved
-- order, the lines with their structure, the tickets per line mode, the audit entry, the ORD-20
-- defaults on an optional event, the NOT-zeroed total, the consumed stock), and the
-- approve_order regression of the issuance extraction (the review_orders suite is the full
-- proof; the smoke check here pins the extraction inside this step's own suite).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The identities ARE real here (auth.users + memberships + platform_admins), because the door is
-- the organizer's move and checks auth.uid() itself. The proof_submitted fixtures for the
-- approve regression are inserted DIRECTLY, as the postgres role: what leads a buyer's order
-- into a status is other steps' business. Every event address, slug, e-mail and reference starts
-- with 'pgtap-cc-' / 'CC', the suite's own.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261127120000_comp_cash_orders.sql (the spec of this part; Part 4's error
-- map is what the drift pinner will pin against it).
--
-- Not covered here (and why): the mid-call authority race (the re-check under the lock exists
-- for it; one transaction cannot race itself), the intermediate pending state (the amendment is
-- the same transaction — nothing can observe it), reference_collision (the case that will not
-- happen, create_order's own suite owns the mechanism), concurrency (the create_order
-- concurrency suite owns that machinery), and every buying rule beyond the representative
-- sample (create_order's 73-check suite owns them; the door calls that function, not a copy).
begin;
create extension if not exists pgtap with schema extensions;
select plan(74);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Orgs: c000 (org A, active) · c010 (org B, foreign).
-- Users: ca01 owner-a · ca02 manager-a · ca03 reviewer-a · ca04 door-a · ca05 rrpp-a · ca07
--   removed owner (active=false) · cb01 owner-b · cd01 platform admin · ce01 stranger.
-- Events: c201 main (org A, published, hold 30, the schema's defaults: both modes allowed,
--   recipient_names optional, max 10 per order) · c202 other (org B, published) · c203 ended
--   (org A, published, ends_at past) · c204 draft (org A).
-- Ticket types on c201: c1a1 General (1000, quantity 15) · c1a2 VIP (2500, quantity 10) ·
--   c1b1 Único (500, quantity 1, the sold-out type).
-- Orders on c201 (the approve regression's fixtures, inserted directly): c501 and c502
--   proof_submitted, hold +30m, one entry of c1a1 each (committed 2 of 15).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ca01', 'authenticated', 'authenticated', 'owner-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000ca02', 'authenticated', 'authenticated', 'manager-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000ca03', 'authenticated', 'authenticated', 'reviewer-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000ca04', 'authenticated', 'authenticated', 'door-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000ca05', 'authenticated', 'authenticated', 'rrpp-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000ca07', 'authenticated', 'authenticated', 'removed-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000cb01', 'authenticated', 'authenticated', 'owner-b-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000cd01', 'authenticated', 'authenticated', 'admin-cc@test.dev'),
  ('00000000-0000-0000-0000-00000000ce01', 'authenticated', 'authenticated', 'stranger-cc@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000cd01');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000c000', 'CC Org A', 'pgtap-cc-org-a'),
  ('00000000-0000-0000-0000-00000000c010', 'CC Org B', 'pgtap-cc-org-b');

insert into public.memberships (org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000c000', '00000000-0000-0000-0000-00000000ca01', 'owner', true),
  ('00000000-0000-0000-0000-00000000c000', '00000000-0000-0000-0000-00000000ca02', 'manager', true),
  ('00000000-0000-0000-0000-00000000c000', '00000000-0000-0000-0000-00000000ca03', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-00000000c000', '00000000-0000-0000-0000-00000000ca04', 'door_staff', true),
  ('00000000-0000-0000-0000-00000000c000', '00000000-0000-0000-0000-00000000ca05', 'rrpp', true),
  ('00000000-0000-0000-0000-00000000c000', '00000000-0000-0000-0000-00000000ca07', 'owner', false),
  ('00000000-0000-0000-0000-00000000c010', '00000000-0000-0000-0000-00000000cb01', 'owner', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c000', 'CC main', 'pgtap-cc-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000c202', '00000000-0000-0000-0000-00000000c010', 'CC other', 'pgtap-cc-other', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000c203', '00000000-0000-0000-0000-00000000c000', 'CC ended', 'pgtap-cc-ended', now() - interval '3 days', now() - interval '1 day', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000c204', '00000000-0000-0000-0000-00000000c000', 'CC draft', 'pgtap-cc-draft', now() + interval '2 days', now() + interval '3 days', 'draft', 'USD', 30);

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-00000000c1a1', '00000000-0000-0000-0000-00000000c201', 'General', 1000, 15),
  ('00000000-0000-0000-0000-00000000c1a2', '00000000-0000-0000-0000-00000000c201', 'VIP', 2500, 10),
  ('00000000-0000-0000-0000-00000000c1b1', '00000000-0000-0000-0000-00000000c201', 'Único', 500, 1);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, expires_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-00000000c501', '00000000-0000-0000-0000-00000000c201', 'CCREF001', 'Vieja Uno', 'vieja1@cc.dev', '0981 111 001', 'proof_submitted', 1000, 'USD', now() + interval '30 minutes', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000c502', '00000000-0000-0000-0000-00000000c201', 'CCREF002', 'Vieja Dos', 'vieja2@cc.dev', '0981 111 002', 'proof_submitted', 1000, 'USD', now() + interval '30 minutes', now() - interval '1 hour', now() - interval '1 hour');

insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor) values
  ('00000000-0000-0000-0000-00000000c501', '00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000c502', '00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c1a1', 1, 1000);

-- Capture baselines with the same owner visibility as the subsequent assertions.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select set_config('cc.orders_before', (select count(*)::text from public.orders), false);
select set_config('cc.audit_before', (select count(*)::text from public.audit_log), false);
select set_config('cc.email_before', (select count(*)::text from public.email_log), false);
select set_config('cc.tickets_before', (select count(*)::text from public.tickets), false);
reset role;
select set_config('request.jwt.claims', '{}', true);

-- ---------------------------------------------------------------------------
-- Grants: the organizer's browser client may call the door, nobody else
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'permission denied for function create_comp_cash_order',
  'anon (a browser with the publishable key) cannot call create_comp_cash_order');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '28000',
  'not authenticated',
  'a request without a signed-in user cannot call create_comp_cash_order');

set local role service_role;
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '28000',
  'not authenticated',
  'the server reaches every door through Supabase''s default privileges — and never passes this one: no signed-in organizer (the hold doors'' own guard, the same discovery)');

-- ---------------------------------------------------------------------------
-- Authority: exactly the owner and the manager of the event. The reviewer — who may approve
-- and reject — may NOT comp: the matrix's own row.
-- ---------------------------------------------------------------------------
set local role authenticated;
-- a payment reviewer
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca03","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'a payment reviewer reviews, they do not comp');
-- door staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca04","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'door staff cannot create comp or cash orders');
-- an RRPP
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca05","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'cash', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'an RRPP cannot create orders themselves (their attributed sales are Phase 4)');
-- a stranger
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ce01","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'a stranger cannot create comp or cash orders');
-- a removed owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca07","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'a removed owner cannot create orders either');
-- a platform admin (the matrix column is empty, and the server is not granted)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cd01","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'a platform admin cannot comp through the browser');
-- cross-organization, both directions: an event belongs to its own team only
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cb01","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'org B''s owner cannot comp on org A''s event');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c202'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'org A''s owner cannot comp on org B''s event (and its types are foreign anyway)');
-- unknown and missing ids answer "not allowed", so nobody can probe which events exist
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000cbad'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'an unknown event answers "not allowed", not event_not_on_sale: the door''s own probe rule');
select throws_ok($$select public.create_comp_cash_order(null, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '42501',
  'not allowed', 'a missing event id answers "not allowed" as well');

-- ---------------------------------------------------------------------------
-- The door's own parameters, before any write: source and kid
-- ---------------------------------------------------------------------------
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'buyer', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '22023',
  'source_invalid', 'the enum''s third word is not this door''s business: buyer orders are create_order''s');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, null, 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '22023',
  'source_invalid', 'a missing source is refused, not defaulted');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 0::smallint)$$, '22023',
  'kid_invalid', 'kid 0 is under the ring: approve_order''s own rule');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 256::smallint)$$, '22023',
  'kid_invalid', 'kid 256 is over the ring');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, null)$$, '22023',
  'kid_invalid', 'a missing kid is refused too: tickets are always issued under a key');
select is((select count(*)::text from public.orders), current_setting('cc.orders_before'),
  'a refused source or kid left no order behind (the check sits before the first write)');
select is((select count(*)::text from public.audit_log), current_setting('cc.audit_before'),
  'and no audit entry either');

-- ---------------------------------------------------------------------------
-- create_order's rules, verbatim through the composition (a representative sample; the
-- create_order suite owns the full list)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'no-at-sign', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '22023',
  'buyer_email_invalid', 'the buyer-field rules fire through the door, in create_order''s own order');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1,"delivery_mode":"group"}]'::jsonb, 7::smallint)$$, '22023',
  'items_invalid', 'the structure rules fire too: a group pass of one is no choice');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":11}]'::jsonb, 7::smallint)$$, '22023',
  'too_many_entries', 'the event cap counts a comp''s entries like a buyer''s (EVT-05)');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c204'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '55000',
  'event_not_on_sale', 'a draft event is not on sale, for the organizer as much as the buyer');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c203'::uuid, 'comp', 'Ana', 'ana@cc.dev', '0981 111 111', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb, 7::smallint)$$, '55000',
  'event_not_on_sale', 'an ended event does not sell, not even for cash');
select is((select count(*)::text from public.orders), current_setting('cc.orders_before'),
  'every refused call so far left the order table exactly as it was');
select is((select count(*)::text from public.audit_log), current_setting('cc.audit_before'),
  'and the audit log too');

-- ---------------------------------------------------------------------------
-- Success 1: the owner's rich comp — a separate line of 2 with names and a group line of 3
-- ---------------------------------------------------------------------------
select set_config('cc.r1', public.create_comp_cash_order(
  '00000000-0000-0000-0000-00000000c201'::uuid,
  'comp',
  'Ana Ríos',
  'ana@cc.dev',
  '0981 111 111',
  null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":2,"delivery_mode":"separate","holder_names":["Ana Ríos","Luz Ríos"]},{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a2","quantity":3,"delivery_mode":"group","holder_names":["Pandilla Ríos"]}]'::jsonb,
  7::smallint
)::text, true);
select is((select jsonb_typeof(current_setting('cc.r1')::jsonb)), 'object',
  'the door answered one jsonb object');
select is((select current_setting('cc.r1')::jsonb ->> 'status'), 'approved',
  'the order is born approved: no proof, no hold, no queue');
select is((select current_setting('cc.r1')::jsonb ->> 'tickets_issued'), '3',
  'two separate tickets and one group pass were issued');
select is((select current_setting('cc.r1')::jsonb ->> 'total_minor'), '9500',
  'the total is the lines'' own: 2×1000 + 3×2500');
select is((select current_setting('cc.r1')::jsonb ->> 'currency'), 'USD',
  'the event''s currency, copied the way create_order copies it');
select is((select current_setting('cc.r1')::jsonb ->> 'event_id'), '00000000-0000-0000-0000-00000000c201',
  'the return names the event');
select is((select (current_setting('cc.r1')::jsonb ->> 'reference') ~ '^[A-HJKMNP-Z1-9]{8}$'), true,
  'the reference is create_order''s own: 8 characters of the lookalike-free alphabet');

select is((select status::text from public.orders where id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  'approved', 'the order row itself is approved');
select is((select source::text from public.orders where id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  'comp', 'and its source is comp');
select is((select expires_at is null from public.orders where id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  true, 'no hold: the expiry job''s set never sees it');
select is((select reviewed_by::text from public.orders where id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  '00000000-0000-0000-0000-00000000ca01', 'the owner is the reviewer of record');
select is((select reviewed_at = now() from public.orders where id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  true, 'reviewed at the same instant the order was born (one transaction)');
select is((select reject_reason is null from public.orders where id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  true, 'a newborn order carries no rejection');

select is((select count(*) from public.order_items where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid), 2::bigint,
  'the order has its two lines');
select is((select holder_names from public.order_items
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid
              and ticket_type_id = '00000000-0000-0000-0000-00000000c1a1'),
  ARRAY['Ana Ríos','Luz Ríos']::text[], 'the separate line keeps its two names');
select is((select holder_names from public.order_items
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid
              and ticket_type_id = '00000000-0000-0000-0000-00000000c1a2'),
  ARRAY['Pandilla Ríos']::text[], 'and the group line its single one');
select is((select unit_price_minor from public.order_items
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid
              and ticket_type_id = '00000000-0000-0000-0000-00000000c1a1'), 1000::bigint,
  'the separate line''s price was copied under the lock (TKT-04)');
select is((select unit_price_minor from public.order_items
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid
              and ticket_type_id = '00000000-0000-0000-0000-00000000c1a2'), 2500::bigint,
  'and the group line''s too');

select is((select count(*) from public.tickets where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid), 3::bigint,
  'three ticket rows: one per person on the separate line, one for the pass');
select is((select jsonb_build_object('entries', entries, 'holder', holder_name)
            from public.tickets
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid and entries = 3),
  '{"entries": 3, "holder": "Pandilla Ríos"}'::jsonb,
  'the group pass admits its three, under its one name');
select is((select count(*) from public.tickets
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid and entries = 1), 2::bigint,
  'the separate line issued two single-entry tickets');
select is((select array_agg(holder_name order by holder_name) from public.tickets
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid and entries = 1),
  ARRAY['Ana Ríos','Luz Ríos']::text[], 'each with its own holder name');
select is((select count(*) from public.tickets
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid and kid = 7), 3::bigint,
  'every ticket was issued under the kid the door was given');
select is((select count(*) from public.tickets
            where order_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid and status = 'issued'), 3::bigint,
  'and every one is issued, none voided');

select is((select count(*) from public.audit_log
            where action = 'order.approved' and entity_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid), 1::bigint,
  'the door wrote exactly one audit entry for the order');
select is((select metadata from public.audit_log
            where action = 'order.approved' and entity_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  '{"status": {"from": "pending_payment", "to": "approved"}, "source": "comp", "tickets_issued": 3}'::jsonb,
  'its metadata: the transition, the source, the count — never a price or a name');
select is((select actor_id::text from public.audit_log
            where action = 'order.approved' and entity_id = (current_setting('cc.r1')::jsonb ->> 'id')::uuid),
  '00000000-0000-0000-0000-00000000ca01', 'the owner is the actor');

-- ---------------------------------------------------------------------------
-- Success 2: the manager's cash sale, no names given (the ORD-20 defaults fill them) and a
-- total that is NOT zeroed — cash moved outside, at the lines' own prices
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca02","role":"authenticated"}', true);
select set_config('cc.r2', public.create_comp_cash_order(
  '00000000-0000-0000-0000-00000000c201'::uuid,
  'cash',
  'Cai Núñez',
  'cai@cc.dev',
  '0981 111 222',
  null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1a1","quantity":1}]'::jsonb,
  7::smallint
)::text, true);
select is((select jsonb_typeof(current_setting('cc.r2')::jsonb)), 'object',
  'the manager''s cash sale answered too');
select is((select current_setting('cc.r2')::jsonb ->> 'total_minor'), '1000',
  'cash does not zero the total: the order records what the lines cost');
select is((select source::text from public.orders where id = (current_setting('cc.r2')::jsonb ->> 'id')::uuid),
  'cash', 'the source is cash');
select is((select reviewed_by::text from public.orders where id = (current_setting('cc.r2')::jsonb ->> 'id')::uuid),
  '00000000-0000-0000-0000-00000000ca02', 'the manager is the reviewer of record');
select is((select holder_names from public.order_items
            where order_id = (current_setting('cc.r2')::jsonb ->> 'id')::uuid),
  ARRAY['Cai Núñez']::text[],
  'no names were given: the optional event''s default wrote the buyer''s own');
select is((select jsonb_build_object('entries', entries, 'holder', holder_name)
            from public.tickets where order_id = (current_setting('cc.r2')::jsonb ->> 'id')::uuid),
  '{"entries": 1, "holder": "Cai Núñez"}'::jsonb,
  'one ticket, one entry, under the defaulted name');
select is((select metadata from public.audit_log
            where action = 'order.approved' and entity_id = (current_setting('cc.r2')::jsonb ->> 'id')::uuid),
  '{"status": {"from": "pending_payment", "to": "approved"}, "source": "cash", "tickets_issued": 1}'::jsonb,
  'the cash audit metadata says cash');
select is((select actor_id::text from public.audit_log
            where action = 'order.approved' and entity_id = (current_setting('cc.r2')::jsonb ->> 'id')::uuid),
  '00000000-0000-0000-0000-00000000ca02', 'the manager is the actor of the sale');
select is((select (current_setting('cc.r1')::jsonb ->> 'reference')
            is distinct from (current_setting('cc.r2')::jsonb ->> 'reference')), true,
  'two orders never share a reference');

-- ---------------------------------------------------------------------------
-- A comp order takes real stock (ORD-11 sells seats, it does not conjure them)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select set_config('cc.r3', public.create_comp_cash_order(
  '00000000-0000-0000-0000-00000000c201'::uuid,
  'comp',
  'Eva Este',
  'eva@cc.dev',
  '0981 111 333',
  null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1b1","quantity":1}]'::jsonb,
  7::smallint
)::text, true);
select is((select current_setting('cc.r3')::jsonb ->> 'status'), 'approved',
  'the comp takes the last seat of the quantity-1 type');
select throws_ok($$select public.create_comp_cash_order('00000000-0000-0000-0000-00000000c201'::uuid, 'comp', 'Fen Fut', 'fen@cc.dev', '0981 111 444', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000c1b1","quantity":1}]'::jsonb, 7::smallint)$$, '55000',
  'sold_out', 'and the next comp finds the type sold out: create_order''s stock rule, verbatim');
set local role postgres;  -- private.ticket_type_committed is not for the browser roles
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000c1b1'::uuid)), 1::bigint,
  'the quantity-1 type''s committed is exactly the comp''s one entry');
select is((select private.ticket_type_committed('00000000-0000-0000-0000-00000000c1a1'::uuid)), 5::bigint,
  'General''s committed: the two fixtures (2), the rich comp (2) and the cash sale (1)');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- The approve_order regression: the extraction changed nothing (review_orders is the full
-- proof; this pins it inside this step''s own suite)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca03","role":"authenticated"}', true);
select is(
  (select public.approve_order('00000000-0000-0000-0000-00000000c501'::uuid, 7::smallint)),
  jsonb_build_object('id', '00000000-0000-0000-0000-00000000c501'::uuid, 'status', 'approved', 'tickets_issued', 1),
  'approve_order still approves and issues through the shared helper');
-- The ticket and audit reads run as the OWNER: tickets and the log are owner/manager reads, and
-- the reviewer who approved may look at neither (the 2.5/2.6 finding, honored here on purpose).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select is((select count(*) from public.tickets where order_id = '00000000-0000-0000-0000-00000000c501'::uuid), 1::bigint,
  'its ticket is the pre-2.6 defensive default: the buyer''s own name');
select is((select metadata from public.audit_log
            where action = 'order.approved' and entity_id = '00000000-0000-0000-0000-00000000c501'::uuid),
  '{"status": {"from": "proof_submitted", "to": "approved"}, "tickets_issued": 1}'::jsonb,
  'the approve metadata is the 2.6 shape: no source key, no reject_reason (there was none)');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca03","role":"authenticated"}', true);
select throws_ok($$select public.approve_order('00000000-0000-0000-0000-00000000c502'::uuid, 0::smallint)$$, '22023',
  'kid_invalid', 'and the kid rule still fires before any write');

-- ---------------------------------------------------------------------------
-- What the whole suite wrote, and what it never wrote
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true);
select is((select count(*)::text from public.email_log), current_setting('cc.email_before'),
  'no door and no approval wrote an e-mail row: the e-mail is the app action''s business');
select is((select count(*)::text from public.tickets), '6',
  'six tickets in the end: three of the rich comp, one of the cash sale, one of the last-seat comp, one of the approve');
select is((select count(*)::text from public.audit_log), '4',
  'and four audit entries: three order.approved from the door, one from the approve');

select finish();
rollback;
