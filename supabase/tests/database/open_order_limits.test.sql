-- Tests for the open-order limits (step 2.9 Part 3): the three counts public.create_order
-- makes before it takes a single lock — per email (3), per phone DIGITS (3) and per address
-- (10), each refusal its own word so the buyer's map can say WHICH wait is theirs — what
-- counts (pending_payment and proof_submitted only; the closed statuses never do), what the
-- limits do NOT do (cross events, cross buyers, the comp/cash door, the event's own rules),
-- and what is stored (buyer_ip, when a parseable one is given — never returned).
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The orders are placed through the REAL door (service_role, the secret-key client of 2.1)
-- because the limits are the door's own rules; C's closed-status fixtures are inserted
-- DIRECTLY, as the postgres role (what leads a buyer's order into a status is other steps'
-- business). The owner identity is real (auth.users + membership) because the comp/cash
-- exemption is proved through that door, with its own claims. Every slug, reference and
-- address starts with 'pgtap-ool-' / 'OOL' / '@ool.dev', the suite's own.
--
-- The messages and SQLSTATEs asserted here are the ones in the header of
-- supabase/migrations/20261129120000_open_order_limits.sql (the spec of this part; Part 5's
-- friendly map and Turnstile are the app's business, and constants.ts's agreement with the
-- migration is open-order-limits-sql.test.ts's).
--
-- Not covered here (and why): the advisory nature of the counts (two simultaneous orders may
-- both pass — nothing takes a lock for them; the concurrency suite owns the parallel
-- machinery and every session there is a distinct buyer on purpose), the address IN THE
-- RETURN (it is stored, never returned — the checkout has no use for it), and the buyer page
-- words (Part 5).
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

-- ---------------------------------------------------------------------------
-- Fixtures (inserted as the postgres role, which bypasses RLS)
--
-- Org: f000 (active). User: fa01 owner. Events: f201 main (org, published, hold 30) · f202
--   other (org, published — the cross-event case) · f203 draft (org).
-- Ticket types: f1a1 on f201 (General, 1000, quantity 100) · f1b1 on f202 (Ajena, 1000, 10).
-- Buyer C's six DIRECTLY-inserted orders on f201 ('Cerra Cero', cerr@ool.dev, 0986 400 001):
--   f5c1 approved · f5c2 rejected · f5c3 expired · f5c4 voided · f5c5 proof_submitted ·
--   f5c6 pending_payment — one of every status, exactly two of them open.
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000fa01', 'authenticated', 'authenticated', 'owner-ool@test.dev');

insert into public.organizations (id, name, slug) values
  ('00000000-0000-0000-0000-00000000f000', 'OOL Org', 'pgtap-ool-org');

insert into public.memberships (org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000f000', '00000000-0000-0000-0000-00000000fa01', 'owner', true);

insert into public.events (id, org_id, title, slug, starts_at, ends_at, status, currency, hold_minutes) values
  ('00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f000', 'OOL main', 'pgtap-ool-main', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-00000000f000', 'OOL other', 'pgtap-ool-other', now() + interval '2 days', now() + interval '3 days', 'published', 'USD', 30),
  ('00000000-0000-0000-0000-00000000f203', '00000000-0000-0000-0000-00000000f000', 'OOL draft', 'pgtap-ool-draft', now() + interval '2 days', now() + interval '3 days', 'draft', 'USD', 30);

insert into public.ticket_types (id, event_id, name, price_minor, quantity) values
  ('00000000-0000-0000-0000-00000000f1a1', '00000000-0000-0000-0000-00000000f201', 'General', 1000, 100),
  ('00000000-0000-0000-0000-00000000f1b1', '00000000-0000-0000-0000-00000000f202', 'Ajena', 1000, 10);

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency, expires_at, reject_reason, reviewed_by, reviewed_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-00000000f5c1', '00000000-0000-0000-0000-00000000f201', 'OOLREF101', 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', 'approved', 1000, 'USD', null, null, '00000000-0000-0000-0000-00000000fa01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000f5c2', '00000000-0000-0000-0000-00000000f201', 'OOLREF102', 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', 'rejected', 1000, 'USD', now() + interval '30 minutes', 'Motivo cerrado.', '00000000-0000-0000-0000-00000000fa01', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000f5c3', '00000000-0000-0000-0000-00000000f201', 'OOLREF103', 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', 'expired', 1000, 'USD', now() - interval '5 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000f5c4', '00000000-0000-0000-0000-00000000f201', 'OOLREF104', 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', 'voided', 1000, 'USD', null, null, '00000000-0000-0000-0000-00000000fa01', now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-00000000f5c5', '00000000-0000-0000-0000-00000000f201', 'OOLREF105', 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', 'proof_submitted', 1000, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000f5c6', '00000000-0000-0000-0000-00000000f201', 'OOLREF106', 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', 'pending_payment', 1000, 'USD', now() + interval '30 minutes', null, null, null, now() - interval '1 hour', now() - interval '1 hour');

insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor) values
  ('00000000-0000-0000-0000-00000000f5c1', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000f5c2', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000f5c3', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000f5c4', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000f5c5', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f1a1', 1, 1000),
  ('00000000-0000-0000-0000-00000000f5c6', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f1a1', 1, 1000);

-- The baselines: the fixtures were inserted directly, so nothing has written anything yet.
select set_config('ool.audit_before', (select count(*)::text from public.audit_log), false);
select set_config('ool.email_before', (select count(*)::text from public.email_log), false);

-- ---------------------------------------------------------------------------
-- The grant stands on the new signature: the secret-key client stays the single buyer door
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f201'::uuid, 'X Y', 'xy@ool.dev', '0981 000 001', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb)$$, '42501',
  'permission denied for function create_order',
  'anon cannot call create_order on the seven-parameter signature either');

-- ---------------------------------------------------------------------------
-- The email limit: 3 open orders per email, per event
-- ---------------------------------------------------------------------------
set local role service_role;
do $wave$
declare
  v_i int;
begin
  for v_i in 1..3 loop
    perform public.create_order(
      '00000000-0000-0000-0000-00000000f201'::uuid,
      'Ana Lim',
      'ana@ool.dev',
      format('0983 100 %s', lpad(v_i::text, 3, '0')),
      null,
      jsonb_build_array(jsonb_build_object('ticket_type_id', '00000000-0000-0000-0000-00000000f1a1'::uuid, 'quantity', 1))
    );
  end loop;
end
$wave$;
select is((select count(*) from public.orders
            where event_id = '00000000-0000-0000-0000-00000000f201'
              and buyer_email = 'ana@ool.dev'
              and status in ('pending_payment', 'proof_submitted')), 3::bigint,
  'three open orders of one email in one event: the limit is not yet reached');
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f201'::uuid, 'Ana Lim', 'ana@ool.dev', '0983 100 001', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb)$$, '22023',
  'open_orders_email_limit',
  'the fourth open order of one email in one event is refused, with the email''s own word');
select is((select count(*) from public.orders where buyer_email = 'ana@ool.dev'), 3::bigint,
  'and the refusal left no order behind');

-- ---------------------------------------------------------------------------
-- The phone limit: 3 open orders per phone DIGITS, per event — decoration never decides
-- ---------------------------------------------------------------------------
do $wave$
declare
  v_phones text[] := array['0984 200 001', '0984-200-001', '(0984) 200 001'];
  v_i int;
begin
  for v_i in 1..3 loop
    perform public.create_order(
      '00000000-0000-0000-0000-00000000f201'::uuid,
      'Pablo Uno',
      format('p%s@ool.dev', lpad(v_i::text, 2, '0')),
      v_phones[v_i],
      null,
      jsonb_build_array(jsonb_build_object('ticket_type_id', '00000000-0000-0000-0000-00000000f1a1'::uuid, 'quantity', 1))
    );
  end loop;
end
$wave$;
select is((select count(*) from public.orders
            where event_id = '00000000-0000-0000-0000-00000000f201'
              and status in ('pending_payment', 'proof_submitted')
              and regexp_replace(translate(buyer_phone, ' ()-', ''), '^\+', '') = '0984200001'), 3::bigint,
  'three open orders share ONE phone by digits, from three different buyers');
select is((select count(distinct buyer_phone) from public.orders
            where buyer_email in ('p01@ool.dev', 'p02@ool.dev', 'p03@ool.dev')), 3::bigint,
  'and the three stored strings are all different: the count matched across decoration, not by text');
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f201'::uuid, 'Pablo Cuatro', 'p04@ool.dev', '0984200001', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb)$$, '22023',
  'open_orders_phone_limit',
  'a fourth buyer with the same digits is refused, with the phone''s own word');
select is((select count(*) from public.orders
            where event_id = '00000000-0000-0000-0000-00000000f201'
              and status in ('pending_payment', 'proof_submitted')
              and regexp_replace(translate(buyer_phone, ' ()-', ''), '^\+', '') = '0984200001'), 3::bigint,
  'and the refusal left no order behind either');

-- ---------------------------------------------------------------------------
-- The IP limit: 10 open orders per address, per event — generous for CGNAT on purpose
-- ---------------------------------------------------------------------------
do $wave$
declare
  v_i int;
begin
  for v_i in 1..10 loop
    perform public.create_order(
      '00000000-0000-0000-0000-00000000f201'::uuid,
      'Ip Diez',
      format('i%s@ool.dev', lpad(v_i::text, 2, '0')),
      format('0985 300 %s', lpad(v_i::text, 3, '0')),
      null,
      jsonb_build_array(jsonb_build_object('ticket_type_id', '00000000-0000-0000-0000-00000000f1a1'::uuid, 'quantity', 1)),
      '203.0.113.7'
    );
  end loop;
end
$wave$;
select is((select count(*) from public.orders where buyer_ip = '203.0.113.7'::inet), 10::bigint,
  'ten open orders from one address: the generous IP limit is not yet reached');
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f201'::uuid, 'Ip Once', 'i11@ool.dev', '0985 300 011', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb, '203.0.113.7')$$, '22023',
  'open_orders_ip_limit',
  'the eleventh open order from one address is refused, with the address''s own word');
