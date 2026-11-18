-- Smart Entry: reviewing a buyer's payment (requirements ORD-08 with ORD-10's reason and ORD-14's
-- dashboard half; tracker step 2.5, together with src/lib/review.ts, the review-queue page and the
-- approve/reject actions).
--
-- WHAT THIS ADDS
--   * public.approve_order(p_order) and public.reject_order(p_order, p_reason), each returning one
--     jsonb {id, status}: the one and only way an order leaves `proof_submitted` by the organizer's
--     hand. In ONE transaction, under the order's row lock (the same row attach_payment_proof and
--     2.8's expiry job take), each re-checks the caller's role and the order's aliveness, writes
--     the status, the reviewed_by/at pair (the columns schema v0 left waiting for this step) and
--     the audit entry, and returns what the action needs and nothing else.
--   * private.clean_multi_line(p_text): the SQL twin of cleanMultiLine in src/lib/org-settings.ts
--     (written for the bank notes, reused by the rejection reason here — the same shape: each line
--     cleaned by the existing private.clean_one_line, line endings normalized, at most one blank
--     line in a row, trimmed). The reason is cleaned by the DATABASE, never trusting the action's
--     word, and the CLEANED text is what is stored.
--
-- THE RULES, in the order they are checked (the first problem is the one reported; the list is the
-- one src/lib/review.ts maps, review-orders-sql.test.ts pins the drift):
--   * not authenticated [28000]: no signed-in user in the request (an expired session arrives as
--     anon and fails the grant before it reaches the function).
--   * not allowed [42501]: the caller is not an owner, manager or payment_reviewer of the order's
--     event — the matrix's approve/reject row exactly. The order is read here, through this definer
--     function, so an UNKNOWN order and a foreign one both answer "not allowed" and no id can be
--     probed. Platform admins keep going through the server (the same rule as every definer
--     function here); has_event_role refuses removed members and suspended organizations itself.
--   * order_not_found [P0002]: the row vanished between the first read and the lock — cannot happen
--     from the app (orders are never deleted), kept so the function is honest on its own.
--   * not allowed again, under the lock (a removal or a suspension may have committed meanwhile).
--   * order_not_reviewable [P0001]: the status is not `proof_submitted` — exactly
--     REVIEWABLE_STATUSES in review.ts. pending_payment has no proof to judge yet, rejected means
--     the buyer has not sent a new one since, and approved/expired/voided are closed. Authority
--     outranks the status, the status outranks the reason.
--   * hold_expired [P0001]: expires_at has elapsed — the same refusal attach_payment_proof makes,
--     so the queue, the proof RPC and the review cannot disagree about an order the buyer's page
--     still counts down; a null expires_at fails the same way (cannot happen from the app, but an
--     order that was never given a deadline is not one to spend tickets on).
--   * reason_invalid [22023], reject only: the reason, after the database's own cleaning, is empty
--     or over 500 characters (the same limit the bank notes' own fields use, counted in characters
--     the way Postgres's length() and the app's charLength both count them). NEVER CUT SHORT. The
--     reason is REQUIRED (ORD-10: the buyer is told why; an empty reason is a silent rejection).
--
-- WHAT THEY WRITE (and what they deliberately do not)
--   * orders: status 'approved' / 'rejected'; reject_reason — CLEARED on approve (an order that was
--     rejected, re-uploaded and then approved must not carry the stale reason under an approved
--     badge), OVERWRITTEN with the cleaned reason on reject (a re-submitted order may still hold the
--     previous rejection's reason; the new one replaces it); reviewed_by / reviewed_at (schema v0's
--     columns, on delete set null, so the history survives a removed account).
--   * NOT expires_at: both functions leave the deadline alone, as history for the buyer's page. The
--     expiry partial index (orders_expiry_idx, status in pending_payment/rejected) keeps covering
--     every rejected order on purpose — a rejected order HOLDS ITS STOCK until the hold elapses
--     (the attach_payment_proof rule), and 2.8's job is what releases it; an approved order leaves
--     the index by its status alone.
--   * NOT tickets and NOT an email row: 2.6's issuance hooks into approve_order (one door, not a
--     second function), 2.7's e-mails ride the same approval, and neither exists yet.
--   * audit_log: entity 'order', entity_id the order, org_id and event_id from the order's own
--     event, actor the reviewer, action 'order.approved' / 'order.rejected' (the dotted
--     entity.action form every audit action here uses). Metadata records WHICH FIELDS CHANGED,
--     never the values: status {from, to} (enum words, not data), reject_reason 'set' on reject
--     and 'cleared' on approve when a reason was actually cleared — the reason's words live on the
--     order row, where the buyer's page reads them, not in the log.
--
-- SECURITY. security definer, set search_path = '', every name qualified, exactly like
--   update_event and the lifecycle functions: the caller is a signed-in organizer, auth.uid() is
--   the whole of their identity, and the function's own checks are the rest. Revoked from public
--   and anon; granted to authenticated only (the browser client the organizer's actions use;
--   service_role needs no door here — platform admins do not review payments, by the matrix).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; review.ts writes the map):
--   not authenticated [28000] · not allowed [42501] · order_not_found [P0002]
--   order_not_reviewable [P0001] · hold_expired [P0001] · reason_invalid [22023]

