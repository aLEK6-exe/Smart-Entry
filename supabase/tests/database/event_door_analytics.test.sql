begin;
create extension if not exists pgtap with schema extensions;
set local timezone to 'UTC';
select plan(27);

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-000000df0101', 'authenticated', 'authenticated', 'owner-door-analytics@test.dev'),
  ('00000000-0000-0000-0000-000000df0102', 'authenticated', 'authenticated', 'manager-door-analytics@test.dev'),
  ('00000000-0000-0000-0000-000000df0103', 'authenticated', 'authenticated', 'staff-door-analytics@test.dev'),
  ('00000000-0000-0000-0000-000000df0104', 'authenticated', 'authenticated', 'admin-door-analytics@test.dev');

insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-000000df0104');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-000000df0201', 'Door analytics test', 'pgtap-door-analytics');

insert into public.memberships (org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-000000df0201', '00000000-0000-0000-0000-000000df0101', 'owner', true),
  ('00000000-0000-0000-0000-000000df0201', '00000000-0000-0000-0000-000000df0102', 'manager', true),
  ('00000000-0000-0000-0000-000000df0201', '00000000-0000-0000-0000-000000df0103', 'door_staff', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, timezone, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0201', 'Door analytics', 'door-analytics',
   '2026-09-01 18:00+00', '2026-09-02 03:00+00', 'America/Asuncion', 'published', 'PYG', 30);

insert into public.ticket_types (id, event_id, name, price_minor, quantity, sort_order) values
  ('00000000-0000-0000-0000-000000df0401', '00000000-0000-0000-0000-000000df0301', 'General', 10000, 100, 0);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-000000df0501', '00000000-0000-0000-0000-000000df0301', 'DOOR01', 'Family', 'family-door-analytics@test.dev', '0971000001', 'approved', 110000, 'PYG'),
  ('00000000-0000-0000-0000-000000df0502', '00000000-0000-0000-0000-000000df0301', 'DOOR02', 'Unapproved', 'unapproved-door-analytics@test.dev', '0971000002', 'pending_payment', 80000, 'PYG');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode) values
  ('00000000-0000-0000-0000-000000df0601', '00000000-0000-0000-0000-000000df0501', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 4, 10000, 'group'),
  ('00000000-0000-0000-0000-000000df0602', '00000000-0000-0000-0000-000000df0501', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 2, 10000, 'group'),
  ('00000000-0000-0000-0000-000000df0603', '00000000-0000-0000-0000-000000df0501', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 5, 10000, 'group'),
  ('00000000-0000-0000-0000-000000df0604', '00000000-0000-0000-0000-000000df0502', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 8, 10000, 'group');

