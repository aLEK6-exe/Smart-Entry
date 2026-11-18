-- Tests for get_public_event (step 1.14, Part 2): the anonymous read of the public event page.
-- Run with:  npm run db:test   (npx supabase test db)
-- Everything happens in one transaction that is rolled back at the end.
--
-- The shape asserted here is the one the header of src/lib/public-event.ts declares, and
-- src/lib/public-event-sql.test.ts reads both files to check they still agree.
--
-- Event short addresses are unique across ALL organizations: every address here starts with 'pgtap-pe-'.
-- Events are made with create_event (as the owner, so auth.uid() is set) and their statuses are set
-- directly; ticket types and the one order are inserted as the postgres role, because the browser has no
-- INSERT grant. The whole point of this part is that `anon` can read ONE function and no table, so most
-- assertions run with `set local role anon`.
--
-- Not covered here: the page (Part 3), the link-only route (Part 4), and what a buyer sees on a cancelled
-- event (a message, not a database fact).
begin;
create extension if not exists pgtap with schema extensions;
select plan(47);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
-- Org A (open) owns every event below except 'suspended'; org S is suspended and owns 'pgtap-pe-susp'.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000dd11', 'authenticated', 'authenticated', 'owner-pe@test.dev'),
  ('00000000-0000-0000-0000-00000000dd12', 'authenticated', 'authenticated', 'owner-ps@test.dev');

insert into public.organizations (id, name, slug, suspended_at) values
  ('00000000-0000-0000-0000-00000000e0a0', 'Ñandú Producciones', 'pgtap-pe-org-a', null),
  ('00000000-0000-0000-0000-00000000e0b0', 'Suspendida SA', 'pgtap-pe-org-s', null);

insert into public.memberships (org_id, user_id, role, active) values
  ('00000000-0000-0000-0000-00000000e0a0', '00000000-0000-0000-0000-00000000dd11', 'owner', true),
  ('00000000-0000-0000-0000-00000000e0b0', '00000000-0000-0000-0000-00000000dd12', 'owner', true);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd11","role":"authenticated"}', true);
select set_config('pe.draft', public.create_event('00000000-0000-0000-0000-00000000e0a0', 'PE draft', 'pgtap-pe-draft', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'PYG')::text, true);
select set_config('pe.pub', public.create_event('00000000-0000-0000-0000-00000000e0a0', 'Noche Neón', 'pgtap-pe-pub', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'PYG')::text, true);
select set_config('pe.closed', public.create_event('00000000-0000-0000-0000-00000000e0a0', 'PE closed', 'pgtap-pe-closed', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'PYG')::text, true);
select set_config('pe.ended', public.create_event('00000000-0000-0000-0000-00000000e0a0', 'PE ended', 'pgtap-pe-ended', now() - interval '2 days', now() - interval '1 day', 'America/Asuncion', 'PYG')::text, true);
select set_config('pe.cancelled', public.create_event('00000000-0000-0000-0000-00000000e0a0', 'PE cancelled', 'pgtap-pe-cancelled', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'PYG')::text, true);
select set_config('pe.other', public.create_event('00000000-0000-0000-0000-00000000e0a0', 'PE other', 'pgtap-pe-other', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'PYG')::text, true);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000dd12","role":"authenticated"}', true);
select set_config('pe.susp', public.create_event('00000000-0000-0000-0000-00000000e0b0', 'PE suspended', 'pgtap-pe-susp', now() + interval '2 days', now() + interval '2 days 6 hours', 'America/Asuncion', 'PYG')::text, true);

update public.events set status = 'published' where id in (
  current_setting('pe.pub')::uuid, current_setting('pe.other')::uuid, current_setting('pe.susp')::uuid
);
update public.events set status = 'sales_closed' where id = current_setting('pe.closed')::uuid;
update public.events set status = 'ended' where id = current_setting('pe.ended')::uuid;
update public.events set status = 'cancelled' where id = current_setting('pe.cancelled')::uuid;

-- Suspended AFTER its event exists: a suspended organization can do nothing at all, so it could not have
-- created one (has_org_role refuses), and the point here is the READ side.
update public.organizations set suspended_at = now() where id = '00000000-0000-0000-0000-00000000e0b0';

-- The event's public columns, so the assertions can name what they expect. The structure settings
-- are set OFF their table defaults on purpose, so the value checks below pin real reads: this
-- event sells separate tickets only, and asks for every holder's name.
update public.events set
  description = 'Una noche de música.',
  cover_image_path = 'cover-1.jpg',
  venue_name = 'Casa de la Música',
  address = 'Av. Mcal. López 1234',
  map_url = 'https://maps.example.com/noche-neon',
  category = 'Fiesta',
  city = 'Asunción',
  max_entries_per_order = 6,
  allow_group = false,
  recipient_names = 'required'
where id = current_setting('pe.pub')::uuid;

