-- Smart Entry: approval issues the tickets (requirements ORD-09 and ORD-22; tracker step 2.6,
-- Part 2 — the ticket side of the step. The order side, create_order's line members, is Part 1;
-- the checkout form and the friendly texts are Part 3 and Part 4).
--
-- WHAT THIS CHANGES
--   * public.approve_order(p_order, p_kid): the one review door learns to issue what it approves.
--     The OLD one-argument signature is DROPPED, not overloaded: two approve_order functions would
--     be two doors, and the old one issues no tickets — exactly the drift a single door exists to
--     prevent. The drop is the first statement of this migration; the create below is the same
--     function, one parameter richer, with its grants restated.
--   * p_kid smallint, 1..255: the SIGNING KEY ID the tickets are issued under (FRD-01's kid; the
--     app reads SIGNING_KID and passes it — the row records which key minted the QR the buyer will
--     hold). kid_invalid [22023] for anything else, checked LAST of the rules, exactly where the
--     reason's rule sits in reject_order: authority, the order's state and the hold outrank it, so
--     a bad kid teaches an unauthorized caller nothing and a stale press still reads stale. A
--     refused kid leaves the order exactly as it was — the check sits before the first write.
--   * THE ISSUANCE (ORD-22), inside approve_order's own transaction, right after the status write:
--     one ticket row per PERSON for a separate line (entries = 1, holder_name = the line's
--     names[i]), ONE row for a group line (entries = the line's quantity, holder_name = the line's
--     single name) — every row with order_item_id, ticket_type_id, event_id, status 'issued' and
--     kid = p_kid. Idempotence is the order_not_reviewable gate itself: an approved order never
--     returns to proof_submitted, so issuance happens exactly once per order and no unique
--     constraint is added. THE DEFENSIVE DEFAULT: a line from before Part 1 (holder_names '{}',
--     the shape every order had until this step) reads the ORDER's buyer name with the same guest
--     rule create_order uses — the buyer for the first, "buyer · guest N" after; cannot happen
--     from the app, kept so the function is honest on its own.
--   * THE SIGNATURE IS NOT STORED, and no token is minted here: the QR is minted at RENDER (2.7's
--     e-mail and web page, 3.2's event pack) from the row plus the current key ring — schema v0's
--     tickets table has no token column on purpose. The row's kid is the ISSUANCE record; the token
--     carries its own kid at mint, and a rotation between the two is harmless (the ring verifies
--     both).
--   * reject_order: TOUCHED NOT AT ALL — a rejection issues no tickets.
--
-- WHAT DOES NOT CHANGE: every rule of the 2.5 review (authority under and without the lock, the
-- reviewable gate, the hold, the cleared reason, reviewed_by/at), the audit entry's action and
-- entity, the {id, status} core of the return, and the grants' shape (authenticated only). The
-- return and the audit metadata each gain ONE field:
--   * tickets_issued: the count of rows the approval inserted (0 for an order without lines), so
--     the action can say what happened without a second read.
--
-- SECURITY. Unchanged: security definer, set search_path = '', every name qualified, granted to
-- authenticated only (the browser client the organizer's actions use; service_role needs no door —
-- platform admins do not review payments, by the matrix).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; review.ts writes the map,
-- review-orders-sql.test.ts pins the drift):
--   not authenticated [28000] · not allowed [42501] · order_not_found [P0002]
--   order_not_reviewable [P0001] · hold_expired [P0001] · kid_invalid [22023]

-- One door: the 2.5 signature is gone before the richer one exists.
drop function public.approve_order(uuid);

create function public.approve_order(p_order uuid, p_kid smallint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.order_status;
  v_expires timestamptz;
  v_reason text;
  v_buyer text;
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

  -- The order, locked: the same row attach_payment_proof and 2.8's expiry job take. The buyer name
  -- rides along for the defensive default of a pre-2.6 line.
  select o.status, o.expires_at, o.reject_reason, o.buyer_name into v_status, v_expires, v_reason, v_buyer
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

  -- The tickets (ORD-22), in the same transaction: one row per person for a separate line, one row
  -- for a group pass. The names were written by create_order (2.6 Part 1); a line from before that
  -- step reads the order's buyer name with the same guest rule — see the header.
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
