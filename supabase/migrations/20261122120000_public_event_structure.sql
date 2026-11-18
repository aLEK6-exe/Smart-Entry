-- The public event's structure settings (step 2.6, Part 4's first slice): `get_public_event` grows
-- three keys, so the checkout form can render the ORD-19/20 structure without a second authority
-- path. The one door the public pages read through stays the only one.
--
-- WHAT THIS CHANGES: the event object of `get_public_event`'s jsonb gains
--   * allow_separate / allow_group (EVT-10, exactly as update_event_settings wrote them): which
--     delivery modes the checkout's picker may offer;
--   * recipient_names ('off' | 'optional' | 'required'): whether the form asks for holder names.
--
-- WHY THESE THREE LEAVE THE SERVER NOW, when the 1.14 header kept every setting in: the reason
-- given then — "checkout reads the settings it needs through the secret key (2.1)" — is true of
-- how to PAY (the bank details, the hold, the proof rule: nothing about paying leaves the server
-- before an order exists) and stays true; the structure settings are different in kind. The
-- buyer's own browser must RENDER the picker and the name fields, so the flags are public page
-- data by nature — display facts about what is on sale, like the price and the per-order bounds,
-- not facts about how to pay. Reading them through a second, secret-key path would fragment the
-- door the 1.14 header exists to keep narrow (a service-role read re-implements visibility rules
-- in TypeScript; this projection is tested here, with pgTAP).
--
-- WHAT STILL DOES NOT LEAVE, and the suite still pins it: the organization's id and bank details,
-- `hold_minutes`, `proof_required`, `bank_details_override`, `capacity`, `door_manual_admit`,
-- `listed_publicly`, and every internal id — nothing about how to pay, nothing about the door.
--
-- WHAT DOES NOT CHANGE: which event opens, which types are listed and in what order, `committed`,
-- the security shape (security definer, `set search_path = ''`, stable, every name qualified),
-- and the grants (anon and authenticated, revoked from public). A create-or-replace, not a new
-- door: the projection grows three keys and every existing key stands where it was.

create or replace function public.get_public_event(p_slug text, p_ticket_type uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
  v_org public.organizations%rowtype;
  v_types jsonb;
begin
  -- A slug that is not a slug is not an error: it is somebody typing in the address bar. Nothing.
  if p_slug is null
     or length(p_slug) < 3
     or length(p_slug) > 80
     or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  then
    return null;
  end if;

  select e.* into v_event
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.slug = p_slug
    and e.status in ('published', 'sales_closed', 'ended', 'cancelled')
    and o.suspended_at is null;

  if not found then
    return null;
  end if;

  select o.* into v_org from public.organizations o where o.id = v_event.org_id;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id', t.id,
               'name', t.name,
               'description', t.description,
               'price_minor', t.price_minor,
               'quantity', t.quantity,
               'committed', private.ticket_type_committed(t.id),
               'sale_starts_at', t.sale_starts_at,
               'sale_ends_at', t.sale_ends_at,
               'min_per_order', t.min_per_order,
               'max_per_order', t.max_per_order,
               'perk_label', t.perk_label
             )
             order by t.sort_order, t.created_at, t.id
           ),
           '[]'::jsonb
         )
  into v_types
  from public.ticket_types t
  where t.event_id = v_event.id
    and t.is_active
    and case
          when p_ticket_type is null then t.visibility = 'public'
          else t.id = p_ticket_type and t.visibility in ('public', 'link_only')
        end;

  return jsonb_build_object(
    'event', jsonb_build_object(
      'id', v_event.id,
      'slug', v_event.slug,
      'title', v_event.title,
      'description', v_event.description,
      'cover_image_path', v_event.cover_image_path,
      'starts_at', v_event.starts_at,
      'ends_at', v_event.ends_at,
      'timezone', v_event.timezone,
      'venue_name', v_event.venue_name,
      'address', v_event.address,
      'map_url', v_event.map_url,
      'category', v_event.category,
      'city', v_event.city,
      'status', v_event.status::text,
      'currency', v_event.currency,
      'max_entries_per_order', v_event.max_entries_per_order,
      'allow_separate', v_event.allow_separate,
      'allow_group', v_event.allow_group,
      'recipient_names', v_event.recipient_names::text,
      'organization', jsonb_build_object('name', v_org.name, 'slug', v_org.slug)
    ),
    'ticket_types', v_types
  );
end $$;

revoke execute on function public.get_public_event(text, uuid) from public;
grant execute on function public.get_public_event(text, uuid) to anon, authenticated;
