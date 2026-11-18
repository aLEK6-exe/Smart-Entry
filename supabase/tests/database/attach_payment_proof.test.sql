-- Tests for attaching an uploaded payment proof (step 2.3): public.attach_payment_proof, its grants
-- (only service_role may call it: the secret-key client is the only door), every refusal rule in the
-- order the migration header fixes, the success path, the re-upload rules and ORD-15's decision
-- (a duplicate hash never refuses an upload), and storage_path_taken behind the unique index.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The orders are inserted DIRECTLY, as the postgres role: attach_payment_proof has no organizer
-- authority to fake (the buyer is anonymous and the caller is the server), so no auth.users and no
-- memberships are needed. Event short addresses are unique across ALL organizations, so every
-- address and slug here starts with 'pgtap-pp-'. The orders' statuses and holds are set directly
-- too, as postgres: what leads a buyer's order into each status is other steps' business.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261118120000_attach_payment_proof.sql (the spec of this step;
-- src/lib/payment-proof.ts writes the friendly map, payment-proof-sql.test.ts pins the drift).
--
-- Not covered here (and why): the Storage API itself (the action stores the file first and deletes
-- it again when this call fails — that ordering is the action's, tested by hand in the checkout),
-- and the review queue that reads the rows back (2.5). What a proof LOOKS like is not this
-- function's business: it never sees the file's bytes, only the action's word for them, which is
-- why the action sniffs the bytes itself before calling.
begin;
create extension if not exists pgtap with schema extensions;
select plan(45);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org: a000 (active). Events: b001 main (published) · b002 other event (published, same org).
-- Orders on b001: 0d01 pending_payment (hold +30m) · 0d02 rejected (+30m) · 0d03 proof_submitted
--   (+30m) · 0d04 approved (+30m) · 0d05 expired (+30m) · 0d06 voided (+30m) · 0d07 pending_payment
--   (-5m: hold elapsed, not yet swept) · 0d08 rejected (-5m) · 0d0a pending_payment (+30m, for the
--   taken path). On b002: 0d09 pending_payment (+30m, for the cross-event path).
-- Proof file ids used in paths: f01, f02, f04 (f04's row is inserted directly for the taken-path
-- test).
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000a000', 'PP Org', 'pgtap-pp-org');

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-00000000a000', 'PP main', 'pgtap-pp-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 45),
  ('00000000-0000-0000-0000-00000000b002', '00000000-0000-0000-0000-00000000a000', 'PP other', 'pgtap-pp-other', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 45);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, expires_at) values
  ('00000000-0000-0000-0000-000000000d01', '00000000-0000-0000-0000-00000000b001', 'PPREF001', 'Ana', 'ana@pp.dev', '0981 111 001', 'pending_payment', 10000, 'USD', now() + interval '30 minutes'),
  ('00000000-0000-0000-0000-000000000d02', '00000000-0000-0000-0000-00000000b001', 'PPREF002', 'Bo', 'bo@pp.dev', '0981 111 002', 'rejected', 10000, 'USD', now() + interval '30 minutes'),
  ('00000000-0000-0000-0000-000000000d03', '00000000-0000-0000-0000-00000000b001', 'PPREF003', 'Cai', 'cai@pp.dev', '0981 111 003', 'proof_submitted', 10000, 'USD', now() + interval '30 minutes'),
  ('00000000-0000-0000-0000-000000000d04', '00000000-0000-0000-0000-00000000b001', 'PPREF004', 'Dan', 'dan@pp.dev', '0981 111 004', 'approved', 10000, 'USD', now() + interval '30 minutes'),
  ('00000000-0000-0000-0000-000000000d05', '00000000-0000-0000-0000-00000000b001', 'PPREF005', 'Ela', 'ela@pp.dev', '0981 111 005', 'expired', 10000, 'USD', now() + interval '30 minutes'),
  ('00000000-0000-0000-0000-000000000d06', '00000000-0000-0000-0000-00000000b001', 'PPREF006', 'Fe', 'fe@pp.dev', '0981 111 006', 'voided', 10000, 'USD', now() + interval '30 minutes'),
  ('00000000-0000-0000-0000-000000000d07', '00000000-0000-0000-0000-00000000b001', 'PPREF007', 'Gil', 'gil@pp.dev', '0981 111 007', 'pending_payment', 10000, 'USD', now() - interval '5 minutes'),
  ('00000000-0000-0000-0000-000000000d08', '00000000-0000-0000-0000-00000000b001', 'PPREF008', 'Hugo', 'hugo@pp.dev', '0981 111 008', 'rejected', 10000, 'USD', now() - interval '5 minutes'),
  ('00000000-0000-0000-0000-000000000d09', '00000000-0000-0000-0000-00000000b002', 'PPREF009', 'Ivy', 'ivy@pp.dev', '0981 111 009', 'pending_payment', 10000, 'USD', now() + interval '30 minutes'),
  ('00000000-0000-0000-0000-000000000d0a', '00000000-0000-0000-0000-00000000b001', 'PPREF010', 'Juan', 'juan@pp.dev', '0981 111 010', 'pending_payment', 10000, 'USD', now() + interval '30 minutes');

