begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into public.organizations(id, slug, name)
values ('10001600-0000-4000-8000-000000000001', 'pgtap-retention', 'Retention test');

insert into public.events(id, org_id, slug, title, starts_at, ends_at)
select id, '10001600-0000-4000-8000-000000000001', slug, 'Retention test', ends - interval '1 day', ends
from (values
  ('20001600-0000-4000-8000-000000000001'::uuid, 'pgtap-retention-old', now() - interval '100 days'),
  ('20001600-0000-4000-8000-000000000002'::uuid, 'pgtap-retention-new', now() - interval '10 days')
) as events(id, slug, ends);

insert into public.orders(id, event_id, reference, buyer_name, buyer_email, buyer_phone, total_minor, currency)
select id, event_id, reference, 'Test buyer', 'retention@example.test', '0971000000', 1000, 'PYG'
from (values
  ('30001600-0000-4000-8000-000000000001'::uuid, '20001600-0000-4000-8000-000000000001'::uuid, 'RET-1'),
  ('30001600-0000-4000-8000-000000000002'::uuid, '20001600-0000-4000-8000-000000000002'::uuid, 'RET-2')
) as orders(id, event_id, reference);

insert into public.payment_proofs (id, order_id, event_id, storage_path, file_hash, mime_type, size_bytes, uploaded_at)
select proofs.id, o.id, o.event_id, o.event_id || '/' || o.id || '/' || proofs.id || '.pdf',
       repeat('0', 64), 'application/pdf', 1234, uploaded
from public.orders o
join (values
  ('40001600-0000-4000-8000-000000000001'::uuid, '30001600-0000-4000-8000-000000000001'::uuid, now() - interval '110 days'),
  ('40001600-0000-4000-8000-000000000002'::uuid, '30001600-0000-4000-8000-000000000001'::uuid, now() - interval '20 days'),
  ('40001600-0000-4000-8000-000000000003'::uuid, '30001600-0000-4000-8000-000000000002'::uuid, now() - interval '110 days')
) as proofs(id, order_id, uploaded) on o.id = proofs.order_id;

set local role anon;
select throws_ok($$select public.payment_proof_retention_batch(90, false)$$,
  '42501', null, 'Anonymous users cannot preview payment-proof metadata');
set local role authenticated;
select throws_ok($$select public.payment_proof_retention_batch(90, true)$$,
  '42501', null, 'Signed-in users cannot queue deletion');
select throws_ok($$select public.finish_payment_proof_retention('{}')$$,
  '42501', null, 'Signed-in users cannot finalize deletion');

set local role service_role;
select results_eq(
  $$select proof_id from public.payment_proof_retention_batch(90, false)
    where proof_id::text like '40001600-%'$$,
  $$values ('40001600-0000-4000-8000-000000000001'::uuid)$$,
  'A proof must be old enough and belong to an event outside the retention window');
select is(
  public.finish_payment_proof_retention(array['40001600-0000-4000-8000-000000000001'::uuid]), 0,
  'Preview does not make the proof eligible for finalization');
select throws_ok($$select public.payment_proof_retention_batch(-1, true)$$,
  '22023', 'invalid retention settings', 'Invalid retention days are rejected');
select results_eq(
  $$select proof_id from public.payment_proof_retention_batch(90, true)
    where proof_id::text like '40001600-%'$$,
  $$values ('40001600-0000-4000-8000-000000000001'::uuid)$$,
  'Applying the batch queues only the eligible proof');

reset role;
select ok((select retention_queued_at is not null from public.payment_proofs
           where id = '40001600-0000-4000-8000-000000000001'),
  'The queued row remains available for retries');
set local role service_role;
select results_eq(
  $$select proof_id from public.payment_proof_retention_batch(365, true)
    where proof_id::text like '40001600-%'$$,
  $$values ('40001600-0000-4000-8000-000000000001'::uuid)$$,
  'An interrupted deletion stays queued after a retention-setting change');
select is(
  public.finish_payment_proof_retention(array[
    '40001600-0000-4000-8000-000000000001'::uuid,
    '40001600-0000-4000-8000-000000000002'::uuid
  ]), 1, 'Finalization deletes only the queued proof');
select is(
  public.finish_payment_proof_retention(array['40001600-0000-4000-8000-000000000001'::uuid]), 0,
  'Finalizing an already removed proof is safe');
reset role;

select is(
  (select count(*) from public.payment_proofs where id::text like '40001600-%'), 2::bigint,
  'Recent proofs and proofs from recent events remain in the database');

select * from finish();
rollback;
