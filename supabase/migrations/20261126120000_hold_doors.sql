-- Smart Entry: the organizer's hold doors (requirements ORD-06; tracker step 2.8 Part 2), together
-- with src/lib/review.ts's error map, the ES/EN messages and the queue's Extend/Reopen buttons
-- (Part 3).
--
-- WHAT THIS ADDS
--   * public.extend_order_hold(p_order): the one and only way an order's deadline moves forward.
--     Any order that still holds — pending_payment, proof_submitted or rejected with the deadline
--     alive — gets now() + the event's CURRENT hold_minutes, read under the event's row lock: the
--     setting is the organizer's own, there is no parameter to validate. NO stock check: the
--     entries never left committed (the job has not taken the order, or it would not be holding).
--   * public.reopen_expired_order(p_order): the one and only way an expired order comes back.
--     Only status 'expired'. The create_order rules are re-checked under the same lock order
--     create_order uses (organization, event, ticket types in ascending id order), because the
--     expiry may have stolen the buyer's seat: the org not suspended, the event published and
--     before ends_at (else event_not_on_sale), and per line quantity <= quantity - committed
--     (else sold_out — ORD-06's "if stock exists"). The new hold is now() + hold_minutes. The
--     RESTORED STATUS is read from the evidence, never stored (see the third decision).
--
-- THE RULES, in the order they are checked (the first problem is the one reported; the list is the
-- one src/lib/review.ts maps, hold-doors-sql.test.ts pins the drift):
--   * not authenticated [28000]: no signed-in user in the request.
--   * not allowed [42501]: the caller is not an owner, manager or payment_reviewer of the order's
--     event — the matrix's row, the approve/reject precedent. The order is read here, through this
--     definer function, so an UNKNOWN order and a foreign one both answer "not allowed" and no id
--     can be probed.
--   * order_not_found [P0002]: the row vanished between the first read and the lock — cannot
--     happen from the app (orders are never deleted), kept so the function is honest on its own.
--   * not allowed again, under the lock (a removal or a suspension may have committed meanwhile).
--   * order_not_holding [P0001], extend only: the status is not one of the three holding statuses.
--     An approved, expired or voided order has no hold to extend.
--   * hold_expired [P0001], extend only: expires_at has elapsed (or is null — cannot happen from
--     the app). The word every other door uses: the queue, the proof RPC and the review already
--     refuse an elapsed hold, so extend cannot be the one door that disagrees. This is the minute
--     window: a just-elapsed order the job has not flipped yet answers hold_expired here and
--     heals when the next tick lands (the queue's friendly copy may say "try again in a minute";
--     the door never bends).
--   * order_not_expired [P0001], reopen only: the status is not 'expired' — the same minute window
--     on the other side: an order elapsed-but-unflipped is not expired yet, so reopen refuses it
--     exactly as extend does. And reopen is the ONLY door out of expired: an expired order cannot
--     be approved, rejected, re-uploaded or extended back to life by anything else.
--   * event_not_on_sale [55000], reopen only: create_order's own one-message rule (the org
--     suspended, the event no longer published, or past ends_at — one word so nothing can be
--     probed). NOT re-checked on extend: an organizer holding an order open past the event's end
--     is exactly the door's point (the queue shows what is happening), and no new buyer can be
--     let in by it — the order already exists.
--   * sold_out [55000], reopen only: some line's quantity no longer fits type.quantity -
--     committed. The expiry released the entries to other buyers; if they took them, the reopen
--     honestly fails and the organizer must sell the buyer a new order. What is NOT re-checked,
--     on purpose (the decision, fixed before Part 1): the type's is_active, its visibility and
--     its sale window. The lines are already placed with their copied prices (TKT-04); reopen
--     re-checks only what the expiry may have stolen from the buyer (the event's aliveness and
--     the stock), not what the organizer may have changed on purpose after the order existed.
--
-- THE RESTORED STATUS, read from the evidence (decision 5, refined here — the one in-session
--   amendment, written into this header as the plan asks): proof_submitted when the order has a
--   proof the rejection does not cover — a payment_proofs row uploaded after reviewed_at (with
--   reviewed_at null, any proof counts) — and pending_payment otherwise. The literal rule said
--   "has a proof and reject_reason is null", but attach_payment_proof does NOT clear
--   reject_reason on the re-upload after a rejection (the correction keeps the stale reason; the
--   queue's approve clears it, the 2.5 precedent), so the literal rule would send an order that
--   expired AWAITING REVIEW of a FRESH proof back to pending_payment and hide the proof from the
--   queue. The evidence is therefore: a proof newer than the rejection means it expired awaiting
--   review (the proof is already in the queue); otherwise — expired unpaid, or expired with every
--   proof covered by the rejection — the buyer owes a payment and a new proof. NEVER STORED: no
--   status_before_expiry column exists; the evidence is re-read on every reopen, so a reopened
--   and re-expired order answers the same way twice.
--
-- WHAT THEY WRITE (and what they deliberately do not)
--   * extend: orders.expires_at only. NOT status, NOT reviewed_by/at (no review happened), NOT
--     reject_reason (history). audit_log: entity 'order', action 'order.extended', metadata
--     {'expires_at': 'extended'} — the field that changed, never the value (a deadline is data;
--     the buyer's page reads the row, not the log).
--   * reopen: orders.status (the restored word) and orders.expires_at (the new hold). NOT
--     reviewed_by/at (the OLD review's history: an order that expired rejected still shows who
--     rejected it and why), NOT reject_reason (same). audit_log: entity 'order', action
--     'order.reopened', metadata status {from: 'expired', to: <restored>} — enum words, the
--     approve/reject precedent.
--   * Neither writes tickets or an email row: nothing was approved, and ORD-06 asks for no mail.
--
-- SECURITY. security definer, set search_path = '', every name qualified, exactly like
--   approve_order and reject_order: the caller is a signed-in organizer, auth.uid() is the whole
--   of their identity, and the function's own checks are the rest. Revoked from public and anon;
--   granted to authenticated only (the organizer's browser client; service_role needs no door —
--   platform admins do not manage holds, by the matrix).
--
-- LOCKS, in the order they are taken (create_order's system order, after the order's own row):
--   the order row first (for no key update — the same row attach_payment_proof, approve_order,
--   reject_order and the expiry job take), then the organization, then the event, then the ticket
--   types in ascending id order (reopen only; extend reads hold_minutes under the event lock and
--   needs no type). No other function takes event-or-type locks after an order lock, so no two
--   doors can wait on each other in opposite orders.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; review.ts writes the map):
--   not authenticated [28000] · not allowed [42501] · order_not_found [P0002]
--   order_not_holding [P0001] · hold_expired [P0001] · order_not_expired [P0001]
--   event_not_on_sale [55000] · sold_out [55000]

-- ---------------------------------------------------------------------------
-- Extend
-- ---------------------------------------------------------------------------

create function public.extend_order_hold(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.order_status;
  v_expires timestamptz;
  v_hold_minutes integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before any lock and any value (the approve/reject precedent).
  select o.event_id, e.org_id into v_event, v_org
    from public.orders o
    join public.events e on e.id = o.event_id
    where o.id = p_order;
  if not found or not private.has_event_role(v_event, array['owner', 'manager', 'payment_reviewer']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The order, locked: the same row attach_payment_proof, the reviews and the expiry job take.
  select o.status, o.expires_at into v_status, v_expires
    from public.orders o
    where o.id = p_order
    for no key update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;
  if not private.has_event_role(v_event, array['owner', 'manager', 'payment_reviewer']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_status not in ('pending_payment', 'proof_submitted', 'rejected') then
    raise exception 'order_not_holding' using errcode = 'P0001';
  end if;
  if v_expires is null or v_expires <= now() then
    raise exception 'hold_expired' using errcode = 'P0001';
  end if;

  -- The event's CURRENT hold_minutes, under the event's lock (no parameter to validate; the
  -- setting is the organizer's own). No stock check: the entries never left committed.
  select e.hold_minutes into v_hold_minutes
    from public.events e
    where e.id = v_event
    for no key update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;

  update public.orders
    set expires_at = now() + make_interval(mins => v_hold_minutes)
    where id = p_order;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'order.extended', 'order', p_order,
          jsonb_build_object('expires_at', 'extended'));

  return jsonb_build_object('id', p_order, 'status', v_status);
end $$;

-- ---------------------------------------------------------------------------
-- Reopen
-- ---------------------------------------------------------------------------

create function public.reopen_expired_order(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.order_status;
  v_event_status public.event_status;
  v_event_ends timestamptz;
  v_line record;
  v_restored public.order_status;
  v_hold_minutes integer;
  v_org_suspended timestamptz;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, exactly like extend_order_hold.
  select o.event_id, e.org_id into v_event, v_org
    from public.orders o
    join public.events e on e.id = o.event_id
    where o.id = p_order;
  if not found or not private.has_event_role(v_event, array['owner', 'manager', 'payment_reviewer']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The order, locked: the same row every hold-touching door takes.
  select o.status into v_status
    from public.orders o
    where o.id = p_order
    for no key update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;
  if not private.has_event_role(v_event, array['owner', 'manager', 'payment_reviewer']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_status is distinct from 'expired' then
    raise exception 'order_not_expired' using errcode = 'P0001';
  end if;

  -- The create_order rules, under the same lock order create_order uses: organization, event,
  -- ticket types in ascending id order. What the expiry may have stolen is what is re-checked
  -- (the header's rule); nothing else is.
  select o.suspended_at into v_org_suspended
    from public.organizations o
    where o.id = v_org
    for no key update;
  if not found or v_org_suspended is not null then
    raise exception 'event_not_on_sale' using errcode = '55000';
  end if;

  select e.status, e.ends_at, e.hold_minutes into v_event_status, v_event_ends, v_hold_minutes
    from public.events e
    where e.id = v_event
    for no key update;
  if not found
     or v_event_status is distinct from 'published'
     or now() >= v_event_ends
  then
    raise exception 'event_not_on_sale' using errcode = '55000';
  end if;

  for v_line in
    select oi.ticket_type_id, oi.quantity
      from public.order_items oi
     where oi.order_id = p_order
     order by oi.ticket_type_id
  loop
    perform 1 from public.ticket_types tt where tt.id = v_line.ticket_type_id for no key update;
    if v_line.quantity > (select tt.quantity from public.ticket_types tt where tt.id = v_line.ticket_type_id)
                       - private.ticket_type_committed(v_line.ticket_type_id) then
      raise exception 'sold_out' using errcode = '55000';
    end if;
  end loop;

  -- The restored status, read from the evidence and never stored (the header's refined rule):
  -- a proof the rejection does not cover means it expired awaiting review.
  if exists (
    select 1
      from public.payment_proofs pp
      join public.orders o on o.id = pp.order_id
     where pp.order_id = p_order
       and pp.uploaded_at > coalesce(o.reviewed_at, '-infinity'::timestamptz)
  ) then
    v_restored := 'proof_submitted';
  else
    v_restored := 'pending_payment';
  end if;

  update public.orders
    set status = v_restored,
        expires_at = now() + make_interval(mins => v_hold_minutes)
    where id = p_order;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'order.reopened', 'order', p_order,
          jsonb_build_object('status', jsonb_build_object('from', 'expired', 'to', v_restored)));

  return jsonb_build_object('id', p_order, 'status', v_restored);
end $$;

-- ---------------------------------------------------------------------------
-- Grants: the signed-in organizer's browser client may call them, nobody else.
-- ---------------------------------------------------------------------------

revoke execute on function public.extend_order_hold(uuid) from public, anon;
grant execute on function public.extend_order_hold(uuid) to authenticated;
revoke execute on function public.reopen_expired_order(uuid) from public, anon;
grant execute on function public.reopen_expired_order(uuid) to authenticated;
