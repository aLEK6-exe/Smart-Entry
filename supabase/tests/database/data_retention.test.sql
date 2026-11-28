-- Tests for data retention (step 6.3; NFR-07): private.retention_window, public.retention_due_proofs,
-- public.retention_delete_proofs, public.preview_data_retention, public.apply_data_retention
-- (their grants, what is due and what is not, a proof uploaded after the event, what
-- "anonymized" leaves and takes, idempotence, the job's silence) and the pg_cron schedule.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- Rows are inserted DIRECTLY, as the postgres role: how an order came to be is other steps'
-- business, the job only reads the event's end and the order's columns. Slugs start with
-- 'pgtap-dr-' and ids end in ...dr-shaped hex (the 00d7 block).
--
-- THE DATABASE MAY HOLD OTHER ROWS (the local one does). The job is not scoped to an
-- organization, so it acts on them too inside this transaction (rolled back). Every assertion
-- therefore looks at THIS FILE'S rows by id; the only whole-database figures asserted are the
-- zeros of a second call, which hold whatever else is there.
--
-- The spec is the headers of supabase/migrations/20261219120000_data_retention.sql and
-- 20261220120000_data_retention_proofs.sql (src/lib/data-retention-sql.test.ts pins the drift
-- with the app).
--
-- Not covered here (and why): removing the proof FILES (that is the Storage API's, done by the
-- server: src/lib/data-retention.test.ts covers the order of the steps), and the cron's timing
-- (the schedule's existence is checked).
begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

-- ---------------------------------------------------------------------------
-- Fixtures
--
-- Org d0. Four events, told apart by when they ENDED:
--   e1 ended 100 days ago (ended)       -> proofs and IPs due; buyers kept
--   e2 ended  80 days ago (ended)       -> nothing due
--   e3 ended  25 months ago (CANCELLED) -> everything due: status does not matter
--   e4 ends in 3 days (published)       -> nothing due
-- One order on each (o1..o4), each with a line, a proof (p1..p4) and an IP. o3 also has an id
-- number, a reject reason, holder names and a voided ticket with a void reason; o1 has a ticket
-- too, to prove a ticket of a young order is left alone.
-- Each proof was uploaded the day before its event ended, except p5: a SECOND proof on o1,
-- uploaded 10 days ago, long after its event ended (a reopened order). It is not due.
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000d7000', 'DR Org', 'pgtap-dr-org');

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status) values
  ('00000000-0000-0000-0000-0000000d7001', '00000000-0000-0000-0000-0000000d7000', 'DR 100 days', 'pgtap-dr-e1', now() - interval '101 days', now() - interval '100 days', 'ended'),
  ('00000000-0000-0000-0000-0000000d7002', '00000000-0000-0000-0000-0000000d7000', 'DR 80 days', 'pgtap-dr-e2', now() - interval '81 days', now() - interval '80 days', 'ended'),
  ('00000000-0000-0000-0000-0000000d7003', '00000000-0000-0000-0000-0000000d7000', 'DR 25 months', 'pgtap-dr-e3', now() - interval '25 months 1 day', now() - interval '25 months', 'cancelled'),
  ('00000000-0000-0000-0000-0000000d7004', '00000000-0000-0000-0000-0000000d7000', 'DR future', 'pgtap-dr-e4', now() + interval '2 days', now() + interval '3 days', 'published');

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-0000000d7101', '00000000-0000-0000-0000-0000000d7001', 'DR General', 1000, 10),
  ('00000000-0000-0000-0000-0000000d7102', '00000000-0000-0000-0000-0000000d7002', 'DR General', 1000, 10),
  ('00000000-0000-0000-0000-0000000d7103', '00000000-0000-0000-0000-0000000d7003', 'DR General', 1000, 10),
  ('00000000-0000-0000-0000-0000000d7104', '00000000-0000-0000-0000-0000000d7004', 'DR General', 1000, 10);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, buyer_id_number,
                           status, total_minor, currency, buyer_ip, reject_reason) values
  ('00000000-0000-0000-0000-0000000d7301', '00000000-0000-0000-0000-0000000d7001', 'DRREF001', 'Ana Uno', 'ana@dr.dev', '0981 700 301', null, 'approved', 1000, 'PYG', '203.0.113.1', null),
  ('00000000-0000-0000-0000-0000000d7302', '00000000-0000-0000-0000-0000000d7002', 'DRREF002', 'Beto Dos', 'beto@dr.dev', '0981 700 302', null, 'approved', 1000, 'PYG', '203.0.113.2', null),
  ('00000000-0000-0000-0000-0000000d7303', '00000000-0000-0000-0000-0000000d7003', 'DRREF003', 'Caro Tres', 'caro@dr.dev', '0981 700 303', '4.567.890', 'approved', 2000, 'PYG', '203.0.113.3', 'El monto de Caro no coincide'),
  ('00000000-0000-0000-0000-0000000d7304', '00000000-0000-0000-0000-0000000d7004', 'DRREF004', 'Dani Cuatro', 'dani@dr.dev', '0981 700 304', null, 'proof_submitted', 1000, 'PYG', '203.0.113.4', null);

insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor, holder_names) values
  ('00000000-0000-0000-0000-0000000d7401', '00000000-0000-0000-0000-0000000d7301', '00000000-0000-0000-0000-0000000d7001', '00000000-0000-0000-0000-0000000d7101', 1, 1000, '{"Ana Uno"}'),
  ('00000000-0000-0000-0000-0000000d7402', '00000000-0000-0000-0000-0000000d7302', '00000000-0000-0000-0000-0000000d7002', '00000000-0000-0000-0000-0000000d7102', 1, 1000, '{}'),
  ('00000000-0000-0000-0000-0000000d7403', '00000000-0000-0000-0000-0000000d7303', '00000000-0000-0000-0000-0000000d7003', '00000000-0000-0000-0000-0000000d7103', 2, 1000, '{"Caro Tres","Amiga de Caro"}'),
  ('00000000-0000-0000-0000-0000000d7404', '00000000-0000-0000-0000-0000000d7304', '00000000-0000-0000-0000-0000000d7004', '00000000-0000-0000-0000-0000000d7104', 1, 1000, '{}');

insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid, status, voided_at, void_reason) values
  ('00000000-0000-0000-0000-0000000d7501', '00000000-0000-0000-0000-0000000d7301', '00000000-0000-0000-0000-0000000d7401', '00000000-0000-0000-0000-0000000d7001', '00000000-0000-0000-0000-0000000d7101', 'Ana Uno', 1, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-0000000d7503', '00000000-0000-0000-0000-0000000d7303', '00000000-0000-0000-0000-0000000d7403', '00000000-0000-0000-0000-0000000d7003', '00000000-0000-0000-0000-0000000d7103', 'Caro Tres', 1, 1, 'issued', null, null),
  ('00000000-0000-0000-0000-0000000d7504', '00000000-0000-0000-0000-0000000d7303', '00000000-0000-0000-0000-0000000d7403', '00000000-0000-0000-0000-0000000d7003', '00000000-0000-0000-0000-0000000d7103', 'Amiga de Caro', 1, 1, 'voided', now() - interval '26 months', 'Caro pidió anularla');

insert into public.payment_proofs (id, order_id, event_id, storage_path, file_hash, mime_type, size_bytes, uploaded_at) values
  ('00000000-0000-0000-0000-0000000d7601', '00000000-0000-0000-0000-0000000d7301', '00000000-0000-0000-0000-0000000d7001', 'pgtap-dr-p1', repeat('d1', 32), 'image/png', 1111, now() - interval '101 days'),
  ('00000000-0000-0000-0000-0000000d7602', '00000000-0000-0000-0000-0000000d7302', '00000000-0000-0000-0000-0000000d7002', 'pgtap-dr-p2', repeat('d2', 32), 'image/png', 2222, now() - interval '81 days'),
  ('00000000-0000-0000-0000-0000000d7603', '00000000-0000-0000-0000-0000000d7303', '00000000-0000-0000-0000-0000000d7003', 'pgtap-dr-p3', repeat('d3', 32), 'image/png', 3333, now() - interval '25 months 1 day'),
  ('00000000-0000-0000-0000-0000000d7604', '00000000-0000-0000-0000-0000000d7304', '00000000-0000-0000-0000-0000000d7004', 'pgtap-dr-p4', repeat('d4', 32), 'image/png', 4444, now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000d7605', '00000000-0000-0000-0000-0000000d7301', '00000000-0000-0000-0000-0000000d7001', 'pgtap-dr-p5', repeat('d5', 32), 'image/png', 5555, now() - interval '10 days');

insert into public.order_link_attempts (buyer_ip, created_at) values
  ('pgtap-dr-old', now() - interval '100 days'),
  ('pgtap-dr-new', now() - interval '1 day');

-- The audit and e-mail counts before, so the job's silence is asserted, not assumed.
select set_config('dr.audit_before', (select count(*)::text from public.audit_log), true);
select set_config('dr.email_before', (select count(*)::text from public.email_log), true);

-- ---------------------------------------------------------------------------
-- The periods
-- ---------------------------------------------------------------------------
select is(private.retention_window('proofs'), interval '90 days', 'proofs: 90 days (NFR-07)');
select is(private.retention_window('buyer_ip'), interval '90 days', 'the order''s IP: 90 days');
select is(private.retention_window('order_data'), interval '24 months', 'the buyer of an order: 24 months');
select is(private.retention_window('link_attempts'), interval '90 days', 'link attempts: 90 days');

-- ---------------------------------------------------------------------------
-- Grants: only service_role (the secret-key client or pg_cron) may call the four doors
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select * from public.retention_due_proofs(10)$$, 42501, null,
  'anon cannot list the proofs that are due');
select throws_ok($$select public.retention_delete_proofs('{}'::uuid[])$$, 42501, null,
  'anon cannot delete proof rows');
select throws_ok($$select public.apply_data_retention()$$, 42501, null,
  'anon cannot run the retention job');
select throws_ok($$select public.preview_data_retention()$$, 42501, null,
  'anon cannot preview it either');
reset role;

set local role authenticated;
select throws_ok($$select * from public.retention_due_proofs(10)$$, 42501, null,
  'a signed-in organizer cannot list the proofs that are due');
select throws_ok($$select public.retention_delete_proofs('{}'::uuid[])$$, 42501, null,
  'a signed-in organizer cannot delete proof rows');
select throws_ok($$select public.apply_data_retention()$$, 42501, null,
  'a signed-in organizer cannot run the retention job');
select throws_ok($$select public.preview_data_retention()$$, 42501, null,
  'a signed-in organizer cannot preview it either');
reset role;

-- ---------------------------------------------------------------------------
-- Proofs: what is due
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(proof_path order by proof_path) from public.retention_due_proofs(1000)
    where proof_path like 'pgtap-dr-%'),
  array['pgtap-dr-p1', 'pgtap-dr-p3'],
  'due: the proofs of the events that ended 100 days and 25 months ago, whatever their status');
