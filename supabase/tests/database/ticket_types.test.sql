-- Tests for ticket types (step 1.11 Part 2): create_ticket_type, update_ticket_type, delete_ticket_type,
-- private.ticket_type_committed, private.clean_one_line, the unique name index and the revoked INSERT, DELETE
-- and (name, description, price_minor, quantity) UPDATE grants on ticket_types.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Event short addresses are unique across ALL organizations, and a development database may already hold
-- real events. Every address used here starts with 'pgtap-tt-', so a real event is very unlikely to be in the
-- way. The events are made with create_event (as the postgres role, with the owner's claims set), then their
-- statuses are set directly, as the postgres role, which the revoke on events.status does not affect. The
-- ticket types, orders, order lines and the one ticket the fixtures need are inserted as the postgres role too
-- (the browser has no INSERT grant on any of those tables), so a few of them are written before the functions
-- they test have run.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of src/lib/ticket-types.ts (the spec of
-- this part). pgTAP cannot run TypeScript, so "every message goes through the real mapTicketTypeError" is
-- checked outside this file, by a script that reads every `raise exception` of the migration and feeds it to
-- mapTicketTypeError (see the notes of step 1.11 Part 2 in requirements.md).
--
-- COMMITTED (TKT-04) is proved with quantities that are powers of two: the six orders of the "orders" event
-- hold 1, 2, 4, 8, 16 and 32 entries of one ticket type, in pending_payment, proof_submitted, approved,
-- rejected, expired and voided. The types that count are the first four, so committed must be 1+2+4+8 = 15;
-- any other set of statuses gives a different sum, so one number proves all six statuses.
--
-- "No UPDATE ran" is proved with the row's ctid (every UPDATE makes a new row version with a new ctid), not
-- with updated_at: inside one transaction now() never moves, so updated_at could not tell the difference.
--
-- Not covered here (and why): two calls at the same instant (the organization, event and ticket type row
-- locks; a manager removed, an organization suspended or an event whose status changes while a call waits;
-- the unique index and the foreign key as referees under concurrency): all of that needs two connections, and
-- a pgTAP file is a single transaction. A status the functions do not know cannot be built either: the column
-- is an enum with five labels.
--
-- rls.test.sql inserts its ticket types as the postgres role before any role switch and only reads them, so
-- it does not depend on this file and is not changed.
begin;
create extension if not exists pgtap with schema extensions;
select plan(198);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org A (general): aa01 owner · aa02 manager · aa03 reviewer · aa04 door staff · aa05 RRPP
--                  aa07 former owner (removed, active = false)
-- Org B: bb01 owner.  Org D: ff01 owner, suspended after its event is made.
-- dd01: platform admin, member of nothing.  ee01: a stranger, member of nothing.
--
-- Events (ids kept in settings tt.*), all of org A except b and d:
--   draft1, draft2, bounds, many, cascade, orders (published), pub1 (published), closed1 (sales closed),
--   endedev (ended), cancelledev (cancelled)
-- Ticket types made by hand (ids 0701 and so on):
--   0701 Alpha (draft1) · 0702 Beta (draft1, with non-default step 1.12 columns) · 0711 in pub1 ·
--   0721 in closed1 · 0731 in endedev · 0741 in cancelledev · 0751 in org B · 0761 in org D (suspended) ·
--   0771 Stock one, 0772 Stock two, 0773 Stock three, 0774 Stock four (orders) · 0781 in cascade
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

-- Org D is made active first, so its owner can make an event; it is suspended further down.
insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a', null),
  ('00000000-0000-0000-0000-0000000000b0', 'Org B', 'org-b', null),
  ('00000000-0000-0000-0000-0000000000d0', 'Org D', 'org-d', null);

insert into public.memberships (org_id, user_id, role, active, rrpp_code) values
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff', true, null),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp', true, 'RRPPCODE1'),
  ('00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa07', 'owner', false, null),
  ('00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner', true, null),
  ('00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-00000000ff01', 'owner', true, null);