select is((select count(*) from public.orders where buyer_ip = '203.0.113.7'::inet), 10::bigint,
  'and the refusal left no order behind either');
select set_config('ool.r12', public.create_order(
  '00000000-0000-0000-0000-00000000f201'::uuid, 'Ip Doce', 'i12@ool.dev', '0985 300 012', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb, '198.51.100.9'
)::text, true);
select is((select current_setting('ool.r12')::jsonb ->> 'status'), 'pending_payment',
  'another address is another count: the eleventh buyer from the second address places fine');
select set_config('ool.r13', public.create_order(
  '00000000-0000-0000-0000-00000000f201'::uuid, 'Ip Trece', 'i13@ool.dev', '0985 300 013', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb
)::text, true);
select is((select current_setting('ool.r13')::jsonb ->> 'status'), 'pending_payment',
  'no address given (the local stack''s case): no IP count is made, the order places');
select set_config('ool.r14', public.create_order(
  '00000000-0000-0000-0000-00000000f201'::uuid, 'Ip Catorce', 'i14@ool.dev', '0985 300 014', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb, 'not-an-ip'
)::text, true);
select is((select current_setting('ool.r14')::jsonb ->> 'status'), 'pending_payment',
  'an unparseable address is no address: never a crash, never a refusal word of its own');
