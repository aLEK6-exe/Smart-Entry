-- Smart Entry: order creation and stock reservation (requirements ORD-02, EVT-05, TKT-04, TKT-05;
-- tracker step 2.1).
--
-- WHAT THIS ADDS
--   * public.create_order(p_event, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number,
--     p_items): the one and only way an order comes into being from the buyer side. In ONE transaction,
--     under the ticket type row locks, it re-checks everything the public page checked, counts what is
--     left, writes the order with its lines, and returns what checkout needs next (2.2): the id, the
--     reference, the status, the expiry, the total and the currency. The reservation itself is not a new
--     table: the new order is `pending_payment`, and `private.ticket_type_committed` (written in 1.11
--     exactly for this) already counts its entries as committed (TKT-04). The hold ends when 2.8's job
--     moves the order to `expired`, which stops counting; until then the stock is held, and a `rejected`
--     order still holds its stock (the buyer may pay again before the hold elapses).
--   * The browser gets no new grants of any kind: `anon` and `authenticated` cannot call the function;
--     only `service_role` can, so the secret-key client (src/lib/supabase/secret.ts, this same step) is
--     the only door. The public page (1.14) shows what to buy; this function decides what may be bought.
--
-- THE RULES, in the order they are checked (the first problem is the one reported)
--   * Buyer fields, before anything that touches the database (a bad request never takes a lock).
--     Trimming is btrim(x, E' \t\r\n'), the same as create_event; one-line-ness is the form's job (2.2).
--       name: 1-200 characters after trimming (buyer_name_invalid);
--       email: lower-cased BY THIS FUNCTION (the column demands lower-case), 5-320 characters and the
--         simple shape local@host.tld, one @ and a dot at the end of the last label
--         (buyer_email_invalid);
--       phone: 5-30 characters, digits with spaces and + ( ) - as decoration only, 5-15 digits once the
--         decoration is gone (buyer_phone_invalid); what the organizer dials is the digits;
--       id number: optional; null or empty after trimming means not given, otherwise 1-50 characters
--         after trimming (buyer_id_number_invalid).
--   * p_items: a jsonb array of 1 to 30 objects (30 = TICKET_TYPES_MAX_PER_EVENT), each with EXACTLY the
--     keys `ticket_type_id` (a uuid, either case) and `quantity` (a json number, a plain positive whole
--     number of at most 7 digits; entries/people, D11, never QR codes, and never 1.5 or 1e3 or "3" as a
--     string); anything else is items_invalid. Two lines for the same ticket type are refused as
--     duplicate_ticket_type: the form merges them, and two lines would only double the stock math.
--   * The event, read WITHOUT a lock first (so a closed event answers without waiting on anybody): it
--     must exist, its organization must not be suspended, its status must be exactly `published` (draft
--     cannot be reached, sales_closed, ended and cancelled stopped selling: EVT-02), and now() must be
--     before ends_at. All of these, INCLUDING an unknown event id, answer ONE message,
--     event_not_on_sale, so no event id can be probed through this function. The public page (1.14) may
--     still show a cancelled or finished event; buying is what is closed here.
--   * Locks, then everything again: the organization row, the event row, then the ticket type rows, one
--     by one in id order (for no key update each; the lock order of the whole system so far:
--     organization, event, ticket type, and every create_order takes type ids in ascending order, so
--     two create_order calls can wait on each other but never deadlock). Under the locks the suspension,
--     the status and the end are checked AGAIN (they may have changed while this call waited), and so
--     is the event's max_entries_per_order (EVT-05): the lines' quantities summed must not exceed it
--     (too_many_entries). It counts ENTRIES (people), the same thing the lines count (ORD-21).
--   * Each line, in ticket type id order (so one order always reports the same line first), under its
--     type's row lock:
--       - the type exists, belongs to THIS event, is active, and is not `rrpp_only`
--         (ticket_type_not_available; an unknown or foreign type id answers the same message, and an
--         rrpp_only type is bought only through an RRPP's code, which Phase 4 defines: until then the
--         public list and the link_only link are the only ways in, as 1.12(a) pinned);
--       - the sale window holds now(), counting the start and not the end (starts <= now < ends), read
--         the same way saleWindowState reads it (1.12 decision 3): window_not_open;
--       - quantity >= min_per_order (quantity_below_min) and, when the type has a max_per_order,
--         quantity <= max_per_order (quantity_above_max);
--       - quantity <= quantity - committed, where committed is private.ticket_type_committed: the
--         entries sold or held by orders in pending_payment, proof_submitted, approved or rejected
--         (sold_out). This is the reservation: after the insert the new line is part of committed
--         itself, and the next create_order, waiting on the same row lock, re-reads the sum through the
--         lock and cannot oversell. Remaining stock below min_per_order reads to the buyer as sold out
--         on the page (TKT-05, 1.12(a)); the database just reports the rule that was broken.
--   * The event row lock also serializes checkouts per event. That is deliberate: it makes the status,
--     hold and currency reads atomic against publish, cancel and settings writes, and an order is a
--     few inserts at millisecond scale, not a hot loop.
--   * What is NOT here yet, on purpose: delivery mode and holder names (ORD-19/20: the checkout form,
--     2.2; the lines keep the table defaults 'separate' and '{}'), payment proofs (2.3), RRPP
--     attribution (Phase 4), comp and cash orders (ORD-11, 2.9), CAPTCHA and open-order limits
--     (ORD-13, 2.9), the event-wide capacity (EVT-08, a Should; its check must take these same locks
--     when it comes), and the hold-expiry job (ORD-06, 2.8). No audit entry and no email row either:
--     the buyer is anonymous (actor_id would be null, and the audit log is for the organizer's own
--     moves, 2.5 onwards), and the first email of an order's life is 2.2's business.
--
-- THE REFERENCE (ORD-02: short, unique per event, and shown to the buyer to include in the transfer)
--   8 characters from a 32-symbol alphabet with the lookalikes left out (no I, L, O and no 0: the buyer
--   reads it aloud over a counter), 23 letters plus the digits 1-9: 32^8 is about 1.1e12 per event, one
--   byte per character with `get_byte(...) & 31`, so every symbol is equally likely. The unique
--   (event_id, reference) index is the referee: a collision is caught and a new reference is tried, five
--   times, and reference_collision is left for the case that will not happen. No reference is ever
--   accepted from outside: a caller could only resend one this function gave, and it belongs to an
--   order that already exists.
--
-- WHAT IT WRITES AND RETURNS
--   orders: event_id, the reference, the buyer fields (cleaned above; the id number as null when
--     empty), status 'pending_payment', source 'buyer', total_minor (the sum of unit_price_minor x
--     quantity, with the price COPIED from the type under its lock, so a later price change can never
--     rewrite an order: TKT-04), currency (the event's, locked since 1.10), and expires_at =
--     now() + hold_minutes (EVT-05, ORD-06: for that long the stock is held; the setting is read under
--     the event lock so a change cannot slip in between). order_items: one row per line, unit_price_minor
--     copied from the locked type, delivery_mode and holder_names at their defaults. Returns one jsonb:
--     {id, event_id, reference, status, expires_at, total_minor, currency} — the fields 2.2 shows or
--     keeps, and nothing else.
--
-- SECURITY. security definer, set search_path = '', every name qualified, exactly like the 1.x
--   functions. But this one is not for a signed-in organizer: there is no auth.uid() to check, the
--   caller IS the server (service_role, the secret-key client of this step), and the function's own
--   checks are the whole of its authority. Revoked from public, anon and authenticated; granted to
--   service_role only.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; 2.2 writes the map):
--   buyer_name_invalid, buyer_email_invalid, buyer_phone_invalid, buyer_id_number_invalid [22023]
--   items_invalid, duplicate_ticket_type, too_many_entries, quantity_below_min, quantity_above_max [22023]
--   event_not_on_sale, ticket_type_not_available, window_not_open, sold_out [55000]
--   reference_collision [23505]

