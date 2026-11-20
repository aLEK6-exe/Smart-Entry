-- Demo data for step 2.7's hand tests (the stack 2.6 Part 5 left in the local database and
-- db:reset wiped): the org `hand-org`, its owner identity, and the four events whose checkout
-- settings cover every ticket structure. Run ONCE with db:reset fresh and Supabase up:
--   docker exec -i supabase_db_smartentry psql -U postgres < scripts/hand-demo.sql
-- Password of owner@hand.test: hand-pass-123 (sign in through /login).

begin;

-- The owner identity (Supabase local accepts bcrypt hashes; the email is pre-confirmed so no
-- mailer round-trip is needed for the hand test). The token columns are written as EMPTY
-- STRINGS, never NULL: GoTrue scans them into Go strings and a NULL kills every /otp request
-- with "Scan error on column index 3 ... converting NULL to string" (the 500 the first 2.7 hand
-- run sat on) — the columns exist only for GoTrue, the app never reads them.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        confirmation_token, recovery_token,
                        email_change, email_change_token_new, email_change_token_current,
                        raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
       'owner@hand.test', crypt('hand-pass-123', gen_salt('bf')),
       now(), now(), now(),
       '', '', '', '', '',
       '{}'::jsonb, '{}'::jsonb
where not exists (select 1 from auth.users where email = 'owner@hand.test');

insert into organizations (name, slug, default_currency)
select 'Hand Test Org', 'hand-org', 'PYG'
where not exists (select 1 from organizations where slug = 'hand-org');

insert into memberships (org_id, user_id, role)
select o.id, u.id, 'owner'
from (select id from organizations where slug = 'hand-org') o,
     (select id from auth.users where email = 'owner@hand.test') u
where not exists (select 1 from memberships where org_id = o.id and user_id = u.id);

-- Every event: published (the public page and checkout are part of the test), the default hold and
-- proof settings create_order expects, and the checkout settings that cover the four structures.
insert into events (org_id, slug, title, starts_at, ends_at, timezone, venue_name, address,
                    status, listed_publicly, currency, allow_separate, allow_group, recipient_names)
select o.id, v.slug, v.title, v.starts_at, v.ends_at, 'America/Asuncion', 'Club Harén',
       'Av. Mcal. López 1234', 'published', true, 'PYG', v.allow_separate, v.allow_group, v.names
from (select id from organizations where slug = 'hand-org') o, (values
  ('hand-both',  'Fiesta Ambas Modos', '2026-12-31 22:00+03'::timestamptz, '2027-01-01 06:00+03'::timestamptz, true,  true,  'optional'::recipient_names_mode),
  ('hand-names', 'Noche con Nombres',  '2026-12-31 22:00+03'::timestamptz, '2027-01-01 06:00+03'::timestamptz, true,  true,  'required'::recipient_names_mode),
  ('hand-off',   'Noche sin Nombres',  '2026-12-31 22:00+03'::timestamptz, '2027-01-01 06:00+03'::timestamptz, true,  true,  'off'::recipient_names_mode),
  ('hand-group', 'Solo Pase de Grupo', '2026-12-31 22:00+03'::timestamptz, '2027-01-01 06:00+03'::timestamptz, false, true,  'optional'::recipient_names_mode)
) as v(slug, title, starts_at, ends_at, allow_separate, allow_group, names)
where not exists (select 1 from events e where e.slug = v.slug);

-- One public ticket type per event (two on hand-both so a multi-line order exists).
insert into ticket_types (event_id, name, price_minor, quantity, perk_label, sort_order, visibility)
select e.id, v.name, v.price, 100, v.perk, v.sort, 'public'
from (values
  ('hand-both',  'General',       50000, null::text,      0),
  ('hand-both',  'VIP',           90000, 'incluye bebida', 1),
  ('hand-names', 'General',       50000, null::text,      0),
  ('hand-off',   'General',       50000, null::text,      0),
  ('hand-group', 'Pase de Grupo', 50000, null::text,      0)
) as v(slug, name, price, perk, sort)
join events e on e.slug = v.slug
             and e.org_id = (select id from organizations where slug = 'hand-org')
where not exists (select 1 from ticket_types t where t.event_id = e.id and t.name = v.name);

-- 3.2's door-staff identity: staff@hand.test / hand-pass-123, assigned to hand-both at
-- "Puerta A", so the event pack's staff half (assigned in, unassigned out) is hand-testable.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at,
                        confirmation_token, recovery_token,
                        email_change, email_change_token_new, email_change_token_current,
                        raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
       'staff@hand.test', crypt('hand-pass-123', gen_salt('bf')),
       now(), now(), now(),
       '', '', '', '', '',
       '{}'::jsonb, '{}'::jsonb
where not exists (select 1 from auth.users where email = 'staff@hand.test');

insert into memberships (org_id, user_id, role)
select o.id, u.id, 'door_staff'
from (select id from organizations where slug = 'hand-org') o,
     (select id from auth.users where email = 'staff@hand.test') u
where not exists (select 1 from memberships where org_id = o.id and user_id = u.id);

insert into event_assignments (event_id, membership_id, gate)
select e.id, m.id, 'Puerta A'
from (select id from events where slug = 'hand-both') e,
     (select m2.id from memberships m2
       join auth.users u on u.id = m2.user_id and u.email = 'staff@hand.test'
      where m2.org_id = (select id from organizations where slug = 'hand-org')) m
where not exists (select 1 from event_assignments ea where ea.event_id = e.id and ea.membership_id = m.id);

-- 3.2: the LOCAL dev key pair's public half (kid 1 — matches .env.local's
-- NEXT_PUBLIC_SIGNING_PUBLIC_KEYS). A public key is shareable by design; the pack carries it
-- so the scanner verifies tickets with no build-time ring. Re-apply after every db:reset.
insert into signing_keys (kid, public_key, status)
select 1, 'OPFotlBBjlh_uZYhmtu4-O7GotVZXkMG3HXnAKZwO90', 'active'
where not exists (select 1 from signing_keys where kid = 1);

commit;
