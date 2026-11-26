-- Staff cash orders are approved in the same transaction as creation. Bind the selected
-- promoter before that approval so it uses the same commission snapshot as referred checkout.
create function public.create_comp_cash_order(
  p_event uuid,
  p_source public.order_source,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_kid smallint,
  p_rrpp_membership uuid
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

  if p_rrpp_membership is not null and (
    p_source <> 'cash' or not exists (
      select 1 from public.memberships m
      where m.id = p_rrpp_membership and m.org_id = v_org and m.role = 'rrpp' and m.active
    )
  ) then
    raise exception 'rrpp_not_available' using errcode = '22023';
  end if;

  -- Every buying rule, verbatim, in this transaction: the fields, the items and their
  -- structure, the event on sale, the cap, the per-type locks, the stock, the copied prices,
  -- the reference. The order is born pending_payment with a hold; the amendment below is the
  -- same transaction, so the intermediate state is invisible. The call goes to the CORE with
  -- the open-order limits OFF (Part 1's pinned constraint: the caller is authenticated and
  -- named in the audit log) and no address (there is no buyer IP to name).
  v_result := private.create_order_core(
    p_event, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number, p_items,
    null, false
  );
  v_id := (v_result ->> 'id')::uuid;

  -- The approval half, the same writes approve_order makes on a proofless order: the status,
  -- the review record, and no hold to keep (the job's set never sees an approved order).
  update public.orders
    set status = 'approved',
        source = p_source,
        rrpp_membership_id = p_rrpp_membership,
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
          || jsonb_build_object('tickets_issued', v_tickets)
          || case when p_rrpp_membership is null then '{}'::jsonb
                  else jsonb_build_object('rrpp_membership_id', p_rrpp_membership) end);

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


revoke execute on function public.create_comp_cash_order(
  uuid, public.order_source, text, text, text, text, jsonb, smallint, uuid
) from public, anon;
grant execute on function public.create_comp_cash_order(
  uuid, public.order_source, text, text, text, text, jsonb, smallint, uuid
) to authenticated;

-- Preserve the original call shape for clients without a cash attribution.
create or replace function public.create_comp_cash_order(
  p_event uuid,
  p_source public.order_source,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_kid smallint
) returns jsonb
language sql security definer set search_path = '' as $$
  select public.create_comp_cash_order(
    p_event, p_source, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number,
    p_items, p_kid, null::uuid
  );
$$;