-- The events (the claims only say who is calling; the role stays postgres).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select set_config('tt.draft1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT draft1', 'pgtap-tt-draft1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.draft2', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT draft2', 'pgtap-tt-draft2', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.bounds', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT bounds', 'pgtap-tt-bounds', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.many', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT many', 'pgtap-tt-many', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.cascade', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT cascade', 'pgtap-tt-cascade', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.orders', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT orders', 'pgtap-tt-orders', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.pub1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT pub1', 'pgtap-tt-pub1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.closed1', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT closed1', 'pgtap-tt-closed1', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.endedev', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT endedev', 'pgtap-tt-endedev', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'USD')::text, true);
select set_config('tt.cancelledev', public.create_event('00000000-0000-0000-0000-0000000000a0', 'TT cancelledev', 'pgtap-tt-cancelledev', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select set_config('tt.b', public.create_event('00000000-0000-0000-0000-0000000000b0', 'TT b', 'pgtap-tt-b', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select set_config('tt.d', public.create_event('00000000-0000-0000-0000-0000000000d0', 'TT d', 'pgtap-tt-d', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'USD')::text, true);

update public.events set status = 'published' where id in (current_setting('tt.orders')::uuid, current_setting('tt.pub1')::uuid);
update public.events set status = 'sales_closed' where id = current_setting('tt.closed1')::uuid;
update public.events set status = 'ended' where id = current_setting('tt.endedev')::uuid;
update public.events set status = 'cancelled' where id = current_setting('tt.cancelledev')::uuid;
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000d0';

-- Ticket types made by hand.
insert into public.ticket_types (id, event_id, name, description, price_minor, quantity) values
  ('00000000-0000-0000-0000-000000000701', current_setting('tt.draft1')::uuid, 'Alpha', 'Door entry', 50000, 100),
  ('00000000-0000-0000-0000-000000000702', current_setting('tt.draft1')::uuid, 'Beta', null, 80000, 50),
  ('00000000-0000-0000-0000-000000000711', current_setting('tt.pub1')::uuid, 'Pub one', null, 1000, 10),
  ('00000000-0000-0000-0000-000000000721', current_setting('tt.closed1')::uuid, 'Closed one', null, 1000, 10),
  ('00000000-0000-0000-0000-000000000731', current_setting('tt.endedev')::uuid, 'Ended one', null, 1000, 10),
  ('00000000-0000-0000-0000-000000000741', current_setting('tt.cancelledev')::uuid, 'Cancelled one', null, 1000, 10),
  ('00000000-0000-0000-0000-000000000751', current_setting('tt.b')::uuid, 'B one', null, 1000, 10),
  ('00000000-0000-0000-0000-000000000761', current_setting('tt.d')::uuid, 'D one', null, 1000, 10),
  ('00000000-0000-0000-0000-000000000771', current_setting('tt.orders')::uuid, 'Stock one', null, 2000, 100),
  ('00000000-0000-0000-0000-000000000772', current_setting('tt.orders')::uuid, 'Stock two', null, 2000, 100),
  ('00000000-0000-0000-0000-000000000773', current_setting('tt.orders')::uuid, 'Stock three', null, 2000, 100),
  ('00000000-0000-0000-0000-000000000774', current_setting('tt.orders')::uuid, 'Stock four', null, 2000, 100),
  ('00000000-0000-0000-0000-000000000781', current_setting('tt.cascade')::uuid, 'Cascade type', null, 2000, 100);

-- Beta carries the columns of step 1.12 with non-default values, to prove update_ticket_type leaves them alone.
update public.ticket_types
   set visibility = 'link_only', perk_label = 'VIP', sort_order = 7, is_active = false,
       min_per_order = 2, max_per_order = 4
 where id = '00000000-0000-0000-0000-000000000702';

-- Six orders of the "orders" event, one per status, and their lines: 1, 2, 4, 8, 16 and 32 entries of Stock
-- one, so the sum of the counted statuses is unique. Two more lines of Stock two sit in the expired and the
-- voided order, so Stock two has order lines but nothing committed. One ticket points at Stock three.
insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-000000000801', current_setting('tt.orders')::uuid, 'TTORD0001', 'Buyer 1', 'b1@test.dev', '+595981000101', 'pending_payment', 2000, 'USD'),
  ('00000000-0000-0000-0000-000000000802', current_setting('tt.orders')::uuid, 'TTORD0002', 'Buyer 2', 'b2@test.dev', '+595981000102', 'proof_submitted', 4000, 'USD'),
  ('00000000-0000-0000-0000-000000000803', current_setting('tt.orders')::uuid, 'TTORD0003', 'Buyer 3', 'b3@test.dev', '+595981000103', 'approved', 8000, 'USD'),
  ('00000000-0000-0000-0000-000000000804', current_setting('tt.orders')::uuid, 'TTORD0004', 'Buyer 4', 'b4@test.dev', '+595981000104', 'rejected', 16000, 'USD'),
  ('00000000-0000-0000-0000-000000000805', current_setting('tt.orders')::uuid, 'TTORD0005', 'Buyer 5', 'b5@test.dev', '+595981000105', 'expired', 32000, 'USD'),
  ('00000000-0000-0000-0000-000000000806', current_setting('tt.orders')::uuid, 'TTORD0006', 'Buyer 6', 'b6@test.dev', '+595981000106', 'voided', 64000, 'USD');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode) values
  ('00000000-0000-0000-0000-000000000901', '00000000-0000-0000-0000-000000000801', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000771', 1, 2000, 'separate'),
  ('00000000-0000-0000-0000-000000000902', '00000000-0000-0000-0000-000000000802', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000771', 2, 2000, 'separate'),
  ('00000000-0000-0000-0000-000000000903', '00000000-0000-0000-0000-000000000803', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000771', 4, 2000, 'separate'),
  ('00000000-0000-0000-0000-000000000904', '00000000-0000-0000-0000-000000000804', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000771', 8, 2000, 'separate'),
  ('00000000-0000-0000-0000-000000000905', '00000000-0000-0000-0000-000000000805', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000771', 16, 2000, 'separate'),
  ('00000000-0000-0000-0000-000000000906', '00000000-0000-0000-0000-000000000806', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000771', 32, 2000, 'separate'),
  ('00000000-0000-0000-0000-000000000907', '00000000-0000-0000-0000-000000000805', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000772', 3, 2000, 'separate'),
  ('00000000-0000-0000-0000-000000000908', '00000000-0000-0000-0000-000000000806', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000772', 5, 2000, 'separate');

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid) values
  ('00000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-000000000803', '00000000-0000-0000-0000-000000000903', current_setting('tt.orders')::uuid, '00000000-0000-0000-0000-000000000773', 'Holder', 1, 1);

-- ---------------------------------------------------------------------------
-- anon: no access
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Anon', null, 100, 5)$$, '42501',
  'permission denied for function create_ticket_type', 'anon cannot call create_ticket_type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Anon', null, 100, 5)$$, '42501',
  'permission denied for function update_ticket_type', 'anon cannot call update_ticket_type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'permission denied for function delete_ticket_type', 'anon cannot call delete_ticket_type');

-- ---------------------------------------------------------------------------
-- authenticated, but no signed-in user in the request
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Nobody', null, 100, 5)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot call create_ticket_type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Nobody', null, 100, 5)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot call update_ticket_type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '28000',
  'not authenticated', 'a request without a signed-in user cannot call delete_ticket_type');

-- ---------------------------------------------------------------------------
-- Everybody who is not an owner or a manager of the event's organization is refused, on every function.
-- Snapshots first (as postgres), compared after the refused calls.
-- ---------------------------------------------------------------------------
reset role;
select set_config('tt.snap_types', (select count(*) from public.ticket_types where event_id in (select id from public.events where slug like 'pgtap-tt-%'))::text, true);
select set_config('tt.snap_audit', (select count(*) from public.audit_log where action like 'ticket_type.%')::text, true);

set local role authenticated;
-- a payment reviewer
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a payment reviewer cannot create a ticket type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a payment reviewer cannot update a ticket type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'not allowed', 'a payment reviewer cannot delete a ticket type');
-- door staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'door staff cannot create a ticket type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'door staff cannot update a ticket type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'not allowed', 'door staff cannot delete a ticket type');
-- an RRPP
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'an RRPP cannot create a ticket type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'an RRPP cannot update a ticket type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'not allowed', 'an RRPP cannot delete a ticket type');
-- a stranger
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ee01","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a stranger cannot create a ticket type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a stranger cannot update a ticket type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'not allowed', 'a stranger cannot delete a ticket type');
-- a removed owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa07","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a removed owner cannot create a ticket type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a removed owner cannot update a ticket type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'not allowed', 'a removed owner cannot delete a ticket type');
-- the owner of ANOTHER organization (B) on organization A's event and type
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'the owner of another organization cannot create a ticket type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'the owner of another organization cannot update a ticket type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'not allowed', 'the owner of another organization cannot delete a ticket type');
-- the owner of a SUSPENDED organization (D), on its own event and type
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ff01","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.d')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot create a ticket type');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000761'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot update a ticket type');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000761'::uuid)$$, '42501',
  'not allowed', 'the owner of a suspended organization cannot delete a ticket type');
