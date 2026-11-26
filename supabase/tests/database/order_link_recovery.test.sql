-- Step 6.1: the public recovery door claims a send before the mail goes out, and an
-- address is allowed five tries per ten minutes. The parallel section is the race the
-- old read-then-send path lost: eight sessions, one order, one claim.
-- Run with:  npm run db:test
--
-- Fixtures are committed because the eight sessions are other connections. Slugs start
-- with pgtap-olr- so the cleanup at both ends can find them.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink;

delete from public.order_link_attempts where buyer_ip like '203.0.113.%' or buyer_ip like 'olr-%';
-- email_log is append-only, and its order_id is ON DELETE SET NULL, so deleting these
-- fixture orders would update the log and the trigger would refuse. The test is the
-- superuser; it disables that trigger only long enough to remove its own rows.
alter table public.email_log disable trigger email_log_no_change;
alter table public.email_log disable trigger email_log_no_truncate;
delete from public.email_log where order_id in (
  select id from public.orders where event_id in (select id from public.events where slug like 'pgtap-olr-%')
);
alter table public.email_log enable trigger email_log_no_change;
alter table public.email_log enable trigger email_log_no_truncate;
delete from public.orders where event_id in (select id from public.events where slug like 'pgtap-olr-%');
delete from public.events where slug like 'pgtap-olr-%';
delete from public.organizations where slug = 'pgtap-olr';
commit;

begin;
insert into public.organizations (id, name, slug) values
  ('00000000-0000-4000-8000-000000006201', 'OLR', 'pgtap-olr');
insert into public.events (id, org_id, title, slug, starts_at, ends_at, status) values
  ('00000000-0000-4000-8000-000000006202', '00000000-0000-4000-8000-000000006201', 'OLR', 'pgtap-olr-event', now() + interval '2 days', now() + interval '3 days', 'published');

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency)
select
  id, '00000000-0000-4000-8000-000000006202', reference, 'Ana', 'ana@olr.dev', '0981000000', 'approved', 1000, 'PYG'
from (values
  ('00000000-0000-4000-8000-000000006211'::uuid, 'OLR6211'),
  ('00000000-0000-4000-8000-000000006212'::uuid, 'OLR6212'),
  ('00000000-0000-4000-8000-000000006213'::uuid, 'OLR6213'),
  ('00000000-0000-4000-8000-000000006214'::uuid, 'OLR6214'),
  ('00000000-0000-4000-8000-000000006215'::uuid, 'OLR6215'),
  ('00000000-0000-4000-8000-000000006230'::uuid, 'OLR6230'),
  ('00000000-0000-4000-8000-000000006231'::uuid, 'OLR6231'),
  ('00000000-0000-4000-8000-000000006232'::uuid, 'OLR6232'),
  ('00000000-0000-4000-8000-000000006233'::uuid, 'OLR6233'),
  ('00000000-0000-4000-8000-000000006234'::uuid, 'OLR6234'),
  ('00000000-0000-4000-8000-000000006235'::uuid, 'OLR6235'),
  ('00000000-0000-4000-8000-000000006236'::uuid, 'OLR6236'),
  ('00000000-0000-4000-8000-000000006237'::uuid, 'OLR6237'),
  ('00000000-0000-4000-8000-000000006238'::uuid, 'OLR6238'),
  ('00000000-0000-4000-8000-000000006239'::uuid, 'OLR6239'),
  ('00000000-0000-4000-8000-00000000623a'::uuid, 'OLR623A'),
  ('00000000-0000-4000-8000-000000006251'::uuid, 'OLR6251'),
  ('00000000-0000-4000-8000-000000006252'::uuid, 'OLR6252'),
  ('00000000-0000-4000-8000-000000006253'::uuid, 'OLR6253'),
  ('00000000-0000-4000-8000-000000006254'::uuid, 'OLR6254'),
  ('00000000-0000-4000-8000-000000006255'::uuid, 'OLR6255'),
  ('00000000-0000-4000-8000-000000006256'::uuid, 'OLR6256'),
  ('00000000-0000-4000-8000-000000006260'::uuid, 'OLR6260')
) as orders(id, reference);
commit;

do $$
begin
  if inet_server_addr() is null or inet_server_addr() in ('127.0.0.1', '::1') then
    raise exception 'this session did not arrive through the stack''s non-loopback address, so the parallel claims cannot connect. Run it with npm run db:test.';
  end if;
