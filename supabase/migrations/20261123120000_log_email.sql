-- Smart Entry: the delivery log's write door and the organizer e-mail list (requirements DLV-04,
-- ORD-10/ORD-14's e-mail halves, DLV-03's cooldown; tracker step 2.7, together with
-- src/lib/email-log.ts and src/lib/mail/tickets-email.ts).
--
-- WHAT THIS ADDS
--   * public.log_email(p_event, p_order, p_type, p_status, p_provider_id, p_error): the one and
--     only way the app writes public.email_log (schema v0 created the table — event_id, order_id,
--     type, provider_id, status, error — and its read policy: owner, manager, admin; this step
--     gives it its writer). The caller IS the server (service_role, the secret-key client of 2.1),
--     exactly like attach_payment_proof: there is no auth.uid() to check, and the function's own
--     checks are the whole of its authority. Revoked from public, anon and authenticated; granted
--     to service_role only — the browser never writes the log, and never could (no INSERT policy
--     exists), but without this door every future server path would invent its own shape.
--   * public.list_organizer_emails(p_event): the e-mail addresses of the event's organization's
--     active owners and managers, read from auth.users the way list_team_members does (the
--     browser cannot read auth.users; PostgREST does not expose it at all). Service_role ONLY:
--     the address list is PII, and no page needs it — the proof-notice e-mail (ORD-14) is its one
--     caller. Owners first, then managers, then alphabetical; at most 10, so a fat team cannot
--     turn one proof into a mail storm. An unknown event answers an empty list, not an error:
--     the caller passes the id it just read from the order row, and a quiet empty answer is the
--     honest degrade, the same shape update_organization's "not allowed" teaches.
--   * email_log becomes APPEND-ONLY, the same trigger the audit log has had since schema v0: a
--     delivery that never happened is a lie nobody can erase, and a delivery that did happen
--     must stay written even when the provider later says it bounced (the webhook — a later
--     door — will RE-READ the row's provider_id, never rewrite the row; when it needs its own
--     voice it writes its own row).
--
-- THE RULES, in the order they are checked (the first problem is the one reported;
-- email-log-sql.test.ts pins the list, message for message with SQLSTATEs):
--   * The words, before anything that touches the database: the type must be one of the four this
--     product sends — 'tickets' (DLV-01/03), 'order_links' (DLV-03), 'rejection' (ORD-10),
--     'proof_notice' (ORD-14) — and the status one of the three a synchronous send ends in —
--     'sent', 'failed', 'skipped' (type_invalid / status_invalid [22023]). 'bounced' and
--     'complained' are NOT words this door accepts yet: they arrive with DLV-04's webhook, a
--     later step, and the column is text on purpose so they can land.
--   * provider_id: null or 1..200 characters after btrim, stored trimmed (provider_id_invalid
--     [22023]; Resend's ids are short, the dev door sends none).
--   * error: null or 1..500 characters after btrim, stored trimmed (error_invalid [22023]). THE
--     BUYER'S ADDRESS NEVER GOES IN THIS TEXT — the log is append-only, and an address written
--     there could never be erased; the callers (tickets-email.ts) carry that rule and this
--     header pins it. Length is counted with length(), code points, the same way every limit in
--     this product counts.
--   * The ids, last (they read rows): p_order, when given, must exist (order_not_found [P0002],
--     unreachable from the app — orders are never deleted — kept so the function is honest on
--     its own), and p_event must then be null or exactly the order's own event (event_mismatch
--     [22023], so a log row can never point an order at another event's team). p_order null with
--     p_event given: the event must exist (event_not_found [P0002]). Nulls stay null; the event
--     is filled from the order when only the order is given.
--
-- WHAT IT WRITES AND RETURNS
--   * email_log: one row. NO audit_log entry: the e-mail log IS the trail for e-mail, the way
--     audit_log is for people and money — two trails, one shape (append-only), no duplication.
--   * Returns one jsonb: {id} — the new row's id, nothing else.
--
-- SECURITY. security definer, set search_path = '', every name qualified, exactly like
--   attach_payment_proof: the caller is the server; there is no auth.uid() to check. The log
--   read policy of schema v0 stands unchanged (owner, manager, admin read; the payment_reviewer
--   reads the queue but not the log, the same line the audit log draws — decision 2).
--
-- Error messages (SQLSTATE in brackets; the senders swallow these into their own 'failed'
--   outcome, no buyer ever reads one):
--   type_invalid, status_invalid, provider_id_invalid, error_invalid, event_mismatch [22023]
--   order_not_found, event_not_found [P0002]

create trigger email_log_no_change before update or delete on public.email_log
  for each row execute function private.forbid_change();
create trigger email_log_no_truncate before truncate on public.email_log
  for each statement execute function private.forbid_change();

create function public.log_email(
  p_event uuid,
  p_order uuid,
  p_type text,
  p_status text,
  p_provider_id text,
  p_error text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_order_event uuid;
begin
  -- The words first: nothing here reads the database, so a bad request never takes a lock.
  if p_type is null or p_type not in ('tickets', 'order_links', 'rejection', 'proof_notice') then
    raise exception 'type_invalid' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('sent', 'failed', 'skipped') then
    raise exception 'status_invalid' using errcode = '22023';
  end if;
  if p_provider_id is not null and (length(btrim(p_provider_id)) not between 1 and 200) then
    raise exception 'provider_id_invalid' using errcode = '22023';
  end if;
  if p_error is not null and (length(btrim(p_error)) not between 1 and 500) then
    raise exception 'error_invalid' using errcode = '22023';
  end if;

  -- The ids, last. A null p_order is a send that belongs to no one order (allowed, unused by
  -- the app today); a given p_order must exist, and a given p_event must be its own.
  if p_order is not null then
    select o.event_id into v_order_event from public.orders o where o.id = p_order;
    if not found then
      raise exception 'order_not_found' using errcode = 'P0002';
    end if;
    if p_event is not null and p_event <> v_order_event then
      raise exception 'event_mismatch' using errcode = '22023';
    end if;
  elsif p_event is not null then
    if not exists (select 1 from public.events e where e.id = p_event) then
      raise exception 'event_not_found' using errcode = 'P0002';
    end if;
  end if;

  v_id := gen_random_uuid();
  insert into public.email_log (id, event_id, order_id, type, status, provider_id, error)
  values (
    v_id,
    coalesce(p_event, v_order_event),
    p_order,
    p_type,
    p_status,
    case when p_provider_id is null then null else btrim(p_provider_id) end,
    case when p_error is null then null else btrim(p_error) end
  );

  return jsonb_build_object('id', v_id);
end $$;

revoke execute on function public.log_email(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.log_email(uuid, uuid, text, text, text, text) to service_role;

-- The proof-notice recipients (ORD-14): active owners and managers of the event's organization,
-- their addresses read from auth.users (PostgREST cannot), at most 10, owners first. Service_role
-- only — no page ever shows this list; the e-mail is its only reader.
create function public.list_organizer_emails(p_event uuid)
returns table (email text)
language sql security definer set search_path = '' as $$
  select u.email
  from public.memberships m
  join public.events e on e.id = p_event and e.org_id = m.org_id
  join auth.users u on u.id = m.user_id
  where m.active
    and m.role in ('owner', 'manager')
    and u.email is not null
  order by (case m.role when 'owner' then 0 else 1 end), u.email
  limit 10;
$$;

revoke execute on function public.list_organizer_emails(uuid) from public, anon, authenticated;
grant execute on function public.list_organizer_emails(uuid) to service_role;