-- a platform admin (they go through the server, not through these functions)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a platform admin cannot create a ticket type through the function');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'Refused', null, 100, 5)$$, '42501',
  'not allowed', 'a platform admin cannot update a ticket type through the function');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000701'::uuid)$$, '42501',
  'not allowed', 'a platform admin cannot delete a ticket type through the function');
-- authority outranks the status and the values: a refused person on an ENDED event, with bad values
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.endedev')::uuid, '', null, -1, -1)$$, '42501',
  'not allowed', 'authority is checked before the status and the values: a refused person creating on an ended event hears "not allowed"');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000731'::uuid, '', null, -1, -1)$$, '42501',
  'not allowed', 'authority is checked before the status and the values: a refused person updating on an ended event hears "not allowed"');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000731'::uuid)$$, '42501',
  'not allowed', 'authority is checked before the status: a refused person deleting on an ended event hears "not allowed"');
-- an unknown event or ticket type answers "not allowed" too, even for an owner: nobody can probe ids
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type('00000000-0000-0000-0000-00000000dead'::uuid, 'Ghost', null, 100, 5)$$, '42501',
  'not allowed', 'an unknown event answers "not allowed", like a foreign one');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-00000000dead'::uuid, 'Ghost', null, 100, 5)$$, '42501',
  'not allowed', 'an unknown ticket type answers "not allowed" on update, like a foreign one');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-00000000dead'::uuid)$$, '42501',
  'not allowed', 'an unknown (or already deleted) ticket type answers "not allowed" on delete, like a foreign one');
reset role;
select is((select count(*) from public.ticket_types where event_id in (select id from public.events where slug like 'pgtap-tt-%'))::text, current_setting('tt.snap_types'),
  'the refused calls left no ticket type behind and removed none');
select is((select count(*) from public.audit_log where action like 'ticket_type.%')::text, current_setting('tt.snap_audit'),
  'the refused calls wrote no ticket type audit entry');
select is((select name || '|' || coalesce(description, '~') || '|' || price_minor::text || '|' || quantity::text
             from public.ticket_types where id = '00000000-0000-0000-0000-000000000701'),
  'Alpha|Door entry|50000|100', 'the refused calls left Alpha exactly as it was');

-- ---------------------------------------------------------------------------
-- An owner (aa01) creates a ticket type, and what it stores and logs
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select set_config('tt.gold', public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Gold', 'Front row', 120000, 50)::text, true)$$,
  'an owner can create a ticket type in a draft event');
reset role;
select is((select name || '|' || coalesce(description, '~') || '|' || price_minor::text || '|' || quantity::text
             from public.ticket_types where id = current_setting('tt.gold')::uuid),
  'Gold|Front row|120000|50', 'the new ticket type holds the four values, under the id the function returned');
select is((select event_id = current_setting('tt.draft1')::uuid from public.ticket_types where id = current_setting('tt.gold')::uuid), true,
  'the new ticket type belongs to the event it was made for');
select is((select visibility::text || '|' || min_per_order::text || '|' || coalesce(max_per_order::text, '~') || '|' || coalesce(perk_label, '~') || '|' ||
                  sort_order::text || '|' || is_active::text || '|' || (sale_starts_at is null)::text || '|' || (sale_ends_at is null)::text
             from public.ticket_types where id = current_setting('tt.gold')::uuid),
  'public|1|~|~|8|true|true|true', 'every other column has the table default (public, minimum 1, no maximum, no label, active, no window) and sort_order is the last place: Beta is at 7, so 8 (step 1.12 Part 2.1)');
select is((select count(*) from public.audit_log where action = 'ticket_type.created' and entity_id = current_setting('tt.gold')::uuid), 1::bigint,
  'creating writes exactly one ticket_type.created audit entry');
select is((select metadata from public.audit_log where action = 'ticket_type.created' and entity_id = current_setting('tt.gold')::uuid),
  jsonb_build_object('event_id', current_setting('tt.draft1'), 'ticket_type_id', current_setting('tt.gold')),
  'the audit entry holds the event id and the ticket type id and nothing else');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa01' and org_id = '00000000-0000-0000-0000-0000000000a0'
                  and event_id = current_setting('tt.draft1')::uuid and entity = 'ticket_type'
             from public.audit_log where action = 'ticket_type.created' and entity_id = current_setting('tt.gold')::uuid), true,
  'the audit entry has the actor, the organization, the event and entity ticket_type');

-- ---------------------------------------------------------------------------
-- A manager (aa02) creates one too
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select set_config('tt.mgr', public.create_ticket_type(current_setting('tt.draft2')::uuid, 'Manager pass', null, 0, 10)::text, true)$$,
  'a manager can create a ticket type (a free one, with no description)');
reset role;
select is((select name || '|' || coalesce(description, '~') || '|' || price_minor::text || '|' || quantity::text
             from public.ticket_types where id = current_setting('tt.mgr')::uuid),
  'Manager pass|~|0|10', 'the manager''s ticket type is stored (price 0 is a free ticket, no description is null)');
select is((select actor_id from public.audit_log where action = 'ticket_type.created' and entity_id = current_setting('tt.mgr')::uuid),
  '00000000-0000-0000-0000-00000000aa02'::uuid, 'the audit entry names the manager as the actor');

