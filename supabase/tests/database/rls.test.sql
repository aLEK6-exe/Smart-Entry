-- RLS tests for schema v0. Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(85);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
-- ---------------------------------------------------------------------------
-- users
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated', 'owner-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa02', 'authenticated', 'authenticated', 'manager-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa03', 'authenticated', 'authenticated', 'reviewer-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa04', 'authenticated', 'authenticated', 'door-a@test.dev'),
  ('00000000-0000-0000-0000-00000000aa05', 'authenticated', 'authenticated', 'rrpp-a@test.dev'),
  ('00000000-0000-0000-0000-00000000bb01', 'authenticated', 'authenticated', 'owner-b@test.dev'),
  ('00000000-0000-0000-0000-00000000cc01', 'authenticated', 'authenticated', 'stranger@test.dev'),
  ('00000000-0000-0000-0000-00000000dd01', 'authenticated', 'authenticated', 'admin@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000dd01');

-- organizations A and B
insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000000a0', 'Org A', 'org-a'),
  ('00000000-0000-0000-0000-0000000000b0', 'Org B', 'org-b');

insert into public.memberships (id, org_id, user_id, role, rrpp_code) values
  ('00000000-0000-0000-0000-00000000ee01', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa01', 'owner', null),
  ('00000000-0000-0000-0000-00000000ee02', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa02', 'manager', null),
  ('00000000-0000-0000-0000-00000000ee03', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa03', 'payment_reviewer', null),
  ('00000000-0000-0000-0000-00000000ee04', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa04', 'door_staff', null),
  ('00000000-0000-0000-0000-00000000ee05', '00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-00000000aa05', 'rrpp', 'ANA123'),
  ('00000000-0000-0000-0000-00000000ee06', '00000000-0000-0000-0000-0000000000b0', '00000000-0000-0000-0000-00000000bb01', 'owner', null);

-- events: A1 published, A2 draft (org A), B1 published (org B)
insert into public.events (id, org_id, slug, title, starts_at, ends_at, status) values
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000000a0', 'event-a1', 'A1 published', now() + interval '10 days', now() + interval '11 days', 'published'),
  ('00000000-0000-0000-0000-0000000001a2', '00000000-0000-0000-0000-0000000000a0', 'event-a2', 'A2 draft', now() + interval '20 days', now() + interval '21 days', 'draft'),
  ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-0000000000b0', 'event-b1', 'B1 published', now() + interval '10 days', now() + interval '11 days', 'published');

-- the door staff member is assigned to A1 only
insert into public.event_assignments (event_id, membership_id) values
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000ee04');

insert into public.ticket_types (id, event_id, name, price_minor, quantity, visibility) values
  ('00000000-0000-0000-0000-0000000002a1', '00000000-0000-0000-0000-0000000001a1', 'General', 50000, 100, 'public'),
  ('00000000-0000-0000-0000-0000000002a2', '00000000-0000-0000-0000-0000000001a1', 'Secret list', 30000, 10, 'link_only');

-- two orders in A1: the first attributed to the RRPP, the second not
insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, rrpp_membership_id) values
  ('00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000001a1', 'ORDA0001', 'Buyer One', 'one@test.dev', '+595981000001', 'approved', 100000, 'PYG', '00000000-0000-0000-0000-00000000ee05'),
  ('00000000-0000-0000-0000-0000000003a2', '00000000-0000-0000-0000-0000000001a1', 'ORDA0002', 'Buyer Two', 'two@test.dev', '+595981000002', 'proof_submitted', 50000, 'PYG', null),
  ('00000000-0000-0000-0000-0000000003b1', '00000000-0000-0000-0000-0000000001b1', 'ORDB0001', 'Buyer B', 'b@test.dev', '+595981000003', 'approved', 50000, 'PYG', null);

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode) values
  ('00000000-0000-0000-0000-0000000004a1', '00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000002a1', 2, 50000, 'separate'),
  ('00000000-0000-0000-0000-0000000004a2', '00000000-0000-0000-0000-0000000003a2', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000002a1', 1, 50000, 'separate');

insert into public.payment_proofs (order_id, event_id, storage_path, file_hash, mime_type, size_bytes) values
  ('00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000001a1/00000000-0000-0000-0000-0000000003a1/p1.jpg', repeat('a', 64), 'image/jpeg', 1000),
  ('00000000-0000-0000-0000-0000000003a2', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000001a1/00000000-0000-0000-0000-0000000003a2/p2.jpg', repeat('b', 64), 'image/jpeg', 1000);

-- Object rows exercise Storage's real SELECT policy without uploading files.
insert into storage.objects (bucket_id, name) values
  ('payment-proofs', '00000000-0000-0000-0000-0000000001a1/00000000-0000-0000-0000-0000000003a1/pgtap-41.jpg'),
  ('payment-proofs', '00000000-0000-0000-0000-0000000001b1/00000000-0000-0000-0000-0000000003b1/pgtap-41.jpg');

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid) values
  ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000004a1', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000002a1', 'Buyer One', 4, 1);

insert into public.devices (id, event_id, user_id, label) values
  ('00000000-0000-0000-0000-0000000006a1', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000aa04', 'Door phone');

-- two scans: one by the door staff member, one by the manager
insert into public.scan_events (id, event_id, ticket_id, device_id, staff_user_id, scanned_at, result, entries) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000006a1', '00000000-0000-0000-0000-00000000aa04', now(), 'admitted', 3),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000005a1', null, '00000000-0000-0000-0000-00000000aa02', now(), 'admitted', 3);

insert into public.over_admission_alerts (id, event_id, ticket_id, entries, entries_admitted) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000005a1', 4, 6);

insert into public.audit_log (actor_id, org_id, action, entity) values
  ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000a0', 'test', 'event');

-- ---------------------------------------------------------------------------
-- anon: no access to any table
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok('select * from public.events', '42501', 'permission denied for table events', 'anon cannot read events');
select throws_ok('select * from public.orders', '42501', 'permission denied for table orders', 'anon cannot read orders');
select throws_ok('select * from public.rrpp_orders', '42501', 'permission denied for view rrpp_orders', 'anon cannot read attributed orders');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  0::bigint, 'anon cannot read private proof objects');

-- ---------------------------------------------------------------------------
-- Owner of org A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);