-- Types of the published event: two listed, three that must never be listed, one sold out.
insert into public.ticket_types
  (id, event_id, name, description, price_minor, quantity, sort_order, is_active, visibility,
   sale_starts_at, sale_ends_at, min_per_order, max_per_order, perk_label) values
  ('00000000-0000-0000-0000-000000000e01', current_setting('pe.pub')::uuid, 'General', 'Acceso general', 50000, 100, 1, true, 'public', null, null, 1, null, null),
  ('00000000-0000-0000-0000-000000000e02', current_setting('pe.pub')::uuid, 'VIP', null, 150000, 10, 2, true, 'public', null, null, 2, 4, 'Open bar'),
  ('00000000-0000-0000-0000-000000000e03', current_setting('pe.pub')::uuid, 'Oculta', null, 1000, 10, 3, false, 'public', null, null, 1, null, null),
  ('00000000-0000-0000-0000-000000000e04', current_setting('pe.pub')::uuid, 'Solo enlace', null, 2000, 10, 4, true, 'link_only', null, null, 1, null, null),
  ('00000000-0000-0000-0000-000000000e05', current_setting('pe.pub')::uuid, 'Solo RRPP', null, 3000, 10, 5, true, 'rrpp_only', null, null, 1, null, null),
  ('00000000-0000-0000-0000-000000000e06', current_setting('pe.pub')::uuid, 'Agotada', null, 4000, 2, 6, true, 'public', null, null, 3, null, null),
  ('00000000-0000-0000-0000-000000000e07', current_setting('pe.other')::uuid, 'De otro evento', null, 9000, 10, 1, true, 'link_only', null, null, 1, null, null);

-- One order holding 7 entries of General, so `committed` is not 0 by accident.
insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency) values
  ('00000000-0000-0000-0000-00000000f001', current_setting('pe.pub')::uuid, 'PE0001', 'Buyer', 'buyer@test.dev', '+595981000000', 'pending_payment', 350000, 'PYG');
insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor) values
  ('00000000-0000-0000-0000-00000000f001', current_setting('pe.pub')::uuid, '00000000-0000-0000-0000-000000000e01', 7, 50000);

-- ---------------------------------------------------------------------------
-- The door: anon may call the function and still may not read a table
-- ---------------------------------------------------------------------------
set local role anon;

select ok(
  public.get_public_event('pgtap-pe-pub') is not null,
  'anon may call get_public_event'
);
select throws_ok('select * from public.events', '42501', 'permission denied for table events', 'anon still cannot read events');
select throws_ok('select * from public.ticket_types', '42501', 'permission denied for table ticket_types', 'anon still cannot read ticket_types');
select throws_ok('select * from public.orders', '42501', 'permission denied for table orders', 'anon still cannot read orders');

-- ---------------------------------------------------------------------------
-- Which event opens
-- ---------------------------------------------------------------------------
select is(public.get_public_event('pgtap-pe-nope'), null::jsonb, 'an unknown slug is nothing');
select is(public.get_public_event('pgtap-pe-draft'), null::jsonb, 'a draft is nothing, so it cannot be guessed');
select is(public.get_public_event('PGTAP-PE-PUB'), null::jsonb, 'a slug that is not a slug is nothing');
select is(public.get_public_event(null), null::jsonb, 'a null slug is nothing');
select is(public.get_public_event('pgtap-pe-susp'), null::jsonb, 'a suspended organization is nothing');

select ok(public.get_public_event('pgtap-pe-closed') is not null, 'a closed sale still opens');
select ok(public.get_public_event('pgtap-pe-ended') is not null, 'an ended event still opens');
select ok(public.get_public_event('pgtap-pe-cancelled') is not null, 'a cancelled event still opens');

-- ---------------------------------------------------------------------------
-- The shape: exactly the keys the helper reads, and nothing else
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(k order by k) from jsonb_object_keys(public.get_public_event('pgtap-pe-pub') -> 'event') as k),
  array['address', 'allow_group', 'allow_separate', 'category', 'city', 'cover_image_path', 'currency',
        'description', 'ends_at', 'id', 'map_url', 'max_entries_per_order', 'organization',
        'recipient_names', 'slug', 'starts_at', 'status', 'timezone', 'title', 'venue_name'],
  'the event object has exactly the keys the helper reads'
);
select is(
  (select array_agg(k order by k) from jsonb_object_keys(public.get_public_event('pgtap-pe-pub') -> 'ticket_types' -> 0) as k),
  array['committed', 'description', 'id', 'max_per_order', 'min_per_order', 'name', 'perk_label',
        'price_minor', 'quantity', 'sale_ends_at', 'sale_starts_at'],
  'a ticket type object has exactly the keys the helper reads'
);
-- 2.6 Part 4: the three STRUCTURE settings leave the server now — the checkout form's own browser
-- renders the picker and the name fields, so they are public page data like the price (the
-- migration header says why). The payment settings still do not leave, and this pins it.
select ok(
  not (public.get_public_event('pgtap-pe-pub') -> 'event') ?| array['org_id', 'bank_details_override', 'hold_minutes',
    'proof_required', 'capacity', 'door_manual_admit', 'listed_publicly', 'created_by'],
  'no payment setting, no bank detail and no internal id leaves the server'
);
select ok(
  not (public.get_public_event('pgtap-pe-pub') -> 'ticket_types' -> 0) ?| array['is_active', 'visibility', 'sort_order', 'event_id'],
  'a ticket type carries its filters as filters, not as data'
);

