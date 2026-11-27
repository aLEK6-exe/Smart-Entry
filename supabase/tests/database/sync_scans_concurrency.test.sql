-- Step 6.1 Part F: ten scanners upload at the same time (NFR-03).
-- Wave A: ten devices each admit one entry of the SAME ticket. The event lock must
-- leave entries_used at 10, not a lost update and not a double count.
-- Wave B: the same ten devices each admit one entry of their own ticket.
-- Run with:  npm run db:test
--
-- Fixtures are committed because the ten sessions are other connections. Slugs and
-- addresses start with pgtap-sc10 / scanner-%@sc10.test so both ends can clean them.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink;

delete from public.scan_events where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.over_admission_alerts where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.devices where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.tickets where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.order_items where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.orders where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.ticket_types where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.event_assignments where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.events where slug = 'pgtap-sc10';
delete from public.memberships where org_id in (select id from public.organizations where slug = 'pgtap-sc10');
delete from public.organizations where slug = 'pgtap-sc10';
delete from auth.users where email like 'scanner-%@sc10.test';
commit;

begin;
insert into auth.users (id, aud, role, email)
select
  ('00000000-0000-4000-8000-0000000070' || lpad(to_hex(g), 2, '0'))::uuid,
  'authenticated', 'authenticated', format('scanner-%s@sc10.test', g)
from generate_series(1, 10) as g;

insert into public.organizations (id, name, slug) values
  ('00000000-0000-4000-8000-0000000070c1', 'SC10', 'pgtap-sc10');

insert into public.memberships (id, org_id, user_id, role)
select
  ('00000000-0000-4000-8000-0000000071' || lpad(to_hex(g), 2, '0'))::uuid,
  '00000000-0000-4000-8000-0000000070c1',
  ('00000000-0000-4000-8000-0000000070' || lpad(to_hex(g), 2, '0'))::uuid,
  'door_staff'
from generate_series(1, 10) as g;

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status) values
  ('00000000-0000-4000-8000-0000000070e1', '00000000-0000-4000-8000-0000000070c1', 'SC10', 'pgtap-sc10', now() + interval '2 days', now() + interval '3 days', 'published');

insert into public.event_assignments (event_id, membership_id, gate)
select
  '00000000-0000-4000-8000-0000000070e1',
  ('00000000-0000-4000-8000-0000000071' || lpad(to_hex(g), 2, '0'))::uuid,
  'Gate ' || g
from generate_series(1, 10) as g;

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-4000-8000-0000000070d1', '00000000-0000-4000-8000-0000000070e1', 'General', 1000, 100);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-4000-8000-0000000070e2', '00000000-0000-4000-8000-0000000070e1', 'SC10WAVE', 'SC10', 'buyer@sc10.test', '0981000000', 'approved', 11000, 'PYG');

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor) values
  ('00000000-0000-4000-8000-0000000070e3', '00000000-0000-4000-8000-0000000070e2', '00000000-0000-4000-8000-0000000070e1', '00000000-0000-4000-8000-0000000070d1', 11, 1000);

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status) values
  ('00000000-0000-4000-8000-0000000070ff', '00000000-0000-4000-8000-0000000070e2', '00000000-0000-4000-8000-0000000070e3', '00000000-0000-4000-8000-0000000070e1', '00000000-0000-4000-8000-0000000070d1', 'Shared', 100, 1, 'issued');

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status)
select
  ('00000000-0000-4000-8000-0000000074' || lpad(to_hex(g), 2, '0'))::uuid,
  '00000000-0000-4000-8000-0000000070e2',
  '00000000-0000-4000-8000-0000000070e3',
  '00000000-0000-4000-8000-0000000070e1',
  '00000000-0000-4000-8000-0000000070d1',
  'Holder ' || g,
  1, 1, 'issued'
from generate_series(1, 10) as g;
commit;

do $$
begin
  if inet_server_addr() is null or inet_server_addr() in ('127.0.0.1', '::1') then
    raise exception 'this session did not arrive through the stack''s non-loopback address, so ten scanners cannot connect. Run it with npm run db:test.';
  end if;
end
$$;

select plan(11);

create temp table sc10_results (wave int, session_no int, outcome text);
create temp table sc10_times (wave int, ms numeric);

do $wave$
declare
  v_conn text;
  v_wave int;
  v_i int;
  v_done boolean[];
  v_remaining int;
  v_outcome text;
  v_text text;
  v_guard int;
  v_user uuid;
  v_device uuid;
  v_scan uuid;
  v_ticket uuid;
  v_sql text;
  v_started timestamptz;