select is((select buyer_ip is null from public.orders where buyer_email = 'i14@ool.dev'), true,
  'and nothing was stored for it');
select is((select host(buyer_ip) from public.orders where buyer_email = 'i01@ool.dev'), '203.0.113.7',
  'a given, parseable address is stored with its order (the history the per-IP count needs)');

-- ---------------------------------------------------------------------------
-- The open set: pending_payment and proof_submitted only — the closed statuses never count
-- ---------------------------------------------------------------------------
select set_config('ool.rc1', public.create_order(
  '00000000-0000-0000-0000-00000000f201'::uuid, 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb
)::text, true);
select is((select current_setting('ool.rc1')::jsonb ->> 'status'), 'pending_payment',
  'six orders of every status, exactly two open: the third open order places — the approved, rejected, expired and voided ones never counted');
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f201'::uuid, 'Cerra Cero', 'cerr@ool.dev', '0986 400 001', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb)$$, '22023',
  'open_orders_email_limit',
  'and the fourth is refused with the email''s word (the closed ones STILL do not count)');

-- ---------------------------------------------------------------------------
-- The limits are per event
-- ---------------------------------------------------------------------------
select set_config('ool.rx', public.create_order(
  '00000000-0000-0000-0000-00000000f202'::uuid, 'Ana Lim', 'ana@ool.dev', '0983 100 001', null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1b1","quantity":1}]'::jsonb
)::text, true);
select is((select current_setting('ool.rx')::jsonb ->> 'status'), 'pending_payment',
  'ana''s three open orders on the main event do not follow her to another one');