select is((select count(*) from public.events), 2::bigint, 'owner A sees both events of org A (draft included)');
select is((select count(*) from public.events where org_id = '00000000-0000-0000-0000-0000000000b0'), 0::bigint, 'owner A sees nothing of org B');
select is((select count(*) from public.orders), 2::bigint, 'owner A sees only org A orders');
select is((select count(*) from public.payment_proofs), 2::bigint, 'owner A sees org A proofs');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  1::bigint, 'owner A can read proof objects only for their organization');
select throws_ok(
  $$update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000a0'$$,
  '42501', 'permission denied for table organizations', 'owner cannot suspend their own organization (column grant)');
select throws_ok(
  $$update public.orders set status = 'approved' where id = '00000000-0000-0000-0000-0000000003a2'$$,
  '42501', 'permission denied for table orders', 'orders are read-only from the browser, even for the owner');

select throws_ok($$update public.memberships set active = false where id = '00000000-0000-0000-0000-00000000ee04'$$, '42501', 'permission denied for table memberships', 'owner must use the audited removal RPC');
select throws_ok($$delete from public.memberships where id = '00000000-0000-0000-0000-00000000ee04'$$, '42501', 'permission denied for table memberships', 'owner cannot directly delete membership history');

-- ---------------------------------------------------------------------------
-- Manager of org A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa02","role":"authenticated"}', true);