select is(
  (select count(*) from public.retention_due_proofs(1000)
    where proof_id in ('00000000-0000-0000-0000-0000000d7602', '00000000-0000-0000-0000-0000000d7604')),
  0::bigint,
  'not due: the proof of an event that ended 80 days ago, and of one that has not happened');
select is(
  (select count(*) from public.retention_due_proofs(1000)
    where proof_id = '00000000-0000-0000-0000-0000000d7605'),
  0::bigint,
  'not due: a proof uploaded 10 days ago, although its event ended 100 days ago');
select is(
  (select row(proof_event, proof_order)::text from public.retention_due_proofs(1000)
    where proof_id = '00000000-0000-0000-0000-0000000d7601'),
  row('00000000-0000-0000-0000-0000000d7001'::uuid, '00000000-0000-0000-0000-0000000d7301'::uuid)::text,
  'the list says which event and order each proof belongs to');
select is(
  (select proof_id from public.retention_due_proofs(1, 1)),
  (select proof_id from public.retention_due_proofs(2, 0) offset 1),
  'an offset of 1 steps past the first proof of the list');
select is((select count(*) from public.retention_due_proofs(0)), 1::bigint,
  'a limit of 0 is read as 1');
select is((select count(*) from public.retention_due_proofs(null)) >= 2, true,
  'a null limit is read as the default');

-- ---------------------------------------------------------------------------
-- The preview, before anything is deleted: it counts, and changes nothing
-- ---------------------------------------------------------------------------
select ok(
  (public.preview_data_retention() ->> 'proofs_due')::bigint >= 2
    and (public.preview_data_retention() ->> 'ips_to_clear')::bigint >= 2
    and (public.preview_data_retention() ->> 'link_attempts_to_delete')::bigint >= 1
    and (public.preview_data_retention() ->> 'orders_to_anonymize')::bigint >= 1,
  'the preview counts what a run would touch (at least the rows of this file)');

-- ---------------------------------------------------------------------------
-- Proofs: deleting the rows
-- ---------------------------------------------------------------------------
select is(
  public.retention_delete_proofs(array[
    '00000000-0000-0000-0000-0000000d7601',
    '00000000-0000-0000-0000-0000000d7602',
    '00000000-0000-0000-0000-0000000d7604',
    '00000000-0000-0000-0000-0000000d7605']::uuid[]),
  1,
  'asked for one due proof and three that are not: one row goes');
select is(
  (select array_agg(storage_path order by storage_path) from public.payment_proofs
    where storage_path like 'pgtap-dr-%'),
  array['pgtap-dr-p2', 'pgtap-dr-p3', 'pgtap-dr-p4', 'pgtap-dr-p5'],
  'the due one is gone; the three that were not due (the late upload among them) and the one not asked for stay');