-- ---------------------------------------------------------------------------
-- What is stored is cleaned: whitespace and control characters collapse, a blank description is null
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select set_config('tt.early', public.create_ticket_type(current_setting('tt.draft1')::uuid, E'  Early \t  bird\n', E'  Front\n\n row  ', 1000, 10)::text, true)$$,
  'a name and a description with stray whitespace can be created');
select lives_ok($$select set_config('tt.nbsp', public.create_ticket_type(current_setting('tt.draft1')::uuid, E'Vip\u00a0 \tTable', E' \t ', 1000, 10)::text, true)$$,
  'a name with a no-break space and a blank description can be created');
reset role;
select is((select name || '|' || coalesce(description, '~') from public.ticket_types where id = current_setting('tt.early')::uuid),
  'Early bird|Front row', 'the name and the description are stored trimmed, with every run of whitespace turned into one space');
select is((select name || '|' || coalesce(description, '~') from public.ticket_types where id = current_setting('tt.nbsp')::uuid),
  'Vip Table|~', 'a no-break space counts as whitespace, and a blank description is stored as null');

-- ---------------------------------------------------------------------------
-- The edges of every value (event "bounds"): the largest value is accepted, one more is refused
-- ---------------------------------------------------------------------------
set local role authenticated;
select lives_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, repeat('a', 80), null, 1, 1)$$,
  'a name of 80 characters is accepted');
select lives_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, repeat('ñ', 80), null, 1, 1)$$,
  'a name of 80 two-byte characters is accepted (length counts characters, not bytes)');
select lives_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Desc300', repeat('d', 300), 1, 1)$$,
  'a description of 300 characters is accepted');
select lives_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Price max', null, 10000000000, 1)$$,
  'the largest price (10,000,000,000 minor units) is accepted');
select lives_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Qty max', null, 1, 100000)$$,
  'the largest quantity (100,000) is accepted');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, repeat('a', 81), null, 1, 1)$$, '22023',
  'name_invalid', 'a name of 81 characters is name_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, null, null, 1, 1)$$, '22023',
  'name_invalid', 'a null name is name_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, '', null, 1, 1)$$, '22023',
  'name_invalid', 'an empty name is name_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, E'  \t\n ', null, 1, 1)$$, '22023',
  'name_invalid', 'a name of only whitespace is name_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', repeat('d', 301), 1, 1)$$, '22023',
  'description_invalid', 'a description of 301 characters is description_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', null, 10000000001, 1)$$, '22023',
  'price_invalid', 'a price above 10,000,000,000 is price_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', null, -1, 1)$$, '22023',
  'price_invalid', 'a negative price is price_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', null, null, 1)$$, '22023',
  'price_invalid', 'a null price is price_invalid (a ticket is never free by accident)');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', null, 1, 100001)$$, '22023',
  'quantity_invalid', 'a quantity above 100,000 is quantity_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', null, 1, -1)$$, '22023',
  'quantity_invalid', 'a negative quantity is quantity_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', null, 1, null)$$, '22023',
  'quantity_invalid', 'a null quantity is quantity_invalid');
select throws_ok($$select public.create_ticket_type(current_setting('tt.bounds')::uuid, 'Bad', null, 1, 3000000000)$$, '22023',
  'quantity_invalid', 'a quantity above the range of an integer is quantity_invalid, not an out-of-range error');
reset role;
select is((select count(*) from public.ticket_types where event_id = current_setting('tt.bounds')::uuid), 5::bigint,
  'only the five valid ticket types of the "bounds" event exist');
select is((select price_minor from public.ticket_types where event_id = current_setting('tt.bounds')::uuid and name = 'Price max'), 10000000000::bigint,
  'the largest price is stored whole');
select is((select quantity from public.ticket_types where event_id = current_setting('tt.bounds')::uuid and name = 'Qty max'), 100000,
  'the largest quantity is stored whole');

-- ---------------------------------------------------------------------------
-- The order of the checks on create: the first problem is the one reported
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, '', repeat('d', 301), -1, -1)$$, '22023',
  'name_invalid', 'name is checked before description, price and quantity');
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Ok name', repeat('d', 301), -1, -1)$$, '22023',
  'description_invalid', 'description is checked before price and quantity');
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Ok name', null, -1, -1)$$, '22023',
  'price_invalid', 'price is checked before quantity');
select throws_ok($$select public.create_ticket_type(current_setting('tt.endedev')::uuid, '', null, -1, -1)$$, '55000',
  'event_locked', 'an event that cannot be changed outranks bad values');

-- ---------------------------------------------------------------------------
-- Statuses: draft, published and sales closed can be changed; ended and cancelled are locked
-- ---------------------------------------------------------------------------
select lives_ok($$select set_config('tt.pubtwo', public.create_ticket_type(current_setting('tt.pub1')::uuid, 'Pub two', null, 1000, 10)::text, true)$$,
  'a ticket type can be created in a published event');
select lives_ok($$select set_config('tt.closedtwo', public.create_ticket_type(current_setting('tt.closed1')::uuid, 'Closed two', null, 1000, 10)::text, true)$$,
  'a ticket type can be created in an event whose sales are closed');
select throws_ok($$select public.create_ticket_type(current_setting('tt.endedev')::uuid, 'Late', null, 1000, 10)$$, '55000',
  'event_locked', 'a ticket type cannot be created in an ended event');
select throws_ok($$select public.create_ticket_type(current_setting('tt.cancelledev')::uuid, 'Late', null, 1000, 10)$$, '55000',
  'event_locked', 'a ticket type cannot be created in a cancelled event');
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000711'::uuid, 'Pub one v2', null, 1000, 10)$$,
  'a ticket type of a published event can be updated');
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000721'::uuid, 'Closed one v2', null, 1000, 10)$$,
  'a ticket type of an event whose sales are closed can be updated');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000731'::uuid, 'Ended one v2', null, 1000, 10)$$, '55000',
  'event_locked', 'a ticket type of an ended event cannot be updated');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000741'::uuid, 'Cancelled one v2', null, 1000, 10)$$, '55000',
  'event_locked', 'a ticket type of a cancelled event cannot be updated');