select is((select count(*) from public.scan_events), 2::bigint, 'manager reads all scans of the event');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  1::bigint, 'manager sees only their organization proof objects');
select throws_ok(
  $$update public.memberships set role = 'owner' where id = '00000000-0000-0000-0000-00000000ee04'$$,
  '42501', 'permission denied for table memberships', 'manager cannot bypass the audited role-change RPC');

select throws_ok($$update public.memberships set role = 'manager' where id = '00000000-0000-0000-0000-00000000ee01'$$, '42501', 'permission denied for table memberships', 'manager cannot directly demote the owner');
update public.events set capacity = 45 where id = '00000000-0000-0000-0000-0000000001a1';
select throws_ok(
  $$update public.over_admission_alerts
       set status = 'acknowledged', acknowledged_by = '00000000-0000-0000-0000-00000000aa02', note = 'checked with staff'
     where id = '00000000-0000-0000-0000-0000000008a1'$$,
  '42501', 'permission denied for table over_admission_alerts',
  'manager cannot acknowledge an alert by a direct update');
select is(
  (select public.acknowledge_alert('00000000-0000-0000-0000-0000000008a1', 'checked with staff')->>'status'),
  'acknowledged',
  'manager acknowledges an alert through the audited door');

reset role;
select is((select role::text from public.memberships where id = '00000000-0000-0000-0000-00000000ee01'), 'owner', 'manager cannot demote the owner through a direct update');
select is((select capacity from public.events where id = '00000000-0000-0000-0000-0000000001a1'), 45, 'manager can edit events (capacity keeps its direct grant; the edit-form fields and the settings go through update_event and update_event_settings)');
select is((select status::text from public.over_admission_alerts where id = '00000000-0000-0000-0000-0000000008a1'), 'acknowledged', 'the audited door acknowledged the alert');

-- ---------------------------------------------------------------------------
-- Payment reviewer of org A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa03","role":"authenticated"}', true);

select is((select count(*) from public.payment_proofs), 2::bigint, 'reviewer sees payment proofs');
select is((select min(name) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  '00000000-0000-0000-0000-0000000001a1/00000000-0000-0000-0000-0000000003a1/pgtap-41.jpg',
  'reviewer can read their organization proof object');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  1::bigint, 'reviewer cannot read another organization proof object');
select is((select count(*) from public.tickets), 0::bigint, 'reviewer does not see tickets');
select is((select count(*) from public.scan_events), 0::bigint, 'reviewer does not see scans');
select is((select count(*) from public.over_admission_alerts), 0::bigint, 'reviewer does not see over-admission alerts');
update public.events set capacity = 30 where id = '00000000-0000-0000-0000-0000000001a1';

reset role;
select is((select capacity from public.events where id = '00000000-0000-0000-0000-0000000001a1'), 45, 'reviewer cannot edit events (capacity: the update matches no rows)');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Door staff of org A (assigned to A1 only)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);

select is((select count(*) from public.orders), 0::bigint, 'door staff cannot see orders');
select is((select count(*) from public.payment_proofs), 0::bigint, 'door staff cannot see proofs');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  0::bigint, 'an event assignment does not grant proof object access');
select is((select count(*) from public.tickets), 0::bigint, 'door staff cannot see the ticket list');
select is((select count(*) from public.events), 1::bigint, 'door staff see only the event they are assigned to');
select is((select count(*) from public.scan_events), 1::bigint, 'door staff see only their own scans');

-- ---------------------------------------------------------------------------
-- RRPP of org A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);

select is((select count(*) from public.orders), 0::bigint, 'RRPP cannot read the orders table');
select is((select count(*) from public.payment_proofs), 0::bigint, 'RRPP cannot read proofs');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  0::bigint, 'order attribution does not grant proof object access');
select is((select count(*) from public.rrpp_orders), 1::bigint, 'RRPP sees only their own attributed order through the view');
select is((select count(*) from public.ticket_types), 1::bigint, 'RRPP sees public ticket types but not link-only ones');

