-- Tests for the delivery log's write door and the organizer e-mail list (step 2.7):
-- public.log_email (its grants, every refusal rule in the migration header's order, the success
-- paths with trimming and null handling, the append-only triggers) and public.list_organizer_emails
-- (who is listed, in which order, and its grants).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The orders and members are inserted DIRECTLY, as the postgres role: log_email has no organizer
-- authority to fake (the caller is the server), and list_organizer_emails' input is an event id the
-- server itself just read. Slugs and addresses all start with 'pgtap-el-'. Buyer e-mails and order
-- statuses are set directly too: what leads an order into a status is other steps' business.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261123120000_log_email.sql (the spec of this step; src/lib/email-log.ts
-- writes the words the queue reads, email-log-sql.test.ts pins the drift).
--
-- Not covered here (and why): the transport itself and what a send does (Resend's HTTP API and the
-- dev SMTP door are the sender's business, hand-tested through Mailpit), and the webhook that will
-- one day revise a 'sent' row (DLV-04's bounce handling, a later door — the status column has room).
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org e000. Events: e001 main (published) · e002 other event of the SAME org. Order 0f01 on e001,
--   0f02 on e002 (both approved: the delivery step's own subject).
-- Members of e000's org: owner m01 (u01), manager m02 (u02), manager m03 (u03, INACTIVE),
--   payment_reviewer m04 (u04), door_staff m05 (u05). No foreign org is needed for the mismatch
--   path — a second event of the same org is the honest case (a foreign event's id is simply not
--   the order's own).
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000c001', 'authenticated', 'authenticated', 'owner@pgtap-el.dev'),
  ('00000000-0000-0000-0000-00000000c002', 'authenticated', 'authenticated', 'mana@pgtap-el.dev'),
  ('00000000-0000-0000-0000-00000000c003', 'authenticated', 'authenticated', 'gone@pgtap-el.dev'),
  ('00000000-0000-0000-0000-00000000c004', 'authenticated', 'authenticated', 'reviewer@pgtap-el.dev'),
  ('00000000-0000-0000-0000-00000000c005', 'authenticated', 'authenticated', 'door@pgtap-el.dev');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000e000', 'EL Org', 'pgtap-el-org');

insert into public.memberships (id, org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000c001', 'owner', true),
  ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000c002', 'manager', true),
  ('00000000-0000-0000-0000-00000000f103', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000c003', 'manager', false),
  ('00000000-0000-0000-0000-00000000f104', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000c004', 'payment_reviewer', true),
  ('00000000-0000-0000-0000-00000000f105', '00000000-0000-0000-0000-00000000e000', '00000000-0000-0000-0000-00000000c005', 'door_staff', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000e000', 'EL main', 'pgtap-el-main', now() + interval '2 days', now() + interval '3 days', 'published'),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-00000000e000', 'EL other', 'pgtap-el-other', now() + interval '2 days', now() + interval '3 days', 'published');

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000e001', 'ELREF001', 'Ana', 'ana@el.dev', '0981 111 001', 'approved', 10000, 'PYG'),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000e002', 'ELREF002', 'Bo', 'bo@el.dev', '0981 111 002', 'approved', 10000, 'PYG');

-- No audit entry is this step's business: the e-mail log IS the e-mail trail.
select set_config('el.audit_before', (select count(*)::text from public.audit_log), true);

-- ---------------------------------------------------------------------------
-- log_email: grants (service_role is the only door)
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'sent', null, null)$$,
  42501, null,
  'anon (a browser with the publishable key) cannot call log_email');
reset role;

set local role authenticated;
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'sent', null, null)$$,
  42501, null,
  'authenticated (a signed-in organizer) cannot call log_email either');
reset role;

-- ---------------------------------------------------------------------------
-- log_email: the words, before any read (the header's order)
-- ---------------------------------------------------------------------------
set local role service_role;
select throws_ok(
  $$select public.log_email(null, null, 'newsletter', 'sent', null, null)$$,
  '22023', 'type_invalid',
  'a type the product never sends is refused before any read');
select throws_ok(
  $$select public.log_email(null, null, null, 'sent', null, null)$$,
  '22023', 'type_invalid',
  'a null type is refused');
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'bounced', null, null)$$,
  '22023', 'status_invalid',
  'a status only the future webhook may write is refused today');
select throws_ok(
  $$select public.log_email(null, null, 'tickets', null, null, null)$$,
  '22023', 'status_invalid',
  'a null status is refused');
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'sent', repeat('x', 201), null)$$,
  '22023', 'provider_id_invalid',
  'a 201-character provider id is refused (200 is the ceiling)');
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'sent', '   ', null)$$,
  '22023', 'provider_id_invalid',
  'a blank provider id is refused, never stored as an empty string');
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'failed', null, repeat('x', 501))$$,
  '22023', 'error_invalid',
  'a 501-character error is refused (500 is the ceiling — never the buyer''s address)');
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'failed', null, repeat(' 🙂', 251))$$,
  '22023', 'error_invalid',
  '501 emoji are 501 characters: length() counts code points, the house rule');
select throws_ok(
  $$select public.log_email(null, null, 'tickets', 'failed', null, '   ')$$,
  '22023', 'error_invalid',
  'a blank error is refused, never stored as an empty string');