select lives_ok($$select public.delete_ticket_type(current_setting('tt.pubtwo')::uuid)$$,
  'a ticket type of a published event can be deleted');
select lives_ok($$select public.delete_ticket_type(current_setting('tt.closedtwo')::uuid)$$,
  'a ticket type of an event whose sales are closed can be deleted');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000731'::uuid)$$, '55000',
  'event_locked', 'a ticket type of an ended event cannot be deleted');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000741'::uuid)$$, '55000',
  'event_locked', 'a ticket type of a cancelled event cannot be deleted');
reset role;
select is((select name from public.ticket_types where id = '00000000-0000-0000-0000-000000000731') || '/' || (select name from public.ticket_types where id = '00000000-0000-0000-0000-000000000741'),
  'Ended one/Cancelled one', 'the locked refusals changed nothing in the ended and the cancelled event');
select is((select count(*) from public.ticket_types where event_id in (current_setting('tt.pub1')::uuid, current_setting('tt.closed1')::uuid)), 2::bigint,
  'the published and the sales-closed events are back to their one ticket type each');

-- ---------------------------------------------------------------------------
-- Names are unique per event, ignoring capital letters and stray whitespace
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'Alpha', null, 100, 5)$$, '23505',
  'name_taken', 'the same name in the same event is name_taken');
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, 'ALPHA', null, 100, 5)$$, '23505',
  'name_taken', 'the same name in other capitals is name_taken');
select throws_ok($$select public.create_ticket_type(current_setting('tt.draft1')::uuid, E'  alpha \t', null, 100, 5)$$, '23505',
  'name_taken', 'the same name with stray whitespace and other capitals is name_taken');
select lives_ok($$select public.create_ticket_type(current_setting('tt.draft2')::uuid, 'Alpha', null, 100, 5)$$,
  'the same name in ANOTHER event is fine');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000702'::uuid, 'alpha', null, 80000, 50)$$, '23505',
  'name_taken', 'renaming a ticket type to another one''s name (other capitals) is name_taken');
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'ALPHA', 'Door entry', 50000, 100)$$,
  'changing only the capitals of its own name is not a clash');
reset role;
select is((select name from public.ticket_types where id = '00000000-0000-0000-0000-000000000701'), 'ALPHA',
  'the new capitals are stored');
select is((select metadata from public.audit_log where action = 'ticket_type.updated' and entity_id = '00000000-0000-0000-0000-000000000701'),
  '{"changed":["name"]}'::jsonb, 'the capitals-only rename is audited as a change of name');

-- ---------------------------------------------------------------------------
-- At most 30 ticket types per event (event "many")
-- ---------------------------------------------------------------------------
set local role authenticated;
select lives_ok($$select count(public.create_ticket_type(current_setting('tt.many')::uuid, 'Type ' || g.n, null, 1000, 10)) from generate_series(1, 30) as g(n)$$,
  'thirty ticket types can be created in one event');
select throws_ok($$select public.create_ticket_type(current_setting('tt.many')::uuid, 'Type 31', null, 1000, 10)$$, '54000',
  'too_many_ticket_types', 'the 31st ticket type of an event is too_many_ticket_types');
select throws_ok($$select public.create_ticket_type(current_setting('tt.many')::uuid, 'Type 1', null, 1000, 10)$$, '54000',
  'too_many_ticket_types', 'the count is checked before the name: a duplicate name in a full event is too_many_ticket_types');
select throws_ok($$select public.create_ticket_type(current_setting('tt.many')::uuid, '', null, 1000, 10)$$, '22023',
  'name_invalid', 'bad values outrank the count: a bad name in a full event is name_invalid');
select lives_ok($$select public.update_ticket_type((select id from public.ticket_types where event_id = current_setting('tt.many')::uuid and name = 'Type 1'), 'Type 1', 'Still fine', 1000, 10)$$,
  'a full event can still have a ticket type updated');
select lives_ok($$select public.delete_ticket_type((select id from public.ticket_types where event_id = current_setting('tt.many')::uuid and name = 'Type 30'))$$,
  'a ticket type of a full event can be deleted');
select lives_ok($$select public.create_ticket_type(current_setting('tt.many')::uuid, 'Type 31', null, 1000, 10)$$,
  'after one is deleted there is room for one more');
reset role;
select is((select count(*) from public.ticket_types where event_id = current_setting('tt.many')::uuid), 30::bigint,
  'the full event holds exactly 30 ticket types');

-- ---------------------------------------------------------------------------
-- Updating: what changes, what is audited, what is left alone
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_ticket_type(current_setting('tt.gold')::uuid, 'Gold plus', 'Row 1', 150000, 40)$$,
  'an owner can change all four values of a ticket type');
reset role;
select is((select name || '|' || coalesce(description, '~') || '|' || price_minor::text || '|' || quantity::text
             from public.ticket_types where id = current_setting('tt.gold')::uuid),
  'Gold plus|Row 1|150000|40', 'the four new values are stored');
select is((select count(*) from public.audit_log where action = 'ticket_type.updated' and entity_id = current_setting('tt.gold')::uuid), 1::bigint,
  'updating writes exactly one ticket_type.updated audit entry');
select is((select metadata from public.audit_log where action = 'ticket_type.updated' and entity_id = current_setting('tt.gold')::uuid),
  '{"changed":["name","description","price_minor","quantity"]}'::jsonb,
  'the audit entry lists the four changed field names, in order, and no value');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa01' and org_id = '00000000-0000-0000-0000-0000000000a0'
                  and event_id = current_setting('tt.draft1')::uuid and entity = 'ticket_type'
             from public.audit_log where action = 'ticket_type.updated' and entity_id = current_setting('tt.gold')::uuid), true,
  'the audit entry has the actor, the organization, the event and entity ticket_type');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.update_ticket_type(current_setting('tt.gold')::uuid, 'Gold plus', 'Row 1', 160000, 40)$$,
  'a manager can change only the price');
select lives_ok($$select public.update_ticket_type(current_setting('tt.gold')::uuid, 'Gold plus', 'Row 1', 160000, 35)$$,
  'a manager can change only the quantity');