end
$$;

select plan(31);

set role anon;
select throws_ok(
  $$select public.allow_order_link_attempt(null)$$,
  '42501', null,
  'anon cannot record a recovery attempt');
select throws_ok(
  $$select public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006211']::uuid[])$$,
  '42501', null,
  'anon cannot claim a recovery send');
reset role;

set role authenticated;
select throws_ok(
  $$select public.allow_order_link_attempt('203.0.113.61')$$,
  '42501', null,
  'a signed-in user cannot record a recovery attempt');
select throws_ok(
  $$select public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006211']::uuid[])$$,
  '42501', null,
  'a signed-in user cannot claim a recovery send');
reset role;

select is(
  public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006299']::uuid[]),
  '{}'::uuid[],
  'an unknown order is not a claim');
select is(
  public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006211']::uuid[]),
  array['00000000-0000-4000-8000-000000006211']::uuid[],
  'the first claim for an order wins');
select is(
  public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006211']::uuid[]),
  '{}'::uuid[],
  'a second claim while the first is open is refused');
select is(
  (select count(*) from public.order_link_claims where order_id = '00000000-0000-4000-8000-000000006211'),
  1::bigint,
  'one open claim is one row');

select public.log_email(null, '00000000-0000-4000-8000-000000006211', 'order_links', 'failed', null, 'transport_refused');
select is(
  public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006211']::uuid[]),
  array['00000000-0000-4000-8000-000000006211']::uuid[],
  'a failed send releases the claim');
select public.log_email(null, '00000000-0000-4000-8000-000000006211', 'order_links', 'sent', null, null);
select is(
  public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006211']::uuid[]),
  '{}'::uuid[],
  'a sent row holds the window even after a newer claim would otherwise be free');

select public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006212']::uuid[]);
select public.log_email(null, '00000000-0000-4000-8000-000000006212', 'order_links', 'skipped', null, 'no_site_url');
select is(
  public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006212']::uuid[]),
  array['00000000-0000-4000-8000-000000006212']::uuid[],
  'a skipped send releases the claim');

select is(
  public.claim_order_link_sends(array[
    '00000000-0000-4000-8000-000000006214',
    '00000000-0000-4000-8000-000000006213'
  ]::uuid[]),
  array[
    '00000000-0000-4000-8000-000000006213',
    '00000000-0000-4000-8000-000000006214'
  ]::uuid[],
  'one call claims every order it was given, locking the smaller id first');

select is(
  public.claim_order_link_sends(array[
    '00000000-0000-4000-8000-000000006215',
    '00000000-0000-4000-8000-000000006215'
  ]::uuid[]),
  array['00000000-0000-4000-8000-000000006215']::uuid[],
  'a repeated id in one call is one claim');

select is(
  public.claim_order_link_sends(array[
    '00000000-0000-4000-8000-000000006230',
    '00000000-0000-4000-8000-000000006231',
    '00000000-0000-4000-8000-000000006232',
    '00000000-0000-4000-8000-000000006233',
    '00000000-0000-4000-8000-000000006234',
    '00000000-0000-4000-8000-000000006235',
    '00000000-0000-4000-8000-000000006236',
    '00000000-0000-4000-8000-000000006237',
    '00000000-0000-4000-8000-000000006238',
    '00000000-0000-4000-8000-000000006239',
    '00000000-0000-4000-8000-00000000623a'
  ]::uuid[]),
  '{}'::uuid[],
  'more than ten orders is not a request this door serves');
select is(
  (select count(*) from public.order_link_claims where order_id = '00000000-0000-4000-8000-000000006230'),
  0::bigint,
  'the refused eleven-order call wrote no claim');

select is(public.allow_order_link_attempt('203.0.113.61'), true, 'attempt 1 is allowed');
select is(public.allow_order_link_attempt('203.0.113.61'), true, 'attempt 2 is allowed');
select is(public.allow_order_link_attempt('203.0.113.61'), true, 'attempt 3 is allowed');
select is(public.allow_order_link_attempt('203.0.113.61'), true, 'attempt 4 is allowed');
select is(public.allow_order_link_attempt('203.0.113.61'), true, 'attempt 5 is allowed');
select is(public.allow_order_link_attempt('203.0.113.61'), false, 'attempt 6 inside the window is refused');
select is(
  (select count(*) from public.order_link_attempts where buyer_ip = '203.0.113.61'),
  6::bigint,
  'the refused attempt is still recorded, so the next ones stay refused');
