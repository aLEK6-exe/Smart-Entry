-- Smart Entry: the void door (requirements ORD-12; tracker step 2.9, Part 2).
--
-- WHAT THIS ADDS
--   * public.void_order(p_order, p_reason): the one and only way an APPROVED order and its
--     tickets are revoked. The organizer presses once, the order dies and every ticket it
--     issued dies with it: the tickets simply stop working (a buyer notice is a Should nobody
--     has written down, and 6.3's terms will say voids exist). This door closes 2.5's open
--     note about cancelled events: a cancelled event's PENDING orders are nobody's hand-void —
--     they expire through 2.8's job when their holds elapse (no tickets were issued, nothing
--     to revoke, the stock releases itself); its APPROVED orders are voided by hand through
--     this same door. The door reads NO event status, exactly like the reviews (decision 0 of
--     2.5, replayed): an approved order on a cancelled, closed or ended event is voidable,
--     because revoking what the organizer once granted is the organizer's judgment.
--
-- THE RULES, in the order they are checked (the first problem is the one reported; the list is
-- the one Part 4's error map will mirror, the drift pinner will pin):
--   * not authenticated [28000]: no signed-in user in the request. The server keeps its
--     service_role reach through Supabase's DEFAULT PRIVILEGES (the Part 1 discovery) and is
--     refused here, inside, by this very check — a service_role call carries no organizer.
--   * not allowed [42501]: the caller is not an owner or manager of the order's event — the
--     matrix's own row. The payment_reviewer who may APPROVE may not un-approve; door staff,
--     RRPP and platform admin are out too. The order is read here WITHOUT a lock, through
--     this definer function, so an UNKNOWN order and a foreign one both answer "not allowed"
--     and no id can be probed (the probe rule every order door shares).
--   * order_not_found [P0002]: the row vanished between the first read and the lock — cannot
--     happen from the app (orders are never deleted), kept so the function is honest on its
--     own.
--   * not allowed again, under the lock (a removal or a suspension may have committed
--     meanwhile).
--   * order_not_voidable [P0001]: the status is not exactly 'approved'. pending_payment,
--     proof_submitted, rejected and expired orders have live holds and no tickets — they
--     belong to their own doors — and a VOIDED order answers the same word too, so a double
--     press is honest: the second call reports the state the first one wrote, never a lie,
--     never a second write.
--   * reason_invalid [22023], LAST of the rules (authority and the order's state outrank it,
--     exactly where reject_order's reason rule sits): only when a reason was GIVEN, over 500
--     characters after private.clean_multi_line, counted in code points the way Postgres's
--     length() counts them. NEVER CUT SHORT. The reason is OPTIONAL (ORD-12 asks for none, so
--     none is demanded), and the one branch deliberately NOT copied from reject_order is the
--     empty-refuses one: a reason that cleans to empty is an empty optional field — no
--     reason, never a refusal.
--
-- WHAT IT WRITES (and what it deliberately does not)
--   * orders.status → 'voided' (updated_at via the trigger). NOTHING ELSE on the order: the
--     stock releases itself, because 'voided' is outside private.ticket_type_committed's set
--     (pending_payment, proof_submitted, approved, rejected) — no release code to write.
--   * EVERY ticket of the order: status 'voided', voided_at = now(), void_reason = the
--     cleaned reason or NULL. THE REVOCATION LIST IS tickets.status, nothing new to build:
--     3.4's sync reads it. entries_used and the scan history are untouched (ORD-12: entries
--     already admitted stay in the history — the scanner's business, 3.3); a partly-used
--     group pass keeps what it used and dies with the rest.
--   * NOT reviewed_by / reviewed_at, NOT reject_reason: the approval's history is the
--     approval's. A void is not a review, and the organizer who approved keeps their name on
--     it; the void's own name is in the audit row below.
--   * NOT expires_at (history for the buyer's page, the hold-doors precedent).
--   * NO email row: ORD-12 asks for none.
--   * audit_log: entity 'order', action 'order.voided' (entity.action is the log's one
--     vocabulary), metadata {status: {from: 'approved', to: 'voided'}, tickets_voided,
--     reason: 'set'|'unset'} — the transition key every status-changing row carries (Part
--     1's discovery, because the log has one shape), the count of tickets revoked, and
--     whether a reason was written. NEVER the reason's text: the words live on the tickets'
--     void_reason, where the ticket page reads them, not in the log.
--
-- THE RETURN: {id, status, tickets_voided} — the id the queue knows, the status 'voided' the
--   action's copy reads, and the count so it can say what happened without a second query.
--
-- SECURITY. security definer, set search_path = '', every name qualified, exactly like
--   approve_order and the hold doors: the caller is a signed-in organizer, auth.uid() is the
--   whole of their identity, and the function's own checks are the rest. Revoked from public
--   and anon; granted to authenticated only (the organizer's browser client, Part 4's
--   action; service_role needs no door — platform admins do not void orders, by the matrix,
--   and the auth.uid() guard refuses them anyway if they try through the server).
--
-- LOCKS: the order's row only (for no key update — the same row attach_payment_proof, the
--   reviews, the hold doors and the expiry job take). No event or type locks: the door
--   re-checks no buying rule, re-reads no setting and re-counts no stock, so it needs no
--   other row, and no two doors can wait on each other.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; Part 4 writes the map):
--   not authenticated [28000] · not allowed [42501] · order_not_found [P0002]
--   order_not_voidable [P0001] · reason_invalid [22023]

-- ---------------------------------------------------------------------------
-- The void door
-- ---------------------------------------------------------------------------

create function public.void_order(p_order uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.order_status;
  v_reason text;
  v_tickets int;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before any lock and any value (the approve/reject/hold precedent). The
  -- order is read WITHOUT a lock, so an unknown and a foreign id both answer "not allowed"
  -- and nothing can be probed.
  select o.event_id, e.org_id into v_event, v_org
    from public.orders o
    join public.events e on e.id = o.event_id
    where o.id = p_order;
  if not found or not private.has_event_role(v_event, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The order, locked: the same row attach_payment_proof, the reviews, the hold doors and the
  -- expiry job take.
  select o.status into v_status
    from public.orders o
    where o.id = p_order
    for no key update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;
  if not private.has_event_role(v_event, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_status is distinct from 'approved' then
    raise exception 'order_not_voidable' using errcode = 'P0001';
  end if;

  -- The reason, last of the rules (authority and the order's state outrank it). OPTIONAL:
  -- none is demanded, and a reason that cleans to empty is no reason (an empty optional
  -- field), never a refusal — the one branch not copied from reject_order, where the reason
  -- is required. What is refused, whole and never cut short, is a real reason over 500
  -- characters, counted in code points. What is stored below is the cleaned text.
  if p_reason is not null then
    v_reason := nullif(private.clean_multi_line(p_reason), '');
    if v_reason is not null and length(v_reason) > 500 then
      raise exception 'reason_invalid' using errcode = '22023';
    end if;
  end if;

  -- The order dies; the stock releases itself ('voided' is outside the committed set).
  update public.orders
    set status = 'voided'
    where id = p_order;

  -- Every ticket dies with it: the revocation list is tickets.status. entries_used and the
  -- scan history are deliberately not touched (ORD-12).
  update public.tickets
    set status = 'voided',
        voided_at = now(),
        void_reason = v_reason
    where order_id = p_order;
  get diagnostics v_tickets = row_count;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'order.voided', 'order', p_order,
          jsonb_build_object('status', jsonb_build_object('from', 'approved', 'to', 'voided'))
          || jsonb_build_object('tickets_voided', v_tickets)
          || jsonb_build_object('reason', case when v_reason is null then 'unset' else 'set' end));

  return jsonb_build_object('id', p_order, 'status', 'voided', 'tickets_voided', v_tickets);
end $$;

-- ---------------------------------------------------------------------------
-- Grants: the signed-in organizer's browser client may call it, nobody else.
-- ---------------------------------------------------------------------------

revoke execute on function public.void_order(uuid, text) from public, anon;
grant execute on function public.void_order(uuid, text) to authenticated;
