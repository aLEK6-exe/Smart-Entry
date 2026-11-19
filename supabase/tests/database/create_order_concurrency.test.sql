-- The concurrency test of step 2.1: 50 parallel orders against a stock of 10 (and 50 orders of 3
-- entries against another stock of 10). Run with:  npm run db:test   (npx supabase test db)
--
-- WHY THIS FILE EXISTS APART FROM create_order.test.sql. The rules of create_order were checked there in
-- one transaction; the reservation is the one thing that can only be proved with REAL parallel sessions
-- hammering the same ticket type row, which a pgTAP file on one connection cannot fake (the 1.11 notes
-- said so and deferred exactly this). Here 50 dblink sessions call create_order at the same time and the
-- file asserts that exactly the stock available becomes orders: never more, never less.
--
-- WHY THE FIXTURES ARE COMMITTED AND THE FILE CLEANS UP AFTER ITSELF. The 50 sessions are separate
-- connections: they cannot see rows created in this session's open transaction, so the fixtures are
-- written and COMMITTED first (pgTAP's plan survives a commit; that was checked when writing this). The
-- price of that is a hard failure leaving rows behind, so the file begins and ends by deleting everything
-- whose slug starts with 'pgtap-coc-', and both deletes and inserts are ordinary SQL a developer can
-- re-run. The events and their orders die in the right order: orders first (their foreign key is ON
-- DELETE RESTRICT against events), then the events (their types cascade).
--
-- HOW THE 50 SESSIONS CONNECT, AND WHY host= IS NOT 127.0.0.1. Supabase's Postgres refuses a dblink from
-- a non-superuser unless the connection really used a password, and the loopback lines of the local
-- stack's pg_hba are trust — a password given there is never USED. So the file connects through the
-- container's own non-loopback address, taken from inet_server_addr() (the address this session itself
-- arrived on when `npm run db:test` runs it), where pg_hba demands scram-sha-256 and the password counts.
-- The password is the local stack's standard 'postgres': db:test only ever runs against the local stack,
-- and if you changed the stack's password you must change it here too. If the session did not arrive
-- through such an address the file says so instead of hanging.
--
-- THE WAVES. Wave A: 50 sessions each order 1 entry of a type with quantity 10 → exactly 10 succeed, 40
-- read sold_out, and the type's committed is exactly 10 (TKT-04: the pending orders ARE the reservation).
-- Wave B: 50 sessions each order 3 entries of a type with quantity 10 and min_per_order 3 → exactly 3
-- succeed (9 entries), 47 read sold_out, and 1 entry is left below the minimum, sold out for every
-- buyer (1.12(a), D11: entries, not QR codes, are what is counted).
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink;

-- Leftovers of a previous failed run (this file commits; see the header).
delete from public.orders where event_id in (select id from public.events where slug like 'pgtap-coc-%');
delete from public.events where slug like 'pgtap-coc-%';
delete from public.organizations where slug = 'pgtap-coc-org';
commit;

begin;
-- The fixtures. Plain inserts as the postgres role: create_order has no organizer authority to fake.
insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-000000c0c000', 'COC Org', 'pgtap-coc-org');

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes, max_entries_per_order) values
  ('00000000-0000-0000-0000-000000c0e0a1', '00000000-0000-0000-0000-000000c0c000', 'COC Wave A', 'pgtap-coc-a', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 30, 50),
  ('00000000-0000-0000-0000-000000c0e0b2', '00000000-0000-0000-0000-000000c0c000', 'COC Wave B', 'pgtap-coc-b', now() + interval '2 days', now() + interval '3 days', 'published', 'PYG', 30, 50);

insert into public.ticket_types (id, event_id, name, price_minor, quantity, min_per_order) values
  ('00000000-0000-0000-0000-000000c0a00b', '00000000-0000-0000-0000-000000c0e0a1', 'COC Stock A', 1000, 10, 1),
  ('00000000-0000-0000-0000-000000c0a00c', '00000000-0000-0000-0000-000000c0e0b2', 'COC Stock B', 3000, 10, 3);