create function public.create_order(
  p_event uuid,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  -- 32 symbols, no lookalikes: the 23 letters that are not I, L or O, and the digits 1-9 (no 0).
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ123456789';
  c_reference_len constant int := 8;

  v_name text := btrim(p_buyer_name, E' \t\r\n');
  v_email text := lower(btrim(p_buyer_email, E' \t\r\n'));
  v_phone text := btrim(p_buyer_phone, E' \t\r\n');
  v_phone_digits text;
  v_id_number text := nullif(btrim(p_buyer_id_number, E' \t\r\n'), '');
  v_elem jsonb;
  v_elem_count int;
  v_line_type_text text;
  v_line_qty text;
  v_ids uuid[] := '{}';
  v_qtys bigint[] := '{}';
  v_line record;
  v_type public.ticket_types%rowtype;
  v_committed bigint;
  v_total bigint := 0;
  v_reference text;
  v_bytes bytea;
  v_i int;
  v_id uuid;
  v_expires timestamptz;
  v_try int;
  v_inserted boolean := false;
  v_org uuid;
  v_status public.event_status;
  v_org_locked public.organizations%rowtype;
  v_locked public.events%rowtype;
begin
  -- Buyer fields first: nothing here reads the database, so a bad request never takes a lock.
  if v_name is null or v_name = '' or length(v_name) > 200 then
    raise exception 'buyer_name_invalid' using errcode = '22023';
  end if;
  if v_email is null or v_email = ''
     or length(v_email) not between 5 and 320
     or v_email !~ '^[a-z0-9][a-z0-9._%+-]*@[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$'
  then
    raise exception 'buyer_email_invalid' using errcode = '22023';
  end if;
  -- The phone is judged on its digits: the decoration (spaces, dashes, parentheses, one leading +)
  -- never decides, the digits are what the organizer dials.
  v_phone_digits := regexp_replace(translate(v_phone, ' ()-', ''), '^\+', '');
  if v_phone is null or v_phone = ''
     or length(v_phone) not between 5 and 30
     or v_phone_digits !~ '^[0-9]{5,15}$'
  then
    raise exception 'buyer_phone_invalid' using errcode = '22023';
  end if;
  if v_id_number is not null and length(v_id_number) > 50 then
    raise exception 'buyer_id_number_invalid' using errcode = '22023';
  end if;

  -- The lines: one to thirty objects with exactly a ticket type and a whole positive number of entries.
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'items_invalid' using errcode = '22023';
  end if;
  v_elem_count := jsonb_array_length(p_items);
  if v_elem_count not between 1 and 30 then
    raise exception 'items_invalid' using errcode = '22023';
  end if;

  for v_elem in select e.value from jsonb_array_elements(p_items) as e(value) loop
    if jsonb_typeof(v_elem) is distinct from 'object'
       or not (v_elem ? 'ticket_type_id' and v_elem ? 'quantity')
       or (select count(*) from jsonb_object_keys(v_elem) k) <> 2
    then
      raise exception 'items_invalid' using errcode = '22023';
    end if;
    if jsonb_typeof(v_elem -> 'quantity') is distinct from 'number'
       or jsonb_typeof(v_elem -> 'ticket_type_id') is distinct from 'string'
    then
      raise exception 'items_invalid' using errcode = '22023';
    end if;
    v_line_qty := v_elem ->> 'quantity';
    -- A plain positive whole number of at most 7 digits: never "1.5", "1e3", "0", "-1", "3" as a string,
    -- never something that could overflow a bigint or a stock.
    if v_line_qty !~ '^[0-9]{1,7}$' or v_line_qty::bigint <= 0 then
      raise exception 'items_invalid' using errcode = '22023';
    end if;
    v_line_type_text := lower(v_elem ->> 'ticket_type_id');
    if v_line_type_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'items_invalid' using errcode = '22023';
    end if;
    -- Two lines for one type would double the stock math; the form merges them.
    if v_line_type_text::uuid = any (v_ids) then
      raise exception 'duplicate_ticket_type' using errcode = '22023';
    end if;
    v_ids := v_ids || (v_line_type_text::uuid);
    v_qtys := v_qtys || (v_line_qty::bigint);
  end loop;

  -- The event, read without a lock: a closed, finished or unknown event answers before anybody waits.
  -- One message for all of it, so ids cannot be probed.
  select e.org_id, e.status into v_org, v_status
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.id = p_event
    and e.status = 'published'
    and now() < e.ends_at
    and o.suspended_at is null;
  if not found then
    raise exception 'event_not_on_sale' using errcode = '55000';
  end if;

  -- Locks, in the system's order: organization, then event, then ticket types in ascending id order.
  -- Everything the fail-fast pass checked is checked again under the locks, because it may have
  -- changed while this call waited.
  select * into v_org_locked from public.organizations o where o.id = v_org for no key update;
  if not found or v_org_locked.suspended_at is not null then
    raise exception 'event_not_on_sale' using errcode = '55000';
  end if;

  select * into v_locked from public.events e where e.id = p_event for no key update;
  if not found
     or v_locked.org_id is distinct from v_org
     or v_locked.status is distinct from 'published'
     or now() >= v_locked.ends_at
  then
    raise exception 'event_not_on_sale' using errcode = '55000';
  end if;

  -- EVT-05: one order never carries more entries (people, not QR codes) than the event allows.
  if (select sum(u.qty) from unnest(v_qtys) as u(qty)) > v_locked.max_entries_per_order then
    raise exception 'too_many_entries' using errcode = '22023';
  end if;

  -- The ticket type rows, one by one in ascending id order: every create_order takes them in the same
  -- order, so two of them can wait on each other but never deadlock. An unknown id locks nothing; the
  -- per-line check below is the one that answers it.
  for v_line in select u.id from unnest(v_ids) as u(id) order by u.id loop
    perform 1 from public.ticket_types tt where tt.id = v_line.id for no key update;
  end loop;

  -- Each line, under its type's lock, in the same ascending id order.
  for v_line in select u.id, u.qty from unnest(v_ids, v_qtys) as u(id, qty) order by u.id loop
    select * into v_type from public.ticket_types tt where tt.id = v_line.id;
    if not found
       or v_type.event_id is distinct from p_event
       or not v_type.is_active
       or v_type.visibility = 'rrpp_only'
    then
      raise exception 'ticket_type_not_available' using errcode = '55000';
    end if;
    if (v_type.sale_starts_at is not null and v_type.sale_starts_at > now())
       or (v_type.sale_ends_at is not null and v_type.sale_ends_at <= now())
    then
      raise exception 'window_not_open' using errcode = '55000';
    end if;
    if v_line.qty < v_type.min_per_order then
      raise exception 'quantity_below_min' using errcode = '22023';
    end if;
    if v_type.max_per_order is not null and v_line.qty > v_type.max_per_order then
      raise exception 'quantity_above_max' using errcode = '22023';
    end if;
    v_committed := private.ticket_type_committed(v_type.id);
    if v_line.qty > v_type.quantity - v_committed then
      raise exception 'sold_out' using errcode = '55000';
    end if;
    -- The price is read under the lock and copied (TKT-04); the line's entries become part of committed
    -- the moment the order below is visible to the next caller.
    v_total := v_total + v_line.qty * v_type.price_minor;
  end loop;

  -- The reference, and the order. A collision on (event_id, reference) is caught and tried again with
  -- a new reference, five times.
  v_id := gen_random_uuid();
  v_expires := now() + make_interval(mins => v_locked.hold_minutes);
  <<make_reference>>
  for v_try in 1..5 loop
    v_reference := '';
    v_bytes := extensions.gen_random_bytes(c_reference_len);
    for v_i in 0..c_reference_len - 1 loop
      v_reference := v_reference || substr(c_alphabet, (get_byte(v_bytes, v_i) & 31) + 1, 1);
    end loop;
    begin
      insert into public.orders (
        id, event_id, reference, buyer_name, buyer_email, buyer_phone, buyer_id_number,
        status, source, total_minor, currency, expires_at
      ) values (
        v_id, p_event, v_reference, v_name, v_email, v_phone, v_id_number,
        'pending_payment', 'buyer', v_total, v_locked.currency, v_expires
      );
      v_inserted := true;
      exit make_reference;
    exception
      when unique_violation then
        -- The reference is taken in this event; try another (see the header).
    end;
  end loop;
  if not v_inserted then
    raise exception 'reference_collision' using errcode = '23505';
  end if;

  insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor)
  select v_id, p_event, u.id, u.qty, tt.price_minor
  from unnest(v_ids, v_qtys) as u(id, qty)
  join public.ticket_types tt on tt.id = u.id;

  return jsonb_build_object(
    'id', v_id,
    'event_id', p_event,
    'reference', v_reference,
    'status', 'pending_payment',
    'expires_at', v_expires,
    'total_minor', v_total,
    'currency', v_locked.currency
  );
end $$;

revoke execute on function public.create_order(uuid, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_order(uuid, text, text, text, text, jsonb) to service_role;