select lives_ok($$select public.update_ticket_type(current_setting('tt.gold')::uuid, 'Gold plus', null, 160000, 35)$$,
  'a manager can clear the description');
reset role;
select is((select array_agg(metadata::text order by id) from public.audit_log where action = 'ticket_type.updated' and entity_id = current_setting('tt.gold')::uuid and actor_id = '00000000-0000-0000-0000-00000000aa02'),
  array['{"changed": ["price_minor"]}', '{"changed": ["quantity"]}', '{"changed": ["description"]}'],
  'each one-field change is audited with just that field name');
select is((select coalesce(description, '~') from public.ticket_types where id = current_setting('tt.gold')::uuid), '~',
  'clearing the description stores null');

-- Nothing differs: no write, no audit entry (also when only spacing differs: the values are compared after cleaning).
select set_config('tt.ctid_gold', (select ctid::text from public.ticket_types where id = current_setting('tt.gold')::uuid), true);
select set_config('tt.snap_audit2', (select count(*) from public.audit_log where action like 'ticket_type.%')::text, true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select public.update_ticket_type(current_setting('tt.gold')::uuid, 'Gold plus', null, 160000, 35)$$,
  'saving the values a ticket type already has is not an error');
select lives_ok($$select public.update_ticket_type(current_setting('tt.gold')::uuid, E'  Gold   plus ', E' \t ', 160000, 35)$$,
  'saving the same values with different spacing is not an error either');
reset role;
select is((select ctid::text from public.ticket_types where id = current_setting('tt.gold')::uuid), current_setting('tt.ctid_gold'),
  'no UPDATE ran when nothing differed (the row version is the same)');
select is((select count(*) from public.audit_log where action like 'ticket_type.%')::text, current_setting('tt.snap_audit2'),
  'no audit entry was written when nothing differed');

-- Beta carries step 1.12 columns: an update leaves them alone.
set local role authenticated;
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000702'::uuid, 'Beta', 'Now with words', 90000, 60)$$,
  'a ticket type with step 1.12 settings can be updated');
reset role;
select is((select visibility::text || '|' || perk_label || '|' || sort_order::text || '|' || is_active::text || '|' || min_per_order::text || '|' || max_per_order::text
             from public.ticket_types where id = '00000000-0000-0000-0000-000000000702'),
  'link_only|VIP|7|false|2|4', 'visibility, perk label, sort order, active flag and the per-order limits were not touched');
select is((select description || '|' || price_minor::text || '|' || quantity::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000702'),
  'Now with words|90000|60', 'and the four values were saved');

-- Bad values on update, in the same order as on create.
set local role authenticated;
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, '', null, 50000, 100)$$, '22023',
  'name_invalid', 'an empty name is name_invalid on update');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, repeat('a', 81), null, 50000, 100)$$, '22023',
  'name_invalid', 'a name of 81 characters is name_invalid on update');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'ALPHA', repeat('d', 301), 50000, 100)$$, '22023',
  'description_invalid', 'a description of 301 characters is description_invalid on update');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'ALPHA', null, -1, 100)$$, '22023',
  'price_invalid', 'a negative price is price_invalid on update');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'ALPHA', null, 10000000001, 100)$$, '22023',
  'price_invalid', 'a price above the limit is price_invalid on update');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'ALPHA', null, 50000, -1)$$, '22023',
  'quantity_invalid', 'a negative quantity is quantity_invalid on update');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'ALPHA', null, 50000, 100001)$$, '22023',
  'quantity_invalid', 'a quantity above the limit is quantity_invalid on update');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, '', null, -1, -1)$$, '22023',
  'name_invalid', 'on update too, name is checked before price and quantity');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000701'::uuid, 'ALPHA', null, -1, -1)$$, '22023',
  'price_invalid', 'on update too, price is checked before quantity');
reset role;
select is((select price_minor::text || '|' || quantity::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000701'), '50000|100',
  'the refused updates left Alpha''s price and quantity alone');

-- ---------------------------------------------------------------------------
-- TKT-04: the quantity never drops below sold + reserved (committed). Event "orders", published.
-- ---------------------------------------------------------------------------
select is(private.ticket_type_committed('00000000-0000-0000-0000-000000000771'), 15::bigint,
  'committed counts pending_payment, proof_submitted, approved and rejected (1+2+4+8) and not expired or voided (16+32)');
select is(private.ticket_type_committed('00000000-0000-0000-0000-000000000772'), 0::bigint,
  'a type whose only orders are expired or voided has nothing committed');
select is(private.ticket_type_committed('00000000-0000-0000-0000-000000000774'), 0::bigint,
  'a type with no orders has nothing committed');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one', null, 2000, 14)$$, '55000',
  'quantity_below_sold', 'a quantity below the committed 15 is quantity_below_sold');
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one', null, 2000, 15)$$,
  'a quantity equal to the committed 15 is fine: that is how a type with orders is stopped');
reset role;
select is((select quantity from public.ticket_types where id = '00000000-0000-0000-0000-000000000771'), 15,
  'the quantity is now exactly the committed number (the refused 14 was not stored)');
set local role authenticated;
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one', null, 2000, 20)$$,
  'the quantity can be raised again');
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one', null, 2500, 20)$$,
  'a price change is allowed on a type that has orders');
reset role;
select is((select count(*) from public.order_items where ticket_type_id = '00000000-0000-0000-0000-000000000771' and unit_price_minor <> 2000), 0::bigint,
  'TKT-04: the price change did not touch the price copied into the existing order lines');

-- A quantity that is ALREADY below committed (written by hand, as the postgres role): saving the same quantity never
-- raises, but moving it to another number that is still below committed does.
update public.ticket_types set quantity = 10 where id = '00000000-0000-0000-0000-000000000771';
select set_config('tt.snap_audit3', (select count(*) from public.audit_log where action like 'ticket_type.%')::text, true);
set local role authenticated;
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one', null, 2500, 10)$$,
  'saving the quantity a type already has never raises quantity_below_sold, even if committed is higher');
reset role;
select is((select count(*) from public.audit_log where action like 'ticket_type.%')::text, current_setting('tt.snap_audit3'),
  'and nothing was written for that unchanged save');