-- ---------------------------------------------------------------------------
-- The rules' order: the event and the buyer fields outrank the limits, the limits outrank
-- the type rules (an open buyer answers before any lock is taken)
-- ---------------------------------------------------------------------------
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f203'::uuid, 'Ana Lim', 'ana@ool.dev', '0983 100 001', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb)$$, '55000',
  'event_not_on_sale',
  'a draft event answers event_not_on_sale, not a limit word: the event''s read outranks the limits');
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f201'::uuid, 'Ana Lim', 'no-at-sign', '0983 100 001', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb)$$, '22023',
  'buyer_email_invalid',
  'the buyer fields outrank the limits too');
select throws_ok($$select public.create_order('00000000-0000-0000-0000-00000000f201'::uuid, 'Ana Lim', 'ana@ool.dev', '0983 100 001', null, '[{"ticket_type_id":"00000000-0000-0000-0000-00000000fbad","quantity":1}]'::jsonb)$$, '22023',
  'open_orders_email_limit',
  'and the limits outrank the type rules: an open buyer answers before any lock, and the unknown type is never reached');

-- ---------------------------------------------------------------------------
-- The comp/cash door takes NO limits (Part 1's pinned constraint) — proved with the buyer
-- who is AT the email limit
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000fa01","role":"authenticated"}', true);
select is((select public.create_comp_cash_order(
  '00000000-0000-0000-0000-00000000f201'::uuid,
  'comp',
  'Ana Lim',
  'ana@ool.dev',
  '0983 100 001',
  null,
  '[{"ticket_type_id":"00000000-0000-0000-0000-00000000f1a1","quantity":1}]'::jsonb,
  7::smallint
) ->> 'status'), 'approved',
  'a comp for the very buyer the email limit just refused: the organizer''s door takes no limits');
select is((select jsonb_build_object('src', source::text, 'ip', buyer_ip is null, 'st', status::text)
            from public.orders
            where buyer_email = 'ana@ool.dev' and source = 'comp'),
  '{"ip": true, "src": "comp", "st": "approved"}'::jsonb,
  'the comp order is born approved — never an open order — with no address (there is no buyer IP to name)');

-- ---------------------------------------------------------------------------
-- What the whole suite wrote, and what it never wrote
-- ---------------------------------------------------------------------------
set local role service_role;
select is((select count(*)::text from public.email_log), current_setting('ool.email_before'),
  'no door here wrote an e-mail row');
select is((select count(*)::text from public.audit_log), (current_setting('ool.audit_before')::bigint + 1)::text,
  'one audit row in the whole suite: the comp''s order.approved — create_order audits nothing');

select finish();
rollback;