-- ---------------------------------------------------------------------------
-- log_email: the ids, last
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.log_email(null, '00000000-0000-0000-0000-0000000f0999'::uuid, 'tickets', 'sent', null, null)$$,
  'P0002', 'order_not_found',
  'an order id that names no row is refused (unreachable from the app, kept honest)');
select throws_ok(
  $$select public.log_email('00000000-0000-0000-0000-0000000e0999'::uuid, null, 'proof_notice', 'sent', null, null)$$,
  'P0002', 'event_not_found',
  'an event id that names no row, with no order to fall back on, is refused');
select throws_ok(
  $$select public.log_email('00000000-0000-0000-0000-00000000e002'::uuid, '00000000-0000-0000-0000-00000000f001'::uuid, 'tickets', 'sent', null, null)$$,
  '22023', 'event_mismatch',
  'an event that is not the order''s own is refused: a log row cannot point at another event''s team');

-- ---------------------------------------------------------------------------
-- log_email: the success paths, as service_role (the secret-key client, the only door)
-- ---------------------------------------------------------------------------
select lives_ok(
  $$select public.log_email(null, '00000000-0000-0000-0000-00000000f001'::uuid, 'tickets', 'sent', null, null)$$,
  'an order''s own send logs with no event passed (the event is filled from the order)');
select is(
  (select count(*) from public.email_log
    where order_id = '00000000-0000-0000-0000-00000000f001'::uuid
      and event_id = '00000000-0000-0000-0000-00000000e001'::uuid
      and type = 'tickets' and status = 'sent'
      and provider_id is null and error is null),
  1::bigint,
  'the row landed with the order''s event, the words given, and nulls kept null');

select is(
  (select (public.log_email('00000000-0000-0000-0000-00000000e001'::uuid, '00000000-0000-0000-0000-00000000f001'::uuid, 'rejection', 'failed', ' re_abc ', ' resend_refused ') ->> 'id')
     ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  true,
  'the return is one jsonb: the new row''s id');

select is(
  (select provider_id || '|' || error from public.email_log
    where order_id = '00000000-0000-0000-0000-00000000f001'::uuid and type = 'rejection'),
  're_abc|resend_refused',
  'provider id and error are stored TRIMMED, the same trim every text value in this product gets');

select lives_ok(
  $$select public.log_email(null, null, 'proof_notice', 'skipped', null, 'no_transport')$$,
  'a send that belongs to no one order still logs (allowed, unused by the app today)');
select is(
  (select count(*) from public.email_log
    where order_id is null and event_id is null and type = 'proof_notice' and status = 'skipped'),
  1::bigint,
  'the no-order row keeps both ids null');

-- 3.6's word: the alert e-mail is the fifth type this product sends (RPT-09, ORD-14's own
-- mechanism; the door was re-created by 20261204120000_scan_report.sql with the word added).
select lives_ok(
  $$select public.log_email(null, null, 'alert_notice', 'skipped', null, 'no_transport')$$,
  'alert_notice logs like any other send (the re-created door''s new word)');
select is(
  (select count(*) from public.email_log
    where order_id is null and event_id is null and type = 'alert_notice' and status = 'skipped'),
  1::bigint,
  'the alert notice row keeps both ids null — an alert belongs to no one order');

-- No audit entry, ever: the e-mail log is the e-mail trail (two trails, one shape, no duplication).
select is(
  ((select count(*) from public.audit_log) - current_setting('el.audit_before')::bigint),
  0::bigint,
  'log_email writes no audit_log entry');

-- ---------------------------------------------------------------------------
-- email_log is append-only, like the audit log (even for the server)
-- ---------------------------------------------------------------------------
select throws_ok(
  $$update public.email_log set status = 'sent' where type = 'rejection'$$,
  'P0001', 'email_log is append-only',
  'email_log refuses an UPDATE');
select throws_ok(
  $$delete from public.email_log where type = 'rejection'$$,
  'P0001', 'email_log is append-only',
  'email_log refuses a DELETE');
select throws_ok(
  $$truncate public.email_log$$,
  'P0001', 'email_log is append-only',
  'email_log refuses a TRUNCATE');

-- ---------------------------------------------------------------------------
-- list_organizer_emails: the proof-notice recipients (ORD-14)
-- ---------------------------------------------------------------------------
select is(
  (select string_agg(email, ',') from public.list_organizer_emails('00000000-0000-0000-0000-00000000e001'::uuid)),
  'owner@pgtap-el.dev,mana@pgtap-el.dev',
  'owners first, then managers, alphabetical — and neither the reviewer, the door staff, the
   inactive manager nor the foreign event''s team is ever listed');
select is(
  (select count(*) from public.list_organizer_emails('00000000-0000-0000-0000-00000000e002'::uuid)),
  2::bigint,
  'any event of the org lists the same people');
select is(
  (select count(*) from public.list_organizer_emails('00000000-0000-0000-0000-0000000e0999'::uuid)),
  0::bigint,
  'an unknown event answers an empty list, not an error (the honest degrade)');

-- ---------------------------------------------------------------------------
-- list_organizer_emails: grants (the address list is PII, no page reads it)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select throws_ok(
  $$select public.list_organizer_emails('00000000-0000-0000-0000-00000000e001'::uuid)$$,
  42501, null,
  'authenticated (a signed-in organizer) cannot read the address list through this door');
reset role;

select finish();
rollback;
