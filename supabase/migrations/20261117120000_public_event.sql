-- The anonymous read of the public event page (step 1.14, Part 2): `get_public_event`.
--
-- WHY A FUNCTION AND NOT THE SECRET KEY. The header of schema_v0 says "public pages are rendered by the
-- Next.js server with the secret (service_role) key". That is true for checkout and the buyer order pages
-- (step 2.1), where the server has to read an order, a proof and a ticket together. The public EVENT page is
-- different: it shows one published event and its listed ticket types, and nothing else. A service-role
-- client bypasses row-level security for EVERY table, so each page using it has to re-implement the
-- visibility rules in TypeScript and one forgotten filter leaks another organization's data. A `security
-- definer` function can only return the projection it builds, so the door is narrow by construction, it is
-- testable with pgTAP (this project's gate), and the secret key stays 2.1's business. `anon` still has NO
-- table grant: this function is the only thing it can reach.
--
-- WHAT IT RETURNS, one jsonb (the shape is the spec of src/lib/public-event.ts, which reads it):
--
--   { "event": { "id", "slug", "title", "description", "cover_image_path",
--                "starts_at", "ends_at", "timezone", "venue_name", "address", "map_url",
--                "category", "city", "status", "currency", "max_entries_per_order",
--                "organization": { "name", "slug" } },
--     "ticket_types": [ { "id", "name", "description", "price_minor", "quantity", "committed",
--                         "sale_starts_at", "sale_ends_at", "min_per_order", "max_per_order",
--                         "perk_label" } ] }
--
-- NOT in it, on purpose: the organization's id, its bank details, its accent colour, the event's settings
-- (`hold_minutes`, `proof_required`, the delivery modes, `bank_details_override`, `capacity`,
-- `door_manual_admit`), the audit trail, and `is_active`/`visibility`/`sort_order` of a ticket type, which
-- are FILTERS here and not data. Checkout reads the settings it needs through the secret key (2.1), so
-- nothing about how to pay leaves the server before an order exists.
--
-- WHICH EVENT: a slug that is a slug, an organization that is not suspended, and a status a buyer may see.
--   * `draft` returns nothing, so an unpublished event cannot be reached by guessing its address.
--   * `published`, `sales_closed`, `ended` and `cancelled` all open, because a buyer holds a shared link and
--     a ticket. The page decides what to say (a cancelled or finished event shows a banner and no prices);
--     this function only says whether there is something to show.
--   * `listed_publicly` is NOT read. It is the agenda's flag (step 5.1): a published event opens at its slug
--     whether or not it is listed anywhere.
--   * `suspended_at is null` follows `private.has_org_role`: a suspended organization loses access to its
--     own events everywhere else in the system, so its public page goes too. Suspension stopping NEW SALES is
--     a different rule and belongs to order creation (2.1); tickets already sold keep working, and the scan
--     path never comes through here.
--
-- WHICH TYPES, in `(sort_order, created_at, id)` order, the same order as the organizer's list:
--   * with no `p_ticket_type`: `is_active` and `visibility = 'public'`.
--   * with `p_ticket_type`: only that type, and `visibility` may be `public` or `link_only`, which is how a
--     hidden type opens through its own link `/e/{slug}/t/{id}` (Part 4). `rrpp_only` is refused even with
--     the id: in this phase it is reached only through an RRPP's code, which Phase 4 builds.
--   * a type that is not active is refused on both routes: hiding takes it away from everybody.
--   * another event's type id is refused, because the type is also matched on `event_id`.
--
-- `committed` is `private.ticket_type_committed` (TKT-04: the entries sold or reserved), so the page can
-- work out what is left without knowing how orders are counted. There are no orders before Phase 2, so it is
-- 0 until then and every type looks in stock, which is correct.
--
-- SECURITY AND COST. `security definer` with `set search_path = ''` and every name qualified, so nothing in
-- the caller's search_path can shadow a table. `stable`, because it only reads. It is NOT marked `security
-- definer` for authority: there is no `auth.uid()` in it and no write. The slug is matched on the unique
-- index of `events.slug`; the types on `ticket_types_event_idx`; the committed count on
-- `order_items_type_idx`. Known limit: no rate limiting and no cache of its own, so a hot event page is one
-- cheap query per request (PostgREST and the Next.js cache are the layers above this).
--
-- Grants: `anon` and `authenticated` may call it (a signed-in organizer opening the same link is not a
-- special case), and it is revoked from `public` first, because Postgres grants EXECUTE to PUBLIC by
-- default and `anon` is a member of it.

create function public.get_public_event(p_slug text, p_ticket_type uuid default null)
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
      'organization', jsonb_build_object('name', v_org.name, 'slug', v_org.slug)
    ),
    'ticket_types', v_types
  );
end $$;

revoke execute on function public.get_public_event(text, uuid) from public;
grant execute on function public.get_public_event(text, uuid) to anon, authenticated;