-- The two side-effect tables must not learn about a buyer's proof (the organizer's trail starts at
-- 2.5, and the first e-mail of an order's life is 2.2's).
select set_config('pp.audit_before', (select count(*)::text from public.audit_log), true);
select set_config('pp.email_before', (select count(*)::text from public.email_log), true);

-- ---------------------------------------------------------------------------
-- The unique index behind storage_path_taken (one storage path, one row)
-- ---------------------------------------------------------------------------
select is(
  (select count(*) from pg_indexes
    where schemaname = 'public' and tablename = 'payment_proofs'
      and indexname = 'payment_proofs_storage_path_key' and indexdef like '%UNIQUE%'),
  1::bigint,
  'payment_proofs.storage_path is unique, so a path can be claimed once in the whole table');

-- ---------------------------------------------------------------------------
-- Grants: only service_role may call it (the secret-key client is the only door)
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, 'x', 'image/jpeg', 1, repeat('0a', 32))$$,
  42501, null,
  'anon (a browser with the publishable key) cannot call attach_payment_proof');
reset role;

set local role authenticated;
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, 'x', 'image/jpeg', 1, repeat('0a', 32))$$,
  42501, null,
  'authenticated (a signed-in organizer) cannot call attach_payment_proof either');
reset role;

-- ---------------------------------------------------------------------------
-- The parameters, before anything that touches the database
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', null, 123456, repeat('0a', 32))$$,
  '22023', 'mime_invalid',
  'a missing mime type is mime_invalid');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/gif', 123456, repeat('0a', 32))$$,
  '22023', 'mime_invalid',
  'a GIF is mime_invalid: the bucket and the list refuse it');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'IMAGE/JPEG', 123456, repeat('0a', 32))$$,
  '22023', 'mime_invalid',
  'the mime type is matched exactly, not case-insensitively');

select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', null, repeat('0a', 32))$$,
  '22023', 'size_invalid',
  'a missing size is size_invalid');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 0, repeat('0a', 32))$$,
  '22023', 'size_invalid',
  'an empty file is size_invalid');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 10485761, repeat('0a', 32))$$,
  '22023', 'size_invalid',
  'a byte over the bucket''s 10 MiB is size_invalid');

select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, null)$$,
  '22023', 'hash_invalid',
  'a missing hash is hash_invalid');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 31))$$,
  '22023', 'hash_invalid',
  'a 63-character hash is hash_invalid');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, upper(repeat('0a', 32)))$$,
  '22023', 'hash_invalid',
  'an upper-case hash is hash_invalid: the column stores lower-case hex');

-- ---------------------------------------------------------------------------
-- The path, before the order is read: shape, and the second segment names THIS order
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'storage_path_invalid',
  'two segments are not a proof path');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg/x', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'storage_path_invalid',
  'four segments are not a proof path');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.gif', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'storage_path_invalid',
  'a .gif extension is not a proof file');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'storage_path_invalid',
  'a path without an extension is not a proof file');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d02/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'storage_path_invalid',
  'a path that names ANOTHER order''s folder is refused before the order is even read');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d01'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000D01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'storage_path_invalid',
  'an upper-case UUID segment is refused: the path is stored as the database reads it');

-- ---------------------------------------------------------------------------
-- The order, locked
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-00000000ffff'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-00000000ffff/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  'P0002', 'order_not_found',
  'an unknown order is order_not_found');
select throws_ok(
  $$select public.attach_payment_proof(null, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  'P0002', 'order_not_found',
  'a missing order answers order_not_found like an unknown one, so no id can be probed');

select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d04'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d04/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '55000', 'order_closed',
  'an APPROVED order is order_closed: it is being fulfilled, not re-proved');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d05'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d05/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '55000', 'order_closed',
  'an EXPIRED order is order_closed (2.8''s job put it there)');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d06'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d06/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '55000', 'order_closed',
  'a VOIDED order is order_closed');

select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d07'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d07/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'hold_expired',
  'a pending order whose hold elapsed is hold_expired (the job has not swept it yet)');
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d08'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d08/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'hold_expired',
  'a rejected order whose hold elapsed is hold_expired too: the new payment window is what the hold was');

-- The path's first segment, after the read: the order's OWN event.
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d09'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d09/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  '22023', 'storage_path_invalid',
  'a path whose folder names ANOTHER event is refused, so the read policy never shows a proof to the wrong team');

-- A refused call leaves nothing behind.
select is(
  (select count(*) from public.payment_proofs where order_id = '00000000-0000-0000-0000-000000000d04'),
  0::bigint,
  'an order_closed call wrote no proof row');

-- ---------------------------------------------------------------------------
-- The success path, as service_role (the secret-key client, the only door)
-- ---------------------------------------------------------------------------
set local role service_role;
select set_config('pp.r1', public.attach_payment_proof(
  '00000000-0000-0000-0000-000000000d01'::uuid,
  '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg',
  'image/jpeg', 123456, repeat('0a', 32)
)::text, true);
reset role;