-- ---------------------------------------------------------------------------
-- Organization B owner and a stranger
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000bb01","role":"authenticated"}', true);
select is((select count(*) from public.events where org_id = '00000000-0000-0000-0000-0000000000a0'), 0::bigint, 'owner B cannot see org A events');
select is((select min(name) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  '00000000-0000-0000-0000-0000000001b1/00000000-0000-0000-0000-0000000003b1/pgtap-41.jpg',
  'owner B can read their organization proof object only');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000cc01","role":"authenticated"}', true);
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  0::bigint, 'a signed-in nonmember cannot read proof objects');
select throws_ok(
  $$select * from public.admin_create_organization('Stranger Org', 'stranger-org', 'stranger@test.dev')$$,
  '42501', 'not allowed', 'a signed-in user cannot create an organization: the platform does');
select is((select count(*) from public.memberships where role = 'owner'), 0::bigint, 'and a nonmember sees no owner membership at all');

reset role;

-- ---------------------------------------------------------------------------
-- Integrity rules (as postgres)
-- ---------------------------------------------------------------------------
select throws_ok(
  $$delete from public.memberships where id = '00000000-0000-0000-0000-00000000ee06'$$,
  'P0001', 'organization must keep at least one owner', 'the last owner cannot be removed');
select throws_ok(
  $$update public.audit_log set action = 'tampered'$$,
  'P0001', 'audit_log is append-only', 'audit log cannot be edited');

-- Step 4.1: RRPP view authorization must track current membership and tenant.
select is(has_table_privilege('anon', 'public.rrpp_orders', 'SELECT'), false, 'anon cannot read RRPP orders');
select is(has_table_privilege('anon', 'public.rrpp_order_items', 'SELECT'), false, 'anon cannot read RRPP order items');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select is((select count(*) from public.rrpp_order_items), 1::bigint, 'active RRPP reads their attributed order items');
reset role;

-- Simulate malformed historical attribution through a privileged fixture write.
update public.orders set rrpp_membership_id = '00000000-0000-0000-0000-00000000ee05' where id = '00000000-0000-0000-0000-0000000003b1';
insert into public.ticket_types (id,event_id,name,price_minor,quantity) values ('00000000-0000-0000-0000-0000000002b1','00000000-0000-0000-0000-0000000001b1','Foreign general',50000,100);
insert into public.order_items (order_id,event_id,ticket_type_id,quantity,unit_price_minor) values ('00000000-0000-0000-0000-0000000003b1','00000000-0000-0000-0000-0000000001b1','00000000-0000-0000-0000-0000000002b1',1,50000);
set local role authenticated;
select is((select count(*) from public.rrpp_orders), 1::bigint, 'cross-organization attribution does not expose foreign orders');
select is((select count(*) from public.rrpp_order_items), 1::bigint, 'cross-organization attribution does not expose foreign order items');
reset role;
update public.memberships set active = false where id = '00000000-0000-0000-0000-00000000ee05';
set local role authenticated;
select is((select count(*) from public.rrpp_orders), 0::bigint, 'removed RRPP loses historical order access');
select is((select count(*) from public.rrpp_order_items), 0::bigint, 'removed RRPP loses historical order item access');
reset role;
update public.memberships set active = true, role = 'door_staff', rrpp_code = null where id = '00000000-0000-0000-0000-00000000ee05';
set local role authenticated;
select is((select count(*) from public.rrpp_orders), 0::bigint, 'a former RRPP cannot read attributed orders');
select is((select count(*) from public.rrpp_order_items), 0::bigint, 'a former RRPP cannot read attributed order items');
reset role;
update public.memberships set role = 'rrpp', rrpp_code = 'ANA123' where id = '00000000-0000-0000-0000-00000000ee05';
set local role authenticated;
select is((select count(*) from public.rrpp_orders), 1::bigint, 'restored RRPP role restores legitimate order access');
select is((select count(*) from public.rrpp_order_items), 1::bigint, 'restored RRPP role restores legitimate item access');
reset role;