-- ---------------------------------------------------------------------------
-- The reason's cleaner (the SQL twin of cleanMultiLine; the app's cleanRejectReason runs it in
-- spirit, this runs it for real before the length is counted and the value stored).
-- ---------------------------------------------------------------------------

create function private.clean_multi_line(p_text text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_text is null then ''
    else regexp_replace(
           regexp_replace(
             coalesce(
               (select string_agg(private.clean_one_line(line), E'\n')
                  from unnest(string_to_array(regexp_replace(p_text, E'\r\n?', E'\n', 'g'), E'\n')) as line),
               ''),
             E'\n{3,}', E'\n\n', 'g'),
           E'^\n+|\n+$', '', 'g')
  end
$$;

-- ---------------------------------------------------------------------------
-- Approve
-- ---------------------------------------------------------------------------

create function public.approve_order(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.order_status;
  v_expires timestamptz;
  v_reason text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before any lock and any value (see the header).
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

  update public.orders
    set status = 'approved', reject_reason = null, reviewed_by = v_user, reviewed_at = now()
    where id = p_order;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'order.approved', 'order', p_order,
          jsonb_build_object('status', jsonb_build_object('from', 'proof_submitted', 'to', 'approved'))
          || (case when v_reason is null
              then '{}'::jsonb
              else jsonb_build_object('reject_reason', 'cleared') end));

  return jsonb_build_object('id', p_order, 'status', 'approved');
end $$;

-- ---------------------------------------------------------------------------
-- Reject
-- ---------------------------------------------------------------------------

create function public.reject_order(p_order uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_event uuid;
  v_org uuid;
  v_status public.order_status;
  v_expires timestamptz;
  v_reason text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, exactly like approve_order.
  select o.event_id, e.org_id into v_event, v_org
    from public.orders o
    join public.events e on e.id = o.event_id
    where o.id = p_order;
  if not found or not private.has_event_role(v_event, array['owner', 'manager', 'payment_reviewer']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The order, locked: the same row attach_payment_proof and 2.8's expiry job take.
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
  if v_status <> 'proof_submitted' then
    raise exception 'order_not_reviewable' using errcode = 'P0001';
  end if;
  if v_expires is null or v_expires <= now() then
    raise exception 'hold_expired' using errcode = 'P0001';
  end if;

  -- The reason, last of the rules (authority and the order's state outrank it): cleaned by the
  -- database, counted in characters, refused whole and never cut short. What is stored below is
  -- this cleaned text, not what the action sent.
  v_reason := private.clean_multi_line(p_reason);
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'reason_invalid' using errcode = '22023';
  end if;

  update public.orders
    set status = 'rejected', reject_reason = v_reason, reviewed_by = v_user, reviewed_at = now()
    where id = p_order;

  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, v_event, 'order.rejected', 'order', p_order,
          jsonb_build_object('status', jsonb_build_object('from', 'proof_submitted', 'to', 'rejected'),
                             'reject_reason', 'set'));

  return jsonb_build_object('id', p_order, 'status', 'rejected');
end $$;

-- ---------------------------------------------------------------------------
-- Grants: the signed-in organizer's browser client may call them, nobody else.
-- ---------------------------------------------------------------------------

revoke execute on function public.approve_order(uuid) from public, anon;
grant execute on function public.approve_order(uuid) to authenticated;
revoke execute on function public.reject_order(uuid, text) from public, anon;
grant execute on function public.reject_order(uuid, text) to authenticated;