-- The values themselves.
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,title}', 'Noche Neón', 'the title');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,slug}', 'pgtap-pe-pub', 'the slug');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,status}', 'published', 'the status');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,currency}', 'PYG', 'the currency');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,timezone}', 'America/Asuncion', 'the timezone');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,max_entries_per_order}', '6', 'the event cap, which the page needs for the per-order bounds');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,organization,name}', 'Ñandú Producciones', 'the organizer');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,organization,slug}', 'pgtap-pe-org-a', 'the organizer address');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,description}', 'Una noche de música.', 'the description');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,allow_separate}', 'true', 'separate tickets are on (the default, pinned anyway)');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,allow_group}', 'false', 'group passes are off: the fixture left the default so this check reads a real column');
select is(public.get_public_event('pgtap-pe-pub') #>> '{event,recipient_names}', 'required', 'the names rule the checkout form must honor (EVT-10)');

-- ---------------------------------------------------------------------------
-- Which types are listed, and in what order
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(t ->> 'name' order by o) from jsonb_array_elements(public.get_public_event('pgtap-pe-pub') -> 'ticket_types') with ordinality as x(t, o)),
  array['General', 'VIP', 'Agotada'],
  'only the active public types are listed, in sort_order'
);
select is(
  jsonb_array_length(public.get_public_event('pgtap-pe-pub') -> 'ticket_types'),
  3,
  'the hidden, link-only and RRPP-only types are not listed'
);
select is(public.get_public_event('pgtap-pe-pub') #>> '{ticket_types,0,committed}', '7', 'committed counts the entries of an open order');
select is(public.get_public_event('pgtap-pe-pub') #>> '{ticket_types,0,quantity}', '100', 'the quantity is the whole stock');
select is(public.get_public_event('pgtap-pe-pub') #>> '{ticket_types,1,perk_label}', 'Open bar', 'the perk label');
select is(public.get_public_event('pgtap-pe-pub') #>> '{ticket_types,1,min_per_order}', '2', 'the per-order minimum');
select is(public.get_public_event('pgtap-pe-pub') #>> '{ticket_types,1,max_per_order}', '4', 'the per-order maximum');

-- ---------------------------------------------------------------------------
-- The link-only route: one type by its id
-- ---------------------------------------------------------------------------
select is(
  jsonb_array_length(public.get_public_event('pgtap-pe-pub', '00000000-0000-0000-0000-000000000e04') -> 'ticket_types'),
  1,
  'a link-only type opens through its own id'
);
select is(
  public.get_public_event('pgtap-pe-pub', '00000000-0000-0000-0000-000000000e04') #>> '{ticket_types,0,name}',
  'Solo enlace',
  'and it is the right one'
);
select is(
  jsonb_array_length(public.get_public_event('pgtap-pe-pub', '00000000-0000-0000-0000-000000000e05') -> 'ticket_types'),
  0,
  'an RRPP-only type is refused even with its id'
);
select is(
  jsonb_array_length(public.get_public_event('pgtap-pe-pub', '00000000-0000-0000-0000-000000000e03') -> 'ticket_types'),
  0,
  'a hidden type is refused even with its id'
);
select is(
  jsonb_array_length(public.get_public_event('pgtap-pe-pub', '00000000-0000-0000-0000-000000000e07') -> 'ticket_types'),
  0,
  'another event''s type is refused'
);
select is(
  jsonb_array_length(public.get_public_event('pgtap-pe-pub', '00000000-0000-0000-0000-000000000e01') -> 'ticket_types'),
  1,
  'a public type also opens by its id'
);

-- ---------------------------------------------------------------------------
-- The function itself
-- ---------------------------------------------------------------------------
reset role;

select ok(
  (select prosecdef from pg_proc where oid = 'public.get_public_event(text,uuid)'::regprocedure),
  'get_public_event is security definer'
);
select ok(
  (select provolatile = 's' from pg_proc where oid = 'public.get_public_event(text,uuid)'::regprocedure),
  'get_public_event is stable'
);
select ok(
  (select proconfig @> array['search_path=""'] from pg_proc where oid = 'public.get_public_event(text,uuid)'::regprocedure),
  'get_public_event empties its search_path'
);
select ok(
  not exists (
    select 1
    from pg_proc p, aclexplode(p.proacl) a
    where p.oid = 'public.get_public_event(text,uuid)'::regprocedure and a.grantee = 0
  ),
  'EXECUTE is not granted to PUBLIC'
);
select ok(
  has_function_privilege('anon', 'public.get_public_event(text,uuid)', 'execute'),
  'anon may execute it'
);
select ok(
  has_function_privilege('authenticated', 'public.get_public_event(text,uuid)', 'execute'),
  'a signed-in user may execute it too'
);

select * from finish();
rollback;