set local role authenticated;
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one renamed', null, 2500, 10)$$,
  'a rename that leaves the quantity alone is fine on a type whose quantity is below committed');
select throws_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one renamed', null, 2500, 12)$$, '55000',
  'quantity_below_sold', 'a change to another quantity that is still below committed is quantity_below_sold');
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000771'::uuid, 'Stock one renamed', null, 2500, 15)$$,
  'a change up to the committed number is fine');
select lives_ok($$select public.update_ticket_type('00000000-0000-0000-0000-000000000772'::uuid, 'Stock two', null, 2000, 0)$$,
  'a type whose orders are all expired or voided can go down to 0');
reset role;
select is((select quantity from public.ticket_types where id = '00000000-0000-0000-0000-000000000772'), 0,
  'and its quantity is 0');
select is((select array_agg(metadata::text order by id) from public.audit_log where action = 'ticket_type.updated' and entity_id = '00000000-0000-0000-0000-000000000771'),
  array['{"changed": ["quantity"]}', '{"changed": ["quantity"]}', '{"changed": ["price_minor"]}', '{"changed": ["name"]}', '{"changed": ["quantity"]}'],
  'the audit entries of Stock one: quantity, quantity, price, rename, quantity (the unchanged and the refused saves wrote nothing)');

-- ---------------------------------------------------------------------------
-- Deleting: not while an order line or a ticket points at the type
-- ---------------------------------------------------------------------------
set local role authenticated;
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000771'::uuid)$$, '23503',
  'ticket_type_in_use', 'a ticket type with order lines cannot be deleted');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000772'::uuid)$$, '23503',
  'ticket_type_in_use', 'a ticket type whose order lines are all expired or voided still cannot be deleted');
select throws_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000773'::uuid)$$, '23503',
  'ticket_type_in_use', 'a ticket type that a ticket points at cannot be deleted');
select lives_ok($$select public.delete_ticket_type('00000000-0000-0000-0000-000000000774'::uuid)$$,
  'a ticket type nothing points at can be deleted');
reset role;
select is((select count(*) from public.ticket_types where id in ('00000000-0000-0000-0000-000000000771', '00000000-0000-0000-0000-000000000772', '00000000-0000-0000-0000-000000000773')), 3::bigint,
  'the three types that are in use are still there');
select is((select count(*) from public.ticket_types where id = '00000000-0000-0000-0000-000000000774'), 0::bigint,
  'the unused one is gone');
select is((select count(*) from public.audit_log where action = 'ticket_type.deleted' and entity_id in ('00000000-0000-0000-0000-000000000771', '00000000-0000-0000-0000-000000000772', '00000000-0000-0000-0000-000000000773')), 0::bigint,
  'the refused deletes wrote no audit entry');

-- ---------------------------------------------------------------------------
-- Deleting: who, what is logged, and what is left
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select lives_ok($$select set_config('tt.temp', public.create_ticket_type(current_setting('tt.draft2')::uuid, 'Temp', 'Short lived', 100, 5)::text, true)$$,
  'an owner creates a ticket type to delete');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);
select lives_ok($$select public.delete_ticket_type(current_setting('tt.temp')::uuid)$$,
  'a manager can delete a ticket type');
reset role;
select is((select count(*) from public.ticket_types where id = current_setting('tt.temp')::uuid), 0::bigint,
  'the ticket type is gone');
select is((select count(*) from public.audit_log where action = 'ticket_type.deleted' and entity_id = current_setting('tt.temp')::uuid), 1::bigint,
  'deleting writes exactly one ticket_type.deleted audit entry');
select is((select metadata from public.audit_log where action = 'ticket_type.deleted' and entity_id = current_setting('tt.temp')::uuid),
  jsonb_build_object('event_id', current_setting('tt.draft2'), 'ticket_type_id', current_setting('tt.temp')),
  'the audit entry holds the event id and the ticket type id (the row is gone) and no name, price or quantity');
select is((select actor_id = '00000000-0000-0000-0000-00000000aa02' and org_id = '00000000-0000-0000-0000-0000000000a0'
                  and event_id = current_setting('tt.draft2')::uuid and entity = 'ticket_type'
             from public.audit_log where action = 'ticket_type.deleted' and entity_id = current_setting('tt.temp')::uuid), true,
  'the audit entry has the manager as actor, the organization, the event and entity ticket_type');
set local role authenticated;
select throws_ok($$select public.delete_ticket_type(current_setting('tt.temp')::uuid)$$, '42501',
  'not allowed', 'deleting it again is refused (a ticket type that is gone cannot be told from a foreign one)');
select lives_ok($$select public.create_ticket_type(current_setting('tt.draft2')::uuid, 'Temp', null, 100, 5)$$,
  'once deleted, its name is free again');
reset role;

-- ---------------------------------------------------------------------------
-- The plain-table path is closed: no direct INSERT, DELETE or UPDATE of the four fields.
-- The columns of step 1.12, sort_order and is_active are locked too since Part 2.1 (set_ticket_type_options; Part 2.2 adds
-- the other two functions). Deleting a draft event directly still works.
-- ---------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.ticket_types', 'insert'),
  'authenticated has no INSERT privilege on ticket_types');
select ok(not has_column_privilege('authenticated', 'public.ticket_types', 'name', 'insert'),
  'and the revoke removed the column-level INSERT grants of schema v0 as well');
select ok(not has_table_privilege('authenticated', 'public.ticket_types', 'delete'),
  'authenticated has no DELETE privilege on ticket_types');
select ok(has_table_privilege('authenticated', 'public.ticket_types', 'select'),
  'authenticated can still SELECT ticket types (the page reads them)');
select ok(not has_column_privilege('authenticated', 'public.ticket_types', 'name', 'update'),
  'authenticated has no UPDATE privilege on ticket_types.name');
select ok(not has_column_privilege('authenticated', 'public.ticket_types', 'description', 'update'),
  'authenticated has no UPDATE privilege on ticket_types.description');
select ok(not has_column_privilege('authenticated', 'public.ticket_types', 'price_minor', 'update'),
  'authenticated has no UPDATE privilege on ticket_types.price_minor');