-- Scanner authorization follows current event assignments, not historical ownership.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa04","role":"authenticated"}', true);
select is((select count(*) from public.devices), 1::bigint, 'assigned door staff sees own device');
select is((select count(*) from public.event_assignments), 1::bigint, 'assigned door staff sees own assignment');
reset role;
delete from public.event_assignments where membership_id = '00000000-0000-0000-0000-00000000ee04';
set local role authenticated;
select is((select count(*) from public.events), 0::bigint, 'unassigned door staff loses event access');
select is((select count(*) from public.scan_events), 0::bigint, 'unassigned door staff loses scan access');
select is((select count(*) from public.devices), 0::bigint, 'unassigned door staff loses device access');
select is((select count(*) from public.event_assignments), 0::bigint, 'unassigned door staff sees no assignments');
reset role;
insert into public.event_assignments (event_id,membership_id) values ('00000000-0000-0000-0000-0000000001b1','00000000-0000-0000-0000-00000000ee04');
set local role authenticated;
select is(private.is_assigned_to_event('00000000-0000-0000-0000-0000000001b1'), false, 'malformed foreign assignment grants no authorization');
select is((select count(*) from public.events), 0::bigint, 'foreign assignment exposes no event');
select is((select count(*) from public.event_assignments), 0::bigint, 'foreign assignment itself is hidden');
reset role;
delete from public.event_assignments where membership_id = '00000000-0000-0000-0000-00000000ee04';
insert into public.event_assignments (event_id,membership_id) values ('00000000-0000-0000-0000-0000000001a1','00000000-0000-0000-0000-00000000ee04');
update public.memberships set active = false where id = '00000000-0000-0000-0000-00000000ee04';
set local role authenticated;
select is((select count(*) from public.events), 0::bigint, 'removed door staff loses event access');
select is((select count(*) from public.scan_events), 0::bigint, 'removed door staff loses scan access');
select is((select count(*) from public.devices), 0::bigint, 'removed door staff loses device access');
select is((select count(*) from public.event_assignments), 0::bigint, 'removed door staff loses assignment access');
reset role;
update public.memberships set active = true, role = 'payment_reviewer' where id = '00000000-0000-0000-0000-00000000ee04';
set local role authenticated;
select is((select count(*) from public.scan_events), 0::bigint, 'former door staff cannot read historical personal scans');
select is((select count(*) from public.devices), 0::bigint, 'former door staff cannot read historical devices');
select is((select count(*) from public.event_assignments), 0::bigint, 'former door staff cannot read stale assignments');
reset role;
update public.memberships set role = 'door_staff' where id = '00000000-0000-0000-0000-00000000ee04';
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-0000000000a0';
set local role authenticated;
select is((select count(*) from public.events), 0::bigint, 'suspension removes door event access');
select is((select count(*) from public.scan_events), 0::bigint, 'suspension removes door scan access');
select is((select count(*) from public.devices), 0::bigint, 'suspension removes door device access');
select is((select count(*) from public.event_assignments), 0::bigint, 'suspension removes door assignment access');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa05","role":"authenticated"}', true);
select is((select count(*) from public.rrpp_orders), 0::bigint, 'suspension removes RRPP order access');
select is((select count(*) from public.rrpp_order_items), 0::bigint, 'suspension removes RRPP item access');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true);
select is((select count(*) from public.events), 0::bigint, 'suspension removes owner event access');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  0::bigint, 'suspension removes owner proof object access');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd01","role":"authenticated"}', true);
select is((select count(*) from public.scan_events where event_id = '00000000-0000-0000-0000-0000000001a1'), 2::bigint, 'platform admin retains historical scan access');
select is((select count(*) from public.devices where event_id = '00000000-0000-0000-0000-0000000001a1'), 1::bigint, 'platform admin retains device access');
select is((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like '%/pgtap-41.jpg'),
  2::bigint, 'platform admin can read proof objects across organizations after suspension');
reset role;

select * from finish();
rollback;