select is(public.retention_delete_proofs(null), 0, 'a null list deletes nothing');
select is(
  (select status::text from public.orders where id = '00000000-0000-0000-0000-0000000d7301'),
  'approved',
  'the order whose proof went keeps its status');

-- ---------------------------------------------------------------------------
-- The SQL-only part
-- ---------------------------------------------------------------------------
select set_config('dr.first', public.apply_data_retention()::text, true);

select is(
  (select array_agg(host(buyer_ip) order by reference) from public.orders
    where reference like 'DRREF%' and buyer_ip is not null),
  array['203.0.113.2', '203.0.113.4'],
  'IPs: cleared 100 days and 25 months after the event, kept at 80 days and before it');

select is(
  (select row(buyer_name, buyer_email, buyer_phone, anonymized_at is null)::text
     from public.orders where id = '00000000-0000-0000-0000-0000000d7301'),
  row('Ana Uno', 'ana@dr.dev', '0981 700 301', true)::text,
  '100 days after the event the buyer is still on the order');
select is(
  (select holder_name from public.tickets where id = '00000000-0000-0000-0000-0000000d7501'),
  'Ana Uno',
  '...and on the ticket');

select is(
  (select row(buyer_name, buyer_email, buyer_phone, buyer_id_number, buyer_ip, reject_reason,
              anonymized_at is not null)::text
     from public.orders where id = '00000000-0000-0000-0000-0000000d7303'),
  row('—', 'deleted@smartentry.invalid', '—', null::text, null::inet, null::text, true)::text,
  '25 months after the event the buyer is gone from the order, and the order is marked');
select is(
  (select row(reference, status, total_minor, currency)::text
     from public.orders where id = '00000000-0000-0000-0000-0000000d7303'),
  row('DRREF003', 'approved'::public.order_status, 2000::bigint, 'PYG'::char(3))::text,
  '...while what the organizer sold stays: reference, status, total, currency');
select is(
  (select row(quantity, cardinality(holder_names))::text
     from public.order_items where id = '00000000-0000-0000-0000-0000000d7403'),
  row(2, 0)::text,
  'its line keeps the quantity and loses the names');
select is(
  (select array_agg(row(holder_name, status, void_reason is null, (voided_at is not null))::text order by id)
     from public.tickets where order_id = '00000000-0000-0000-0000-0000000d7303'),
  array[row('—', 'issued'::public.ticket_status, true, false)::text,
        row('—', 'voided'::public.ticket_status, true, true)::text],
  'its tickets keep their status and lose the holder and the void reason');

select is(
  (select array_agg(buyer_ip order by buyer_ip) from public.order_link_attempts
    where buyer_ip like 'pgtap-dr-%'),
  array['pgtap-dr-new'],
  'link attempts: the one from 100 days ago is gone, yesterday''s stays');

select ok(
  (current_setting('dr.first')::jsonb ->> 'ips_cleared')::bigint >= 2
    and (current_setting('dr.first')::jsonb ->> 'link_attempts_deleted')::bigint >= 1
    and (current_setting('dr.first')::jsonb ->> 'orders_anonymized')::bigint >= 1,
  'the answer counts what it did (at least this file''s rows)');

-- Idempotence: everything due was handled by the first call, in this file's rows and in any
-- other row of the database, so a second call has nothing left.
select is(
  public.apply_data_retention(),
  jsonb_build_object('ips_cleared', 0, 'link_attempts_deleted', 0, 'orders_anonymized', 0),
  'a second call does nothing');

select is(
  public.preview_data_retention() - 'proofs_due',
  jsonb_build_object('ips_to_clear', 0, 'link_attempts_to_delete', 0, 'orders_to_anonymize', 0),
  'after a run the preview has nothing left for the SQL part');

select is(
  (select count(*)::text from public.audit_log), current_setting('dr.audit_before'),
  'the job writes no audit entry');
select is(
  (select count(*)::text from public.email_log), current_setting('dr.email_before'),
  'the job writes no e-mail row');

-- ---------------------------------------------------------------------------
-- The schedule
-- ---------------------------------------------------------------------------
select ok(
  (select count(*) from cron.job where jobname = 'smartentry-data-retention') = 1
    and (select schedule from cron.job where jobname = 'smartentry-data-retention') = '17 6 * * *',
  'the pg_cron schedule exists, once a day, under its fixed name');
select ok(
  (select command from cron.job where jobname = 'smartentry-data-retention') like '%public.apply_data_retention()%',
  '...and it calls the job');

select finish();
rollback;