select is(public.allow_order_link_attempt(repeat('x', 65)), false, 'an overlong address is refused');
select is(
  (select count(*) from public.order_link_attempts where buyer_ip like 'xxx%'),
  0::bigint,
  'an overlong address is not stored');
select is(public.allow_order_link_attempt(null), true, 'no address, the local stack, is not limited');
select is(
  (select count(*) from public.order_link_attempts where buyer_ip is null),
  0::bigint,
  'a missing address writes no attempt');

select is(
  cardinality(public.claim_order_link_sends(array[
    '00000000-0000-4000-8000-000000006251',
    '00000000-0000-4000-8000-000000006252',
    '00000000-0000-4000-8000-000000006253',
    '00000000-0000-4000-8000-000000006254',
    '00000000-0000-4000-8000-000000006255',
    '00000000-0000-4000-8000-000000006256'
  ]::uuid[])),
  6,
  'six orders in one call all claim: the cap is the form''s ten, not the address limit');

-- Eight sessions at once. The order row lock lets exactly one write the claim.
create temp table olr_results (session_no int, outcome text);
do $wave$
declare
  v_conn text;
  v_i int;
  v_done boolean[] := array_fill(false, array[8]);
  v_remaining int := 8;
  v_outcome text;
  v_text text;
  v_guard int := 0;
begin
  v_conn := format(
    'host=%s port=%s dbname=%s user=postgres password=postgres',
    inet_server_addr(), current_setting('port'), current_database());
  for v_i in 1..8 loop
    perform dblink_connect('olr' || v_i, v_conn);
    perform dblink_send_query('olr' || v_i, $query$
      select public.claim_order_link_sends(array['00000000-0000-4000-8000-000000006260']::uuid[])::text
    $query$);
  end loop;
  while v_remaining > 0 loop
    v_guard := v_guard + 1;
    if v_guard > 2000 then
      raise exception 'the recovery sessions did not all answer';
    end if;
    perform pg_sleep(0.01);
    for v_i in 1..8 loop
      if not v_done[v_i] and dblink_is_busy('olr' || v_i) = 0 then
        begin
          v_text := null;
          loop
            select r.x into v_outcome from dblink_get_result('olr' || v_i) as r(x text);
            exit when not found;
            v_text := v_outcome;
          end loop;
          insert into olr_results values (v_i, 'ok:' || coalesce(v_text, ''));
        exception when others then
          insert into olr_results values (v_i, sqlerrm);
        end;
        v_done[v_i] := true;
        v_remaining := v_remaining - 1;
      end if;
    end loop;
  end loop;
  for v_i in 1..8 loop
    perform dblink_disconnect('olr' || v_i);
  end loop;
end
$wave$;

select is((select count(*) from olr_results), 8::bigint, 'all 8 recovery sessions answered');
select is(
  (select count(*) from olr_results where outcome = 'ok:{00000000-0000-4000-8000-000000006260}'),
  1::bigint,
  'exactly one of the 8 parallel claims won');
select is(
  (select count(*) from olr_results where outcome = 'ok:{}'),
  7::bigint,
  'the other 7 were refused, and none raised');
select is(
  (select count(*) from public.order_link_claims where order_id = '00000000-0000-4000-8000-000000006260'),
  1::bigint,
  'the race left one claim row');

select * from finish();

begin;
delete from public.order_link_attempts where buyer_ip like '203.0.113.%' or buyer_ip like 'olr-%';
-- email_log is append-only, and its order_id is ON DELETE SET NULL, so deleting these
-- fixture orders would update the log and the trigger would refuse. The test is the
-- superuser; it disables that trigger only long enough to remove its own rows.
alter table public.email_log disable trigger email_log_no_change;
alter table public.email_log disable trigger email_log_no_truncate;
delete from public.email_log where order_id in (
  select id from public.orders where event_id in (select id from public.events where slug like 'pgtap-olr-%')
);
alter table public.email_log enable trigger email_log_no_change;
alter table public.email_log enable trigger email_log_no_truncate;
delete from public.orders where event_id in (select id from public.events where slug like 'pgtap-olr-%');
delete from public.events where slug like 'pgtap-olr-%';
delete from public.organizations where slug = 'pgtap-olr';
commit;
