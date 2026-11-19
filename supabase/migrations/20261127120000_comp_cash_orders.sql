-- Smart Entry: the comp/cash door (requirements ORD-11; tracker step 2.9, Part 1).
--
-- WHAT THIS ADDS
--   * public.create_comp_cash_order(p_event, p_source, p_buyer_name, p_buyer_email, p_buyer_phone,
--     p_buyer_id_number, p_items, p_kid): the one and only way an order is born on the ORGANIZER's
--     side — a comp (nothing will be collected) or a cash sale (the money moved outside the
--     platform, e.g. an RRPP's envelope). ONE transaction, one press: the order is created by
--     create_order itself (every buying rule verbatim, in its own order, under its own locks),
--     and then, still inside the same transaction, approved: status 'approved', reviewed_by the
--     caller, expires_at NULL (nothing to expire — the job's set never sees it), and the tickets
--     issued per line mode under p_kid, exactly the way approve_order issues them.
--   * WHY ONE DOOR, NOT create-then-approve: approve_order's order_not_reviewable refuses a
--     pending_payment, and a proofless order can never reach proof_submitted — two doors would
--     leave a proofless order holding stock in a state nothing can finish, or bend the review
--     gate to let it through. Bending doors is what this codebase refuses; the organizer presses
--     once and the order is born approved.
--   * WHY THE COMPOSITION (the door CALLS create_order instead of copying its rules): the buying
--     rules — buyer fields, items and structure, the event on sale, the event cap, the per-type
--     locks, the stock, the copied prices, the reference — stay written in exactly one place.
--     A copy would be a second create_order that drifts the first time one of them changes; the
--     call is the verbatim the plan asked for. The same reasoning extracts the issuance (below).
--
-- WHAT IT INHERITS FROM create_order, VERBATIM (its own suite owns every one of these; the
--   comp_cash suite proves they still fire through this door with a representative sample):
--   buyer_name_invalid, buyer_email_invalid, buyer_phone_invalid, buyer_id_number_invalid,
--   items_invalid, duplicate_ticket_type, names_invalid, names_required,
--   delivery_mode_not_allowed, too_many_entries, event_not_on_sale, ticket_type_not_available,
--   window_not_open, quantity_below_min, quantity_above_max, sold_out, reference_collision —
--   with the SQLSTATEs create_order gives them. The ORD-20 defaults ride along too: on an
--   'optional' event a line without names gets the buyer's name and the guest numbers, so a
--   comp order holds real holder names from birth.
--   NOTE for Part 3 (written here so it cannot be missed): the open-order limits of ORD-13 land
--   INSIDE create_order. This door composes create_order, so Part 3 must keep this door out of
--   the limits (the plan's rule: the caller is authenticated and named in the audit log) — by
--   extracting the shared core or by whatever shape Part 1 of that part chooses. The plan and
--   this header agree: a comp/cash order is never refused for the buyer's open orders.
--
-- THE RULES OF THIS DOOR, in the order they are checked (the first problem is the one reported):
--   * not authenticated [28000]: no signed-in user in the request.
--   * not allowed [42501]: the caller is not an owner or manager of the event — the matrix's own
--     row (payment_reviewer, door staff, RRPP and platform admin are all out; the admin column
--     is the server's road, and the server is not granted this door either). The event is read
--     here WITHOUT a lock, through this definer function, so an UNKNOWN event and a foreign one
--     both answer "not allowed" and no id can be probed — the door's own probe rule, one step
--     earlier than create_order's event_not_on_sale.
--   * source_invalid [22023]: p_source is anything but 'comp' or 'cash' — the enum's third word
--     'buyer' and NULL included (is distinct from, so NULL refuses). A word outside the enum
--     dies at the transport boundary before the function runs (invalid_text_representation,
--     22P02 — a malformed request, the app's generic word), because p_source is typed as the
--     column it becomes: no second vocabulary.
--   * kid_invalid [22023]: p_kid is not 1..255 — approve_order's own rule. It sits BEFORE the
--     first write (the create_order call IS the first write), so a refused kid leaves nothing
--     behind, not even a pending order that would hold stock.
--   * The locks, in the system's order (organization, event — the same two create_order takes
--     first; its own takes inside the call are this transaction's already-held rows), and the
--     authority RE-CHECKED under the event lock: a removal or a role change may have committed
--     while this call waited (the approve/reject/hold precedent).
--   * Then create_order's whole rule list, verbatim, inside this transaction.
--
-- WHAT IT WRITES (and what it deliberately does not)
--   * create_order's writes: the order (born pending_payment, source 'buyer', with a hold) and
--     its lines — all immediately amended by this door in the SAME transaction, so no observer
--     ever sees the intermediate state: status 'approved', source p_source, expires_at NULL,
--     reviewed_by the caller, reviewed_at now(). reject_reason is already NULL (a newborn order).
--   * the tickets: private.issue_order_tickets (the extraction below) — one row per person for
--     a separate line, one row for a group pass, holder names from the lines (the ORD-20
--     defaults above), kid = p_kid, status 'issued'. COMP DOES NOT ZERO THE TOTAL: the lines
--     keep their copied prices (TKT-04) and the order its total; the source says why nothing
--     will be collected. ORD-18's "amount actually received" is a C, deliberately not here.
--   * audit_log: entity 'order', action 'order.approved' (entity.action is the log's one
--     vocabulary — the source column and the metadata say the rest), metadata
--     {status: {from: 'pending_payment', to: 'approved'}, source, tickets_issued} — the fields
--     that changed and the count, never a price or a name.
--   * NO email row: ORD-11 asks for none from the door; the app action (Part 4) sends 2.7's
--     tickets e-mail exactly the way approveOrder does, and writes the log_email rows itself.
--
-- THE RETURN: {id, event_id, reference, status, total_minor, currency, tickets_issued} — the
--   id and reference the confirmation shows, the total the organizer charged or comped, and the
--   count the action's copy reads without a second query. expires_at is not returned: it is
--   NULL, and NULL has nothing to say.
--
-- SECURITY. security definer, set search_path = '', every name qualified, exactly like
--   approve_order and the hold doors: the caller is a signed-in organizer, auth.uid() is the
--   whole of their identity, and the function's own checks are the rest. Revoked from public
--   and anon; granted to authenticated only — the organizer's browser client (Part 4's action).
--   The server is NOT granted: the matrix's admin column is empty, and service_role keeps its
--   own road (create_order, which this door composes). One discovery, written down because the
--   suite proved it: Supabase's DEFAULT PRIVILEGES still grant service_role execute on every
--   public function, so the revoke cannot keep it out — the guard that does is auth.uid()
--   itself (a service_role call carries no signed-in organizer and answers not authenticated),
--   exactly the hold doors' and the reviews' own situation, now pinned by a test instead of
--   assumed away.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; Part 4 writes the map,
--   reusing checkout's for everything create_order answers):
--   not authenticated [28000] · not allowed [42501] · source_invalid [22023] · kid_invalid [22023]
--   and, from create_order, verbatim: buyer_* [22023] · items_invalid, duplicate_ticket_type,
--   names_invalid, names_required, delivery_mode_not_allowed, too_many_entries [22023] ·
--   event_not_on_sale, ticket_type_not_available, window_not_open, sold_out [55000] ·
--   reference_collision [23505]

-- ---------------------------------------------------------------------------
-- The issuance, extracted from approve_order so it is written once: 2.9's door and the review
-- door issue identically or drift, and the extraction makes drift impossible. approve_order is
-- replaced below with the identical function whose issuance block is this call — its own suite
-- (review_orders) proves the replacement changes nothing.
-- ---------------------------------------------------------------------------

create function private.issue_order_tickets(p_order uuid, p_kid smallint) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_buyer text;
  v_tickets int;
begin
  -- The buyer name rides along for the defensive default of a pre-2.6 line (holder_names '{}'):
  -- the buyer for the first ticket, "buyer · guest N" after — cannot happen from the app, kept
  -- so the issuance is honest on its own (the approve_order precedent, unchanged).
  select o.buyer_name into v_buyer from public.orders o where o.id = p_order;

  insert into public.tickets (order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid)
  select p_order, oi.id, oi.event_id, oi.ticket_type_id,
         coalesce(
           case oi.delivery_mode when 'group' then oi.holder_names[1] else oi.holder_names[n.n] end,
           case when n.n = 1 then v_buyer else v_buyer || ' · guest ' || n.n end
         ),
         case when oi.delivery_mode = 'group' then oi.quantity else 1 end,
         p_kid
  from public.order_items oi
  cross join lateral generate_series(1, case when oi.delivery_mode = 'group' then 1 else oi.quantity end) as n(n)
  where oi.order_id = p_order;
  get diagnostics v_tickets = row_count;
  return v_tickets;
end $$;

revoke execute on function private.issue_order_tickets(uuid, smallint) from public, anon, authenticated;

-- approve_order, the same function with its issuance block now the shared call. Every rule,
-- every write, the audit entry and the return are byte-for-byte the 2.6 Part 2 ones apart from
-- that block (and the buyer-name variable, which the helper reads itself); the review_orders
-- suite is the regression proof.

create or replace function public.approve_order(p_order uuid, p_kid smallint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.order_status;
  v_expires timestamptz;
  v_reason text;
  v_tickets int := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before any lock and any value (see the 2.5 header, unchanged here).
  select o.event_id, e.org_id into v_event, v_org
    from public.orders o
    join public.events e on e.id = o.event_id
    where o.id = p_order;
  if not found or not private.has_event_role(v_event, array['owner', 'manager', 'payment_reviewer']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The order, locked: the same row attach_payment_proof and 2.8's expiry job take.
  select o.status, o.expires_at, o.reject_reason into v_status, v_expires, v_reason
    from public.orders o
    where o.id = p_order
    for no key update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;
  if not private.has_event_role(v_event, array['owner', 'manager', 'payment_reviewer']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_status <> 'proof_submitted' then
    raise exception 'order_not_reviewable' using errcode = 'P0001';
  end if;
  if v_expires is null or v_expires <= now() then
    raise exception 'hold_expired' using errcode = 'P0001';
  end if;

  -- The signing key id, last of the rules (authority, state and hold outrank it, exactly like the
  -- reason's rule in reject_order): checked BEFORE the first write, so a refused call leaves the
  -- order exactly as it was.
  if p_kid is null or p_kid not between 1 and 255 then
    raise exception 'kid_invalid' using errcode = '22023';
  end if;

  update public.orders
    set status = 'approved', reject_reason = null, reviewed_by = v_user, reviewed_at = now()
    where id = p_order;

  -- The tickets (ORD-22), in the same transaction, through the one issuance this system has.
  v_tickets := private.issue_order_tickets(p_order, p_kid);

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'order.approved', 'order', p_order,
          jsonb_build_object('status', jsonb_build_object('from', 'proof_submitted', 'to', 'approved'))
          || (case when v_reason is null
              then '{}'::jsonb
              else jsonb_build_object('reject_reason', 'cleared') end)
          || jsonb_build_object('tickets_issued', v_tickets));

  return jsonb_build_object('id', p_order, 'status', 'approved', 'tickets_issued', v_tickets);
end $$;

revoke execute on function public.approve_order(uuid, smallint) from public, anon;
grant execute on function public.approve_order(uuid, smallint) to authenticated;

-- ---------------------------------------------------------------------------
-- The comp/cash door itself.
-- ---------------------------------------------------------------------------

create function public.create_comp_cash_order(
  p_event uuid,
  p_source public.order_source,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_kid smallint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_result jsonb;
  v_id uuid;
  v_tickets int;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before any lock and any value (the approve/reject/hold precedent). The
  -- event is read WITHOUT a lock and WITHOUT a status filter: an unknown, foreign or draft
  -- event all answer "not allowed" to a caller without the role, so nothing can be probed; the
  -- on-sale rule itself is create_order's own, one step later, for the authorized caller.
  select e.org_id into v_org
    from public.events e
    where e.id = p_event;
  if not found or not private.has_event_role(p_event, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The door's own parameters, before any lock and any write (the create_order call below is
  -- the first write: a refused source or kid leaves nothing behind, not even a held order).
  if p_source is distinct from 'comp' and p_source is distinct from 'cash' then
    raise exception 'source_invalid' using errcode = '22023';
  end if;
  if p_kid is null or p_kid not between 1 and 255 then
    raise exception 'kid_invalid' using errcode = '22023';
  end if;

  -- The locks, in the system's order (organization, event — the two create_order takes first),
  -- and the authority re-checked under them: a removal or a role change may have committed
  -- while this call waited. create_order's own org and event locks inside the call find this
  -- transaction's already-held rows and cost nothing.
  perform 1 from public.organizations o where o.id = v_org for no key update;
  perform 1 from public.events e where e.id = p_event for no key update;
  if not private.has_event_role(p_event, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- Every buying rule, verbatim, in this transaction: the fields, the items and their
  -- structure, the event on sale, the cap, the per-type locks, the stock, the copied prices,
  -- the reference. The order is born pending_payment with a hold; the amendment below is the
  -- same transaction, so the intermediate state is invisible.
  v_result := public.create_order(
    p_event, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number, p_items
  );
  v_id := (v_result ->> 'id')::uuid;

  -- The approval half, the same writes approve_order makes on a proofless order: the status,
  -- the review record, and no hold to keep (the job's set never sees an approved order).
  update public.orders
    set status = 'approved',
        source = p_source,
        expires_at = null,
        reviewed_by = v_user,
        reviewed_at = now()
    where id = v_id;

  -- The tickets, through the one issuance this system has (approve_order's own, extracted).
  v_tickets := private.issue_order_tickets(v_id, p_kid);

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, p_event, 'order.approved', 'order', v_id,
          jsonb_build_object('status', jsonb_build_object('from', 'pending_payment', 'to', 'approved'))
          || jsonb_build_object('source', p_source)
          || jsonb_build_object('tickets_issued', v_tickets));

  return jsonb_build_object(
    'id', v_id,
    'event_id', p_event,
    'reference', v_result ->> 'reference',
    'status', 'approved',
    'total_minor', (v_result ->> 'total_minor')::bigint,
    'currency', v_result ->> 'currency',
    'tickets_issued', v_tickets
  );
end $$;

revoke execute on function public.create_comp_cash_order(uuid, public.order_source, text, text, text, text, jsonb, smallint) from public, anon;
grant execute on function public.create_comp_cash_order(uuid, public.order_source, text, text, text, text, jsonb, smallint) to authenticated;
