begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into public.organizations (id, slug, name)
values ('22224800-0000-4000-8000-000000000001', 'pgtap-link-claims', 'Recovery test');
insert into public.events (id, org_id, slug, title, starts_at, ends_at)
values ('44444800-0000-4000-8000-000000000001', '22224800-0000-4000-8000-000000000001',
        'pgtap-link-claims-event', 'Recovery event', now(), now() + interval '1 hour');
insert into public.orders
  (id, event_id, reference, buyer_name, buyer_email, buyer_phone, total_minor, currency, created_at)
select ('66664800-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       '44444800-0000-4000-8000-000000000001',
       'REC' || lpad(n::text, 5, '0'), 'Test Buyer',
       case when n = 13 then 'other-recovery@test.dev' else 'recovery@test.dev' end,
       '0971000000', 100, 'PYG', now() - interval '1 hour' + n * interval '1 second'
from generate_series(1, 13) as n;
insert into public.email_log (order_id, type, status, created_at) values
  ('66664800-0000-4000-8000-000000000012', 'order_links', 'sent', now() - interval '1 minute'),
  ('66664800-0000-4000-8000-000000000011', 'order_links', 'sent', now() - interval '11 minutes'),
  ('66664800-0000-4000-8000-000000000010', 'order_links', 'failed', now() - interval '1 minute');

set local role anon;
select throws_ok(
  $$select public.claim_order_link_delivery('recovery@test.dev', gen_random_uuid())$$,
  '42501', null, 'Anonymous clients cannot read recovery facts or claim orders');
set local role authenticated;
select throws_ok(
  $$select public.claim_order_link_delivery('recovery@test.dev', gen_random_uuid())$$,
  '42501', null, 'Signed-in users cannot claim recovery orders directly');
select throws_ok(
  $$select public.release_order_link_delivery(gen_random_uuid())$$,
  '42501', null, 'Signed-in users cannot release a claim');

set local role service_role;
select is(
  (select array_agg(reference) from public.claim_order_link_delivery(' RECOVERY@TEST.DEV ', 'aaaaaaaa-0000-4000-8000-000000000001')),
  array['REC00011','REC00010','REC00009','REC00008','REC00007','REC00006','REC00005','REC00004','REC00003'],
  'Recovery claims only the ten newest orders for the normalized address, minus recent successful sends');
select is(
  (select count(*) from public.claim_order_link_delivery('recovery@test.dev', 'aaaaaaaa-0000-4000-8000-000000000002')),
  0::bigint, 'A second attempt cannot claim the same orders even before a delivery log exists');
select lives_ok(
  $$select public.release_order_link_delivery('aaaaaaaa-0000-4000-8000-000000000002')$$,
  'Releasing an unknown attempt succeeds');
select is(
  (select count(*) from public.claim_order_link_delivery('recovery@test.dev', 'aaaaaaaa-0000-4000-8000-000000000002')),
  0::bigint, 'An unrelated release does not clear the lease');
select lives_ok(
  $$select public.release_order_link_delivery('aaaaaaaa-0000-4000-8000-000000000001')$$,
  'The original attempt can release its own claim after a non-delivery');
select is(
  (select count(*) from public.claim_order_link_delivery('recovery@test.dev', 'aaaaaaaa-0000-4000-8000-000000000002')),
  9::bigint, 'Orders are available to retry after their claim is released');
reset role;

select ok(
  (select min(expires_at) >= now() + interval '10 minutes' and count(*) = 9
   from private.order_link_claims where token = 'aaaaaaaa-0000-4000-8000-000000000002'),
  'A claim lasts ten minutes');
update private.order_link_claims set expires_at = now() - interval '1 minute'
where token = 'aaaaaaaa-0000-4000-8000-000000000002';

set local role service_role;
select is(
  (select count(*) from public.claim_order_link_delivery('recovery@test.dev', 'aaaaaaaa-0000-4000-8000-000000000003')),
  9::bigint, 'An expired claim can be replaced');
select public.release_order_link_delivery('aaaaaaaa-0000-4000-8000-000000000002');
select is(
  (select count(*) from public.claim_order_link_delivery('recovery@test.dev', 'aaaaaaaa-0000-4000-8000-000000000004')),
  0::bigint, 'A late release cannot clear a newer claim');
reset role;

select * from finish();
rollback;