-- Set allowances independently of entries_used so the report must consult the ledger.
insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at) values
  ('00000000-0000-0000-0000-000000df0701', '00000000-0000-0000-0000-000000df0501', '00000000-0000-0000-0000-000000df0601', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 'Family Pass', 4, 1, 'issued', null),
  ('00000000-0000-0000-0000-000000df0702', '00000000-0000-0000-0000-000000df0501', '00000000-0000-0000-0000-000000df0602', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 'Second Family', 2, 1, 'issued', null),
  ('00000000-0000-0000-0000-000000df0703', '00000000-0000-0000-0000-000000df0501', '00000000-0000-0000-0000-000000df0603', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 'Voided Pass', 5, 1, 'voided', '2026-09-01 20:00+00'),
  ('00000000-0000-0000-0000-000000df0704', '00000000-0000-0000-0000-000000df0502', '00000000-0000-0000-0000-000000df0604', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0401', 'Unapproved Pass', 8, 1, 'issued', null);

insert into public.devices (id, event_id, user_id, gate, last_sync_at, pending_scans) values
  ('00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 20:30+00', 3),
  ('00000000-0000-0000-0000-000000df0802', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0101', 'B', '2026-09-01 20:35+00', 7);

-- Delayed receipts, two scan-time endpoints, a reversal and off-scope gate/device activity.
insert into public.scan_events
  (id, event_id, ticket_id, device_id, staff_user_id, gate, scanned_at, received_at, result, reject_reason, entries, synced_offline)
values
  ('00000000-0000-0000-0000-000000df0901', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:05+00', '2026-09-01 20:00+00', 'admitted', null, 2, true),
  ('00000000-0000-0000-0000-000000df0902', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:10+00', '2026-09-01 20:00+00', 'manual_admitted', null, 3, true),
  ('00000000-0000-0000-0000-000000df0903', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:15+00', '2026-09-01 20:00+00', 'admitted', null, 1, true),
  ('00000000-0000-0000-0000-000000df0904', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:25+00', '2026-09-01 20:00+00', 'rejected', 'all_used', 0, true),
  ('00000000-0000-0000-0000-000000df0905', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:30+00', '2026-09-01 20:00+00', 'admitted', null, 1, true),
  ('00000000-0000-0000-0000-000000df0906', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701',
   '00000000-0000-0000-0000-000000df0802', '00000000-0000-0000-0000-000000df0101', 'A', '2026-09-01 18:17+00', '2026-09-01 20:00+00', 'admitted', null, 1, true),
  ('00000000-0000-0000-0000-000000df0907', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0702',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'B', '2026-09-01 18:20+00', '2026-09-01 20:00+00', 'admitted', null, 1, true),
  ('00000000-0000-0000-0000-000000df0908', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0703',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:04+00', '2026-09-01 20:00+00', 'admitted', null, 2, true),
  ('00000000-0000-0000-0000-000000df0909', '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0704',
   '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:04+00', '2026-09-01 20:00+00', 'admitted', null, 2, true);

insert into public.scan_reversals (id, scan_id, reversed_at) values
  ('00000000-0000-0000-0000-000000df0a01', '00000000-0000-0000-0000-000000df0902', '2026-09-01 20:01+00');

insert into public.over_admission_alerts (event_id, ticket_id, entries, entries_admitted) values
  ('00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701', 4, 5);

-- More than one raw page matches the gate, device and order, but only appears outside the scan-time window.
insert into public.scan_events (id, event_id, ticket_id, device_id, staff_user_id, gate, scanned_at, received_at, result, reject_reason)
select gen_random_uuid(), '00000000-0000-0000-0000-000000df0301', '00000000-0000-0000-0000-000000df0701',
       '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103', 'A', '2026-09-01 18:04+00'::timestamptz,
       '2026-09-01 21:00+00'::timestamptz, 'rejected'::public.scan_result, 'invalid'::public.scan_reject_reason
from generate_series(1, 51);

select has_function('public', 'can_read_event_analytics', array['uuid'], 'analytics has a shared read gate');
select has_function('public', 'get_event_door_analytics',
  array['uuid', 'timestamptz', 'timestamptz', 'text', 'uuid'], 'door analytics accepts the shared scope');
select has_function('public', 'list_scan_history_v3',
  array['uuid', 'text', 'scan_result', 'text', 'uuid', 'uuid', 'timestamptz', 'uuid', 'timestamptz', 'timestamptz'],
  'history v3 extends the cursor with a scan-time range');

select ok(not has_function_privilege('anon', 'public.can_read_event_analytics(uuid)', 'execute'), 'anon cannot execute the read gate');
select ok(not has_function_privilege('service_role', 'public.can_read_event_analytics(uuid)', 'execute'), 'service role does not have the authenticated read gate');
select ok(not has_function_privilege('anon', 'public.get_event_door_analytics(uuid,timestamptz,timestamptz,text,uuid)', 'execute'), 'anon cannot execute door analytics');
select ok(not has_function_privilege('anon', 'public.list_scan_history_v3(uuid,text,public.scan_result,text,uuid,uuid,timestamptz,uuid,timestamptz,timestamptz)', 'execute'), 'anon cannot execute history v3');

set local role authenticated;
select is(public.can_read_event_analytics('00000000-0000-0000-0000-000000df0301'), false, 'a missing user cannot read an existing event');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000df0103', true);
select is(public.can_read_event_analytics('00000000-0000-0000-0000-000000df0301'), false, 'door staff cannot read analytics');
select throws_ok(
  $$select public.get_event_door_analytics('00000000-0000-0000-0000-000000df0301', null, null, null, null)$$,
  '42501', 'not allowed', 'door analytics enforces the read gate');
select throws_ok(
  $$select public.list_scan_history_v3('00000000-0000-0000-0000-000000df0301', null, null, null, null, null, null, null, null, null)$$,
  '42501', 'not allowed', 'history v3 enforces the read gate');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000df0104', true);
select is(public.can_read_event_analytics('00000000-0000-0000-0000-000000df0301'), true, 'a platform admin without membership can read analytics');
select is(public.can_read_event_analytics('00000000-0000-0000-0000-000000dfffff'), false, 'the platform admin read gate checks event existence');
select lives_ok(
  $$select public.get_event_door_analytics('00000000-0000-0000-0000-000000df0301', null, null, null, null)$$,
  'a platform admin can execute the door analytics read');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000df0102', true);
select is(public.can_read_event_analytics('00000000-0000-0000-0000-000000df0301'), true, 'an event manager can read analytics');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000df0101', true);
create temporary table door_analytics_result on commit drop as
select public.get_event_door_analytics('00000000-0000-0000-0000-000000df0301',
  '2026-09-01 18:05+00', '2026-09-01 18:30+00', ' A ', '00000000-0000-0000-0000-000000df0801') as body;

select is((select body->'totals' from door_analytics_result),
  '{"scans":4,"entries_admitted":3,"unique_tickets":1,"admitted":2,"manual_admitted":1,"cancelled":0,"rejected":1,"reversed_admissions":1,"entries_restored":3,"by_reject_reason":{"invalid":0,"forged":0,"wrong_event":0,"voided":0,"all_used":1},"not_in_pack":0,"repeat_reads":{"reads":3,"tickets":1}}'::jsonb,
  'scanned_at, trimmed gate and device scope all reconciliation totals');

select is((select body->'by_gate' from door_analytics_result), '[{"gate":"A","scans":4,"entries":3}]'::jsonb,
  'gate breakdown counts net admissions within the shared scope');

select is((select body->'by_device' from door_analytics_result),
  '[{"device":"00000000-0000-0000-0000-000000df0801","scans":4,"entries":3}]'::jsonb,
  'device breakdown counts net admissions within the shared scope');

select is((select body->'by_staff' from door_analytics_result),
  '[{"staff":"00000000-0000-0000-0000-000000df0103","email":"staff-door-analytics@test.dev","scans":4,"entries":3,"rejected":1,"first_scan":"2026-09-01T18:05:00+00:00","last_scan":"2026-09-01T18:25:00+00:00","gates":["A"],"devices":["00000000-0000-0000-0000-000000df0801"]}]'::jsonb,
  'staff summary follows the filtered scan ledger and its device times');

select is((select body->'staff_breakdown' from door_analytics_result),
  '[{"staff":"00000000-0000-0000-0000-000000df0103","gate":"A","device":"00000000-0000-0000-0000-000000df0801","scans":4,"entries":3,"rejected":1,"last_sync_at":"2026-09-01T20:30:00+00:00","pending_scans":3}]'::jsonb,
  'staff detail joins latest device heartbeat outside the scan-time window');

select is((select body->'flow' from door_analytics_result),
  '[{"bucket_at":"2026-09-01T18:00:00+00:00","entries":2},{"bucket_at":"2026-09-01T18:15:00+00:00","entries":1}]'::jsonb,
  'door flow groups net admissions by quarter-hour scan time');

select is((select body->'alerts' from door_analytics_result),
  '{"open":1,"acknowledged":0,"resolved":0,"live_excess":1}'::jsonb,
  'alert counts remain event-wide');

select is((select body->'progress' from door_analytics_result),
  '{"allowed":6,"admitted":6,"unused":1}'::jsonb,
  'progress uses approved, issued tickets and clamps unused entries per ticket');

select is(
  public.get_event_door_analytics('00000000-0000-0000-0000-000000df0301', null, null, null, null) - array['flow','progress','staff_breakdown'],
  public.get_scan_report('00000000-0000-0000-0000-000000df0301'),
  'unfiltered analytics preserves the legacy report fields');

select is(
  (select array_agg(scan_id order by scan_received_at desc, scan_id desc)
   from public.list_scan_history_v3('00000000-0000-0000-0000-000000df0301', 'door01', null, 'A',
      '00000000-0000-0000-0000-000000df0801', null, null, null, '2026-09-01 18:05+00', '2026-09-01 18:30+00')),
  array['00000000-0000-0000-0000-000000df0904', '00000000-0000-0000-0000-000000df0903',
        '00000000-0000-0000-0000-000000df0902', '00000000-0000-0000-0000-000000df0901']::uuid[],
  'history filters by scanned_at before taking its received_at-ordered page');

select is(
  (select scan_reversal_id
   from public.list_scan_history_v3('00000000-0000-0000-0000-000000df0301', 'family pass', 'manual_admitted', 'A',
     '00000000-0000-0000-0000-000000df0801', '00000000-0000-0000-0000-000000df0103',
     '2026-09-01 20:00+00', '00000000-0000-0000-0000-000000df0903', '2026-09-01 18:05+00', '2026-09-01 18:30+00')),
  '00000000-0000-0000-0000-000000df0a01'::uuid,
  'history retains reversal details and the received-time cursor breaks ties by id');

select throws_ok(
  $$select public.list_scan_history_v3('00000000-0000-0000-0000-000000df0301', null, null, null, null, null, now(), null, null, null)$$,
  '22023', 'cursor_invalid', 'history still requires both cursor fields');

select * from finish();
rollback;
