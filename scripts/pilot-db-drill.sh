#!/usr/bin/env bash
set -euo pipefail
umask 077

# Use the running local Smart Entry Supabase database for schema only. All data is synthetic.
db() {
  docker --host unix:///var/run/docker.sock exec -i supabase_db_smartentry "$@"
}

scratch="$(mktemp -d "${TMPDIR:-/tmp}/smart-entry-db-drill.XXXXXXXX")"
source_db="smartentry_drill_src_${scratch##*.}"
target_db="smartentry_drill_dst_${scratch##*.}"
source_created=false
target_created=false

cleanup() {
  local result=$?
  if "$target_created"; then
    db dropdb -U supabase_admin "$target_db" || result=1
  fi
  if "$source_created"; then
    db dropdb -U supabase_admin "$source_db" || result=1
  fi
  rm -r -- "$scratch" || result=1
  exit "$result"
}
trap cleanup EXIT

# pg_cron is installed in the local stack's main database. Its scheduler cannot be copied to
# a scratch database on the same cluster. The drill preserves the application schemas and roles.
db pg_dump -U supabase_admin -d postgres --schema-only --format=custom \
  --exclude-extension=pg_cron --exclude-schema=cron > "$scratch/schema.dump"
db createdb -U supabase_admin --template=template0 "$source_db"
source_created=true
db pg_restore -U supabase_admin -d "$source_db" --exit-on-error < "$scratch/schema.dump"
db psql -qX -v ON_ERROR_STOP=1 -U supabase_admin -d "$source_db" <<'SQL'
insert into public.organizations (id, slug, name)
values ('10000000-0000-4000-8000-000000000001', 'pilot-drill', 'Pilot drill');
insert into public.events (id, org_id, slug, title, starts_at, ends_at, status, listed_publicly)
values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
        'pilot-drill', 'Pilot drill', now() - interval '1 hour', now() + interval '1 day', 'published', true);
insert into public.ticket_types (id, event_id, name, price_minor, quantity)
values ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'General', 1000, 10000);

insert into auth.users (id, aud, role, email)
select ('40000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'authenticated', 'authenticated', format('staff%s@example.test', n)
from generate_series(0, 9) as n;
insert into public.memberships (org_id, user_id, role)
select '10000000-0000-4000-8000-000000000001', id, 'door_staff' from auth.users;
insert into public.event_assignments (event_id, membership_id, gate)
select '20000000-0000-4000-8000-000000000001', id, 'Pilot entrance' from public.memberships;

insert into public.orders (id, event_id, reference, buyer_name, buyer_email, buyer_phone, status, total_minor, currency)
select ('50000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       '20000000-0000-4000-8000-000000000001', 'PILOT' || lpad(n::text, 6, '0'),
       'Synthetic buyer', format('buyer%s@example.test', n), '0971000000', 'approved', 1000, 'PYG'
from generate_series(1, 10000) as n;
insert into public.order_items (id, order_id, event_id, ticket_type_id, quantity, unit_price_minor)
select o.id, o.id, o.event_id, '30000000-0000-4000-8000-000000000001', 1, 1000 from public.orders o;
insert into public.tickets (id, order_id, order_item_id, event_id, ticket_type_id, holder_name, kid)
select i.id, i.order_id, i.id, i.event_id, i.ticket_type_id, 'Synthetic holder', 1 from public.order_items i;

create sequence private.pilot_batch minvalue 0 start 0;
create table private.pilot_recovery_results (claims bigint not null);
analyze;
SQL

echo "Syncing 10,000 admissions across 10 simulated scanner devices"
db pgbench -U supabase_admin -d "$source_db" --no-vacuum --client=10 --jobs=5 --transactions=10 --file=/dev/stdin <<'SQL'
begin;
select nextval('private.pilot_batch') as batch \gset
set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub', '40000000-0000-4000-8000-' || lpad((:client_id)::text, 12, '0'),
  'role', 'authenticated')::text, true);
select public.sync_scans(
  '20000000-0000-4000-8000-000000000001',
  ('60000000-0000-4000-8000-' || lpad((:client_id)::text, 12, '0'))::uuid,
  'Pilot entrance',
  (select jsonb_agg(jsonb_build_object(
     'id', gen_random_uuid(), 'ticketId', '50000000-0000-4000-8000-' || lpad(n::text, 12, '0'),
     'scannedAt', floor(extract(epoch from statement_timestamp()) * 1000),
     'outcome', 'admitted', 'entries', 1, 'notInPack', false))
   from generate_series(:batch * 100 + 1, :batch * 100 + 100) as n),
  0
);
commit;
SQL

echo "Checking 10 concurrent recovery requests for a single order"
db pgbench -U supabase_admin -d "$source_db" --no-vacuum --client=10 --jobs=5 --transactions=1 --file=/dev/stdin <<'SQL'
begin;
set local role service_role;
select count(*) as claims
from public.claim_order_link_delivery('buyer1@example.test', gen_random_uuid()) \gset
reset role;
insert into private.pilot_recovery_results values (:claims);
commit;
SQL

# Back up the synthetic workload and restore to a different empty database.
db pg_dump -U supabase_admin -d "$source_db" --format=custom > "$scratch/pilot.dump"
db createdb -U supabase_admin --template=template0 "$target_db"
target_created=true
db pg_restore -U supabase_admin -d "$target_db" --exit-on-error < "$scratch/pilot.dump"

for database in "$source_db" "$target_db"; do
  db psql -qX -v ON_ERROR_STOP=1 -U supabase_admin -d "$database" <<'SQL'
do $$
begin
  if (select count(*) from public.orders) <> 10000
    or (select count(*) from public.tickets where entries_used = 1 and not over_limit) <> 10000
    or (select count(*) from public.scan_events where result = 'admitted' and entries = 1) <> 10000
    or (select count(*) from public.devices where pending_scans = 0) <> 10
    or exists (select from public.over_admission_alerts)
    or (select count(*) from private.pilot_recovery_results) <> 10
    or (select sum(claims) from private.pilot_recovery_results) <> 1 then
    raise exception 'Pilot data did not reconcile';
  end if;
end;
$$;
set role anon;
do $$
begin
  if not exists (select from public.get_public_agenda() where slug = 'pilot-drill')
    or has_table_privilege(current_user, 'public.orders', 'SELECT')
    or has_function_privilege(current_user, 'public.claim_order_link_delivery(text, uuid)', 'EXECUTE') then
    raise exception 'Public access differs from the expected policies';
  end if;
end;
$$;
SQL
done
echo "Source and restore reconciled 10,000 admissions, 10 devices and one recovery claim."