begin
  v_conn := format(
    'host=%s port=%s dbname=%s user=postgres password=postgres',
    inet_server_addr(), current_setting('port'), current_database());

  for v_wave in 1..2 loop
    v_done := array_fill(false, array[10]);
    v_remaining := 10;
    v_started := clock_timestamp();
    for v_i in 1..10 loop
      v_user := ('00000000-0000-4000-8000-0000000070' || lpad(to_hex(v_i), 2, '0'))::uuid;
      v_device := ('00000000-0000-4000-8000-0000000072' || lpad(to_hex(v_i), 2, '0'))::uuid;
      if v_wave = 1 then
        v_scan := ('00000000-0000-4000-8000-0000000073' || lpad(to_hex(v_i), 2, '0'))::uuid;
        v_ticket := '00000000-0000-4000-8000-0000000070ff'::uuid;
      else
        v_scan := ('00000000-0000-4000-8000-0000000075' || lpad(to_hex(v_i), 2, '0'))::uuid;
        v_ticket := ('00000000-0000-4000-8000-0000000074' || lpad(to_hex(v_i), 2, '0'))::uuid;
      end if;
      v_sql := format(
        $q$select public.sync_scans(%L::uuid, %L::uuid, %L, %L::jsonb)::text from (select set_config('request.jwt.claims', %L, true)) cfg$q$,
        '00000000-0000-4000-8000-0000000070e1',
        v_device,
        'Gate ' || v_i,
        jsonb_build_array(jsonb_build_object(
          'id', v_scan,
          'scannedAt', 1764000000000 + (v_wave * 100) + v_i,
          'outcome', 'admitted',
          'entries', 1,
          'notInPack', false,
          'ticketId', v_ticket,
          'gate', 'Gate ' || v_i,
          'staff', format('scanner-%s@sc10.test', v_i)
        ))::text,
        format('{"sub":"%s","role":"authenticated"}', v_user)
      );
      perform dblink_connect('sc' || v_i, v_conn);
      perform dblink_send_query('sc' || v_i, v_sql);
    end loop;

    v_guard := 0;
    while v_remaining > 0 loop
      v_guard := v_guard + 1;
      if v_guard > 4000 then
        raise exception 'wave % did not finish', v_wave;
      end if;
      perform pg_sleep(0.01);
      for v_i in 1..10 loop
        if not v_done[v_i] and dblink_is_busy('sc' || v_i) = 0 then
          begin
            v_text := null;
            loop
              select r.x into v_outcome from dblink_get_result('sc' || v_i) as r(x text);
              exit when not found;
              v_text := v_outcome;
            end loop;
            insert into sc10_results values (v_wave, v_i, 'ok:' || coalesce(v_text, ''));
          exception when others then
            insert into sc10_results values (v_wave, v_i, sqlerrm);
          end;
          v_done[v_i] := true;
          v_remaining := v_remaining - 1;
        end if;
      end loop;
    end loop;

    insert into sc10_times values (v_wave, round(extract(milliseconds from clock_timestamp() - v_started), 1));
    for v_i in 1..10 loop
      perform dblink_disconnect('sc' || v_i);
    end loop;
  end loop;
end
$wave$;

do $$
declare
  v_times text;
begin
  select string_agg(wave::text || '=' || ms::text || 'ms', ', ' order by wave) into v_times from sc10_times;
  raise notice 'SC10 %', v_times;
end $$;

select is((select count(*) from sc10_results where wave = 1), 10::bigint, 'wave A: all 10 scanners answered');
select is(
  (select count(*) from sc10_results where wave = 1 and outcome like 'ok:%"stored": true%'),
  10::bigint,
  'wave A: each of the 10 admissions was stored once');
select is(
  (select count(*) from public.scan_events where event_id = '00000000-0000-4000-8000-0000000070e1' and ticket_id = '00000000-0000-4000-8000-0000000070ff'),
  10::bigint,
  'wave A: 10 scan rows exist for the shared ticket');
select is(
  (select entries_used from public.tickets where id = '00000000-0000-4000-8000-0000000070ff'),
  10,
  'wave A: entries_used is 10, with no lost update and no double count');
select is(
  (select coalesce(sum(entries), 0) from public.scan_events where ticket_id = '00000000-0000-4000-8000-0000000070ff'),
  10::bigint,
  'wave A: the stored entries sum to 10');
select is(
  (select count(*) from public.devices where event_id = '00000000-0000-4000-8000-0000000070e1'),
  10::bigint,
  'wave A: each scanner registered its own device');
select is(
  (select count(*) from public.over_admission_alerts where event_id = '00000000-0000-4000-8000-0000000070e1'),
  0::bigint,
  'wave A: ten entries of a hundred-entry ticket open no alert');

select is((select count(*) from sc10_results where wave = 2 and outcome like 'ok:%"stored": true%'), 10::bigint,
  'wave B: each scanner stored its own ticket');
select is(
  (select count(*) from public.tickets t
    where t.id::text like '00000000-0000-4000-8000-0000000074%'
      and t.entries_used = 1),
  10::bigint,
  'wave B: each of the ten tickets shows exactly one entry used');
select is(
  (select count(*) from public.scan_events where event_id = '00000000-0000-4000-8000-0000000070e1'),
  20::bigint,
  'wave B: twenty scans in all, none dropped');
select ok(
  (select ms from sc10_times where wave = 1) >= 0 and (select ms from sc10_times where wave = 2) >= 0,
  (select 'ten scanners uploaded in ' || string_agg(wave::text || '=' || ms::text || 'ms', ', ' order by wave) from sc10_times));

select * from finish();

begin;
delete from public.scan_events where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.over_admission_alerts where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.devices where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.tickets where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.order_items where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.orders where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.ticket_types where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.event_assignments where event_id in (select id from public.events where slug = 'pgtap-sc10');
delete from public.events where slug = 'pgtap-sc10';
delete from public.memberships where org_id in (select id from public.organizations where slug = 'pgtap-sc10');
delete from public.organizations where slug = 'pgtap-sc10';
delete from auth.users where email like 'scanner-%@sc10.test';
commit;