select is(current_setting('pp.r1')::jsonb ->> 'status', 'proof_submitted',
  'the first upload of a pending_payment order answers proof_submitted');
select is(current_setting('pp.r1')::jsonb ->> 'id',
  (select id::text from public.payment_proofs where storage_path = '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg'),
  'the returned id is the row that was written');
select is((select status::text from public.orders where id = '00000000-0000-0000-0000-000000000d01'), 'proof_submitted',
  'the order moved from pending_payment to proof_submitted');
select is(
  (select event_id::text from public.payment_proofs where storage_path = '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg'),
  '00000000-0000-0000-0000-00000000b001',
  'the row carries the ORDER''s event, never a value from the form');
select is(
  (select order_id::text from public.payment_proofs where storage_path = '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg'),
  '00000000-0000-0000-0000-000000000d01',
  'the row carries the order');
select is(
  (select mime_type from public.payment_proofs where storage_path = '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg'),
  'image/jpeg',
  'the row stores the mime type as given');
select is(
  (select size_bytes from public.payment_proofs where storage_path = '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg'),
  123456,
  'the row stores the size as given');
select is(
  (select file_hash from public.payment_proofs where storage_path = '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg'),
  repeat('0a', 32),
  'the row stores the hash as given');
select is(
  (select uploaded_at is not null from public.payment_proofs where storage_path = '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f01.jpg'),
  true,
  'uploaded_at is set');

-- A second upload to the SAME order (a correction before the review): the history is kept.
set local role service_role;
select set_config('pp.r2', public.attach_payment_proof(
  '00000000-0000-0000-0000-000000000d01'::uuid,
  '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d01/00000000-0000-0000-0000-000000000f02.png',
  'image/png', 654321, repeat('0c', 32)
)::text, true);
reset role;
select is(current_setting('pp.r2')::jsonb ->> 'status', 'proof_submitted',
  'a second upload to the same order is allowed (the buyer corrects a mistake before the review)');
select is(
  (select count(*) from public.payment_proofs where order_id = '00000000-0000-0000-0000-000000000d01'),
  2::bigint,
  'both proofs of the order are kept: the table is the history, the queue (2.5) shows the newest');

-- A REJECTED order re-uploads (the buyer paid again).
set local role service_role;
select set_config('pp.r3', public.attach_payment_proof(
  '00000000-0000-0000-0000-000000000d02'::uuid,
  '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d02/00000000-0000-0000-0000-000000000f02.png',
  'image/png', 654321, repeat('0c', 32)
)::text, true);
reset role;
select is(current_setting('pp.r3')::jsonb ->> 'status', 'proof_submitted',
  'a rejected order accepts the new payment''s proof');
select is((select status::text from public.orders where id = '00000000-0000-0000-0000-000000000d02'), 'proof_submitted',
  'and moves back to proof_submitted');

-- A proof_submitted order accepts another proof too (the same rule, from the other side).
set local role service_role;
select lives_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d03'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d03/00000000-0000-0000-0000-000000000f01.jpg', 'image/jpeg', 123456, repeat('0a', 32))$$,
  'a proof_submitted order takes a corrected proof as well');

-- ORD-15: a duplicate hash never refuses an upload. The hash above already belongs to 0d01's first
-- proof and to 0d03's; this third use of it is exactly what the queue wants to SEE, not to block.
set local role service_role;
select lives_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d03'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d03/00000000-0000-0000-0000-000000000f02.png', 'image/png', 654321, repeat('0a', 32))$$,
  'the same file hash on several orders is accepted: ORD-15''s duplicate warning is the queue''s, not the upload''s');
reset role;

-- storage_path_taken: a path claimed once in the whole table. The row is inserted directly, as
-- postgres, because from the app this cannot happen (every upload draws a fresh UUID name).
insert into public.payment_proofs (order_id, event_id, storage_path, file_hash, mime_type, size_bytes) values
  ('00000000-0000-0000-0000-000000000d0a', '00000000-0000-0000-0000-00000000b001',
   '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d0a/00000000-0000-0000-0000-000000000f04.pdf',
   repeat('0e', 32), 'application/pdf', 22222);
set local role service_role;
select throws_ok(
  $$select public.attach_payment_proof('00000000-0000-0000-0000-000000000d0a'::uuid, '00000000-0000-0000-0000-00000000b001/00000000-0000-0000-0000-000000000d0a/00000000-0000-0000-0000-000000000f04.pdf', 'application/pdf', 22222, repeat('0e', 32))$$,
  '23505', 'storage_path_taken',
  'a storage path is taken once in the whole table (the unique index is the referee)');
reset role;

-- ---------------------------------------------------------------------------
-- Side effects: a buyer's proof touches no audit and no e-mail
-- ---------------------------------------------------------------------------
select is((select count(*)::text from public.audit_log), current_setting('pp.audit_before'),
  'attach_payment_proof writes no audit entry (the organizer''s moves start at 2.5)');
select is((select count(*)::text from public.email_log), current_setting('pp.email_before'),
  'and no e-mail row (the buyer''s e-mails are 2.2''s and 2.7''s)');

select * from finish();
rollback;