select ok(not has_column_privilege('authenticated', 'public.ticket_types', 'quantity', 'update'),
  'authenticated has no UPDATE privilege on ticket_types.quantity');
select is((select count(*) from unnest(array['sale_starts_at', 'sale_ends_at', 'min_per_order', 'max_per_order', 'visibility', 'perk_label', 'sort_order', 'is_active']) as t(col)
            where has_column_privilege('authenticated', 'public.ticket_types', t.col, 'update')), 0::bigint,
  'none of the eight columns of step 1.12, sort_order and is_active keeps its direct UPDATE privilege (revoked in step 1.12 Part 2.1)');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select throws_ok($$insert into public.ticket_types (event_id, name, price_minor, quantity) values (current_setting('tt.draft1')::uuid, 'Sneaky', 100, 5)$$, '42501', null,
  'the browser cannot INSERT a ticket type directly: that would skip every check of create_ticket_type');
select throws_ok($$delete from public.ticket_types where id = '00000000-0000-0000-0000-000000000701'$$, '42501', null,
  'the browser cannot DELETE a ticket type directly');
select throws_ok($$update public.ticket_types set name = 'Sneaky' where id = '00000000-0000-0000-0000-000000000701'$$, '42501', null,
  'the browser cannot UPDATE the name directly');
select throws_ok($$update public.ticket_types set description = 'Sneaky' where id = '00000000-0000-0000-0000-000000000701'$$, '42501', null,
  'the browser cannot UPDATE the description directly');
select throws_ok($$update public.ticket_types set price_minor = 1 where id = '00000000-0000-0000-0000-000000000701'$$, '42501', null,
  'the browser cannot UPDATE the price directly');
select throws_ok($$update public.ticket_types set quantity = 1 where id = '00000000-0000-0000-0000-000000000701'$$, '42501', null,
  'the browser cannot UPDATE the quantity directly (it could skip the TKT-04 check)');
select throws_ok($$update public.ticket_types set visibility = 'link_only' where id = '00000000-0000-0000-0000-000000000701'$$, '42501', null,
  'the browser can no longer UPDATE the visibility directly (step 1.12 Part 2.1 revoked it)');
select lives_ok($$delete from public.events where id = current_setting('tt.cascade')::uuid$$,
  'an owner can still delete a draft event directly (decision (f) of the migration)');
reset role;
select is((select visibility::text from public.ticket_types where id = '00000000-0000-0000-0000-000000000701'), 'public',
  'and the refused direct visibility change was not stored');
select is((select count(*) from public.events where id = current_setting('tt.cascade')::uuid), 0::bigint,
  'the draft event is gone');
select is((select count(*) from public.ticket_types where id = '00000000-0000-0000-0000-000000000781'), 0::bigint,
  'and its ticket type went with it: the cascade runs as the table owner, so the revoked DELETE does not matter');

-- ---------------------------------------------------------------------------
-- The private functions are not callable by the browser
-- ---------------------------------------------------------------------------
set local role authenticated;
select throws_ok($$select private.ticket_type_committed('00000000-0000-0000-0000-000000000771'::uuid)$$, '42501',
  'permission denied for function ticket_type_committed', 'the browser cannot call private.ticket_type_committed directly');
select throws_ok($$select private.clean_one_line('x')$$, '42501',
  'permission denied for function clean_one_line', 'the browser cannot call private.clean_one_line directly');
reset role;

-- ---------------------------------------------------------------------------
-- private.clean_one_line (as the postgres role): the SQL twin of cleanOneLine
-- ---------------------------------------------------------------------------
select is(private.clean_one_line(E'  a\t\n b\u00a0\u2003c\x01d\u007f\u0085e  '), 'a b c d e',
  'whitespace, no-break and Unicode spaces and control characters each become one space, the ends are trimmed');
select is(private.clean_one_line('Fiesta 🎉 Ñandú'), 'Fiesta 🎉 Ñandú',
  'letters, accents and emoji are left alone');
select is(private.clean_one_line('Early bird 2'), 'Early bird 2',
  'a value that is already clean is returned as it is (the cleaning is idempotent)');
select is(private.clean_one_line(E' \t\n '), '', 'only whitespace becomes the empty string');
select is(private.clean_one_line(null), null, 'null stays null (the caller decides what null means)');

-- ---------------------------------------------------------------------------
-- The audit log of this file, in general: ids and field names only, never values
-- ---------------------------------------------------------------------------
-- "created_at = now()" means "written by this file": now() is the transaction's own time, every
-- audit row takes it as its default, and this file is one transaction. Without it these
-- assertions read the whole table, and fail on a database that already holds data.
select is((select count(*) from public.audit_log where action in ('ticket_type.created', 'ticket_type.deleted')
             and created_at = now() and (select array_agg(kk.name order by kk.name) from jsonb_object_keys(metadata) as kk(name)) is distinct from array['event_id', 'ticket_type_id']), 0::bigint,
  'every ticket_type.created and ticket_type.deleted entry holds exactly the keys event_id and ticket_type_id');
select is((select count(*) from public.audit_log where action = 'ticket_type.updated'
             and created_at = now() and (select array_agg(kk.name) from jsonb_object_keys(metadata) as kk(name)) is distinct from array['changed']), 0::bigint,
  'every ticket_type.updated entry holds exactly the key changed');
select is((select count(*) from public.audit_log a, jsonb_array_elements_text(a.metadata -> 'changed') as f(field)
            where a.action = 'ticket_type.updated' and a.created_at = now() and f.field not in ('name', 'description', 'price_minor', 'quantity')), 0::bigint,
  'and what it lists is only ever one of the four field names');
select is((select count(*) from public.audit_log where action like 'ticket_type.%' and created_at = now() and metadata::text ~* '(gold|alpha|beta|early|temp|stock|front|manager)'), 0::bigint,
  'no ticket type name or description reached the audit log');
select is((select count(*) from public.audit_log where action like 'ticket_type.%' and created_at = now() and (actor_id is null or org_id is null or event_id is null or entity <> 'ticket_type' or entity_id is null)), 0::bigint,
  'every ticket type audit entry has an actor, an organization, an event, entity ticket_type and an entity id');

select * from finish();
rollback;
