-- Step 4.1: close legacy authorization paths without changing historical records.
-- Team mutations must use the audited membership RPCs.
revoke update, delete on table public.memberships from authenticated, anon, public;
revoke update (role, active, rrpp_code, commission_rule) on table public.memberships from authenticated, anon, public;
drop policy "memberships: owner manages all, manager manages non-owners" on public.memberships;
drop policy "memberships: owner deletes all, manager deletes non-owners" on public.memberships;

-- A scanner assignment must belong to the event's own active organization.
create or replace function private.is_assigned_to_event(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.event_assignments ea
    join public.events e on e.id = ea.event_id
    join public.memberships m on m.id = ea.membership_id and m.org_id = e.org_id
    join public.organizations o on o.id = e.org_id
    where ea.event_id = p_event
      and m.user_id = (select auth.uid())
      and m.role = 'door_staff'
      and m.active
      and o.suspended_at is null
  )
$$;

-- Historical personal rows are not an independent authorization credential.
alter policy "scan_events: owner, manager, admin read; staff read own" on public.scan_events
using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']) or (staff_user_id = (select auth.uid()) and private.is_assigned_to_event(event_id)));

alter policy "devices: owner, manager, admin read; owner of device reads" on public.devices
using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']) or (user_id = (select auth.uid()) and private.is_assigned_to_event(event_id)));

alter policy "event_assignments: team managers, admins and the member read" on public.event_assignments
using (private.is_platform_admin() or private.has_event_role(event_id, array['owner','manager']) or (private.owns_membership(membership_id) and private.is_door_staff_of_event_org(event_id, membership_id) and private.is_assigned_to_event(event_id)));

-- These deliberately owner-executed views expose only the listed columns.
-- Their explicit filters are the authorization boundary, not underlying table RLS.
create or replace view public.rrpp_orders with (security_invoker = false, security_barrier = true) as
select o.id, o.event_id, o.reference, o.buyer_name, o.status, o.total_minor, o.currency, o.created_at
from public.orders o
join public.events e on e.id = o.event_id
join public.memberships m on m.id = o.rrpp_membership_id and m.org_id = e.org_id
join public.organizations org on org.id = e.org_id
where m.user_id = (select auth.uid()) and m.role = 'rrpp' and m.active and org.suspended_at is null;

create or replace view public.rrpp_order_items with (security_invoker = false, security_barrier = true) as
select oi.id, oi.order_id, oi.event_id, tt.name as ticket_type, oi.quantity, oi.delivery_mode
from public.order_items oi
join public.orders o on o.id = oi.order_id and o.event_id = oi.event_id
join public.ticket_types tt on tt.id = oi.ticket_type_id and tt.event_id = oi.event_id
join public.events e on e.id = o.event_id
join public.memberships m on m.id = o.rrpp_membership_id and m.org_id = e.org_id
join public.organizations org on org.id = e.org_id
where m.user_id = (select auth.uid()) and m.role = 'rrpp' and m.active and org.suspended_at is null;

revoke all on public.rrpp_orders, public.rrpp_order_items from public, anon, authenticated;
grant select on public.rrpp_orders, public.rrpp_order_items to authenticated;