commit;

-- Guard: the dblink route below only works when this session arrived through a non-loopback address
-- (npm run db:test always does: it runs against the local stack).
do $$
begin
  if inet_server_addr() is null or inet_server_addr() in ('127.0.0.1', '::1') then
    raise exception 'this session did not arrive through the stack''s non-loopback address, so 50 dblink sessions cannot reach the database with real password authentication. Run it with npm run db:test (npx supabase test db).';
  end if;
end
$$;

select plan(16);

-- The outcomes of the 100 calls, filled by the DO blocks below. A temp table (without ON COMMIT) so it
-- survives the commits this file must make, and disappears with the session.
create temp table coc_results (wave int, session_no int, outcome text);

-- One wave of 50: connect 50 named dblink sessions, send all 50 create_order calls without waiting for
-- any of them, then poll until every one has answered, and record 'ok' or the remote error message.
do $wave$
declare
  v_conn text;
  v_i int;
  v_wave int;
  v_event uuid;
  v_type uuid;
  v_qty int;
  v_done boolean[];
  v_remaining int;
  v_outcome text;
  v_guard int;
begin
  v_conn := format(
    'host=%s port=%s dbname=%s user=postgres password=postgres',
    inet_server_addr(), current_setting('port'), current_database());

  for v_wave in 1..2 loop
    if v_wave = 1 then
      v_event := '00000000-0000-0000-0000-000000c0e0a1'::uuid;
      v_type  := '00000000-0000-0000-0000-000000c0a00b'::uuid;
      v_qty   := 1;
    else
      v_event := '00000000-0000-0000-0000-000000c0e0b2'::uuid;
      v_type  := '00000000-0000-0000-0000-000000c0a00c'::uuid;
      v_qty   := 3;
    end if;

    v_done := array_fill(false, array[50]);
    v_remaining := 50;

    for v_i in 1..50 loop
      perform dblink_connect('coc' || v_i, v_conn);
      perform dblink_send_query('coc' || v_i, format(
        $query$select public.create_order(%L::uuid, %L, %L, %L, null, %L::jsonb)::text$query$,
        v_event,
        'Buyer ' || v_i,
        format('buyer%s%s@coc.dev', (array['a', 'b'])[v_wave], v_i),
        -- One phone PER SESSION, on purpose since 2.9 Part 3: the open-order limits (3 per
        -- phone's digits, per event) would otherwise cap each wave at 3 ok and turn the other
        -- refusals into open_orders_phone_limit answers. This suite owns the oversell
        -- machinery, not the limit behavior — open_order_limits.test.sql owns that — so every
        -- session is a distinct buyer by email AND by digits, and only the stock decides.
        format('0981 111 %s', lpad(v_i::text, 3, '0')),
        jsonb_build_array(jsonb_build_object('ticket_type_id', v_type, 'quantity', v_qty))::text
      ));
    end loop;

    -- Poll. Every session answered when its result set has been read to the end; a remote error (a
    -- refusal is not a failure of the test) surfaces on dblink_get_result and is recorded as the
    -- message create_order raised, so the assertions below can check that it was exactly sold_out.
    v_guard := 0;
    while v_remaining > 0 loop
      v_guard := v_guard + 1;
      if v_guard > 2000 then
        raise exception 'the wave % sessions did not all answer', v_wave;
      end if;
      perform pg_sleep(0.01);
      for v_i in 1..50 loop
        if not v_done[v_i] and dblink_is_busy('coc' || v_i) = 0 then
          begin
            loop
              select r.x into v_outcome from dblink_get_result('coc' || v_i) as r(x text);
              exit when not found;
            end loop;
            insert into coc_results values (v_wave, v_i, 'ok');
          exception when others then
            insert into coc_results values (v_wave, v_i, sqlerrm);
          end;
          -- Drain whatever is left so the connection can be closed.
          begin
            loop
              select r.x into v_outcome from dblink_get_result('coc' || v_i) as r(x text);
              exit when not found;
            end loop;
          exception when others then
            null;
          end;
          v_done[v_i] := true;
          v_remaining := v_remaining - 1;
        end if;
      end loop;
    end loop;

    for v_i in 1..50 loop
      perform dblink_disconnect('coc' || v_i);
    end loop;
  end loop;
end
$wave$;

-- ---------------------------------------------------------------------------
-- Wave A: 50 orders of 1 entry against a stock of 10
-- ---------------------------------------------------------------------------
select is((select count(*) from coc_results where wave = 1), 50::bigint,
  'wave A: all 50 sessions answered, none hung or crashed');
select is((select count(*) from coc_results where wave = 1 and outcome = 'ok'), 10::bigint,
  'wave A: exactly 10 of the 50 parallel orders succeeded — no oversell, no lost order');
select is((select count(*) from coc_results where wave = 1 and outcome = 'sold_out'), 40::bigint,
  'wave A: the other 40 read exactly sold_out');
select is((select count(*) from coc_results where wave = 1 and outcome not in ('ok', 'sold_out')), 0::bigint,
  'wave A: no other error of any kind');
select is((select count(*) from public.orders where event_id = '00000000-0000-0000-0000-000000c0e0a1'), 10::bigint,
  'wave A: 10 order rows exist');
select is((select count(*) from public.orders where event_id = '00000000-0000-0000-0000-000000c0e0a1'
             and status = 'pending_payment'), 10::bigint,
  'wave A: all of them pending_payment (the hold IS the reservation)');
select is((select count(distinct reference) from public.orders where event_id = '00000000-0000-0000-0000-000000c0e0a1'), 10::bigint,
  'wave A: 10 distinct references, generated under contention with no collision');
select is((select bool_and(reference ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ123456789]{8}$')
             from public.orders where event_id = '00000000-0000-0000-0000-000000c0e0a1'), true,
  'wave A: every reference is 8 characters of the lookalike-free alphabet');
select is(private.ticket_type_committed('00000000-0000-0000-0000-000000c0a00b'), 10::bigint,
  'wave A: committed is exactly the stock (TKT-04)');
select is((select coalesce(sum(quantity), 0) from public.order_items where ticket_type_id = '00000000-0000-0000-0000-000000c0a00b'), 10::bigint,
  'wave A: the order lines sum to exactly 10 entries, never more');

-- ---------------------------------------------------------------------------
-- Wave B: 50 orders of 3 entries against a stock of 10, min 3 per order
-- ---------------------------------------------------------------------------
select is((select count(*) from coc_results where wave = 2 and outcome = 'ok'), 3::bigint,
  'wave B: exactly 3 of the 50 succeeded (9 entries: entries are the unit, D11)');
select is((select count(*) from coc_results where wave = 2 and outcome = 'sold_out'), 47::bigint,
  'wave B: the other 47 read exactly sold_out');
select is((select count(*) from coc_results where wave = 2 and outcome not in ('ok', 'sold_out')), 0::bigint,
  'wave B: no other error of any kind (a request of 3 still clears min_per_order 3: sold_out, not quantity_below_min)');
select is(private.ticket_type_committed('00000000-0000-0000-0000-000000c0a00c'), 9::bigint,
  'wave B: committed is 9, and the 1 left is below the minimum: sold out for every buyer');
select is((select coalesce(sum(quantity), 0) from public.order_items where ticket_type_id = '00000000-0000-0000-0000-000000c0a00c'), 9::bigint,
  'wave B: the order lines sum to exactly 9 entries');
select is((select quantity - private.ticket_type_committed(id)
             from public.ticket_types where id = '00000000-0000-0000-0000-000000c0a00c'), 1::bigint,
  'wave B: 1 entry remains, held stock released by nothing — exactly what 2.8 will expire');

select * from finish();

begin;
-- The cleanup (see the header): committed, so a green run leaves nothing behind either.
delete from public.orders where event_id in (select id from public.events where slug like 'pgtap-coc-%');
delete from public.events where slug like 'pgtap-coc-%';
delete from public.organizations where slug = 'pgtap-coc-org';
commit;
