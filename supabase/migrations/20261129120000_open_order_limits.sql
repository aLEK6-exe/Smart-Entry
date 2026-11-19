-- Smart Entry: the open-order limits (requirements ORD-13; tracker step 2.9, Part 3).
--
-- WHAT THIS ADDS
--   * orders.buyer_ip inet NULL: stored with the order when the caller gives one — a privacy
--     fact 6.3's terms must mention, kept because the per-IP count needs the history.
--   * orders_open_buyer_ip_idx: a partial index on (event_id, buyer_ip) over the two open
--     statuses, so the IP count is a cheap indexed scan like the email one
--     (orders_buyer_email_idx has existed since schema v0).
--   * THREE COUNTS of THIS event's open orders, checked by public.create_order before it
--     takes a single lock — where "open" = pending_payment OR proof_submitted. A rejected
--     order holds stock too, but the buyer pays the SAME order (the re-upload path), so it is
--     one order, not a new one, and does not count; approved, expired and voided orders are
--     closed and never count.
--
-- THE LIMITS (constants, written here in the header AND in src/lib/constants.ts, with the
--   drift pinner src/lib/open-order-limits-sql.test.ts checking both agree):
--     3 open orders per buyer_email, per event   (c_open_orders_email_limit)
--     3 open orders per phone DIGITS, per event  (c_open_orders_phone_limit)
--    10 open orders per buyer_ip, per event      (c_open_orders_ip_limit)
--   The IP number is generous on purpose: CGNAT puts whole neighborhoods behind one address
--   in Paraguay, and the limit hunts the bot, not the barrio.
--
-- THE RULES' PLACE in create_order's own order (the first problem is the one reported): after
--   the buyer fields, the lines and the event's fail-fast read (a closed or unknown event
--   still answers event_not_on_sale first — the limits never outrank the event), and BEFORE
--   the first lock is taken (an open order answers before anybody waits; the counts are cheap
--   indexed scans). The three words, in the order they are checked:
--   * open_orders_email_limit [22023]: this buyer's email already holds the limit's worth of
--     open orders in THIS event — the exact lower-cased form the function itself stores.
--   * open_orders_phone_limit [22023]: this phone's DIGITS already do — compared in the
--     decoration-insensitive form the function itself validates
--     (regexp_replace(translate(buyer_phone, ' ()-', ''), '^\+', '')), so "0981 111 111",
--     "(0981) 111-111" and "+595 981 111 111" are one phone each way they are typed.
--   * open_orders_ip_limit [22023]: this address already does. p_buyer_ip NULL means not
--     given (the local stack and the service-to-service case; the app passes the request's
--     x-forwarded-for, leftmost entry): no IP count is made. An UNPARSEABLE address is
--     treated as not given too, never a crash and never a refusal word of its own — the
--     action extracts the leftmost entry, and garbage forged into that header must not break
--     a real buyer's order; it simply does not count.
--   THE COUNTS ARE ADVISORY, on purpose: two simultaneous orders may both pass (nothing takes
--   a lock for them), because the guard is abuse control, not inventory — the stock itself is
--   guarded under the type locks below, exactly as it always was.
--
-- THE TWO DOORS, ONE BODY. create_order's whole body moves VERBATIM into
--   private.create_order_core — every rule, every lock, every message and every write stands,
--   in its old order; the additions are the three constants, the address parse, the guarded
--   block above and the insert's new buyer_ip column. THE RETURN IS UNCHANGED: buyer_ip is
--   stored, never returned (the checkout's confirmation has no use for it).
--     * public.create_order(p_event, p_buyer_name, p_buyer_email, p_buyer_phone,
--       p_buyer_id_number, p_items, p_buyer_ip text DEFAULT null): the buyer door, granted to
--       service_role ONLY exactly as before — it forwards to the core with the limits ON.
--     * public.create_comp_cash_order: create-or-replaced here with its create_order call
--       swapped for the core with (null, false) — THE COMP/CASH DOOR TAKES NO LIMITS, the
--       constraint Part 1 pinned in its own header ("a comp/cash order is never refused for
--       the buyer's open orders"; the caller is authenticated and named in the audit log, and
--       the organizer's honesty is the guard). Its orders are born approved anyway, so they
--       never count as open.
--   The OLD six-argument create_order is DROPPED, not overloaded — two signatures would be
--   two doors (the approve_order precedent of 2.6 Part 2). The seventh parameter carries a
--   default, so every existing caller — the app's rpc, the suites — keeps resolving to the
--   one door without sending an address at all.
--
-- SECURITY. The core is security definer, set search_path = '', every name qualified, revoked
--   from public, anon and authenticated — the issue_order_tickets pattern: only the two
--   definer doors reach it, and no browser role can call the unlimited road directly.
--   create_order's grants stand on the new signature: revoked from public, anon and
--   authenticated, granted to service_role ONLY (the secret-key client of 2.1 stays the
--   single buyer door).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; Part 5 writes the map,
--   each word its own so the buyer's page can say WHICH wait is theirs):
--   open_orders_email_limit, open_orders_phone_limit, open_orders_ip_limit [22023]

-- ---------------------------------------------------------------------------
-- The column and the index the IP count needs
-- ---------------------------------------------------------------------------

alter table public.orders add column buyer_ip inet;

create index orders_open_buyer_ip_idx on public.orders (event_id, buyer_ip)
  where status in ('pending_payment', 'proof_submitted');

-- ---------------------------------------------------------------------------
-- The core: create_order's whole body, verbatim, with the limits behind the flag. The two
-- public doors below are thin on purpose — the rules stay written in exactly one place (the
-- comp/cash composition's own reasoning, applied one step further down).
-- ---------------------------------------------------------------------------

create function private.create_order_core(
  p_event uuid,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_buyer_ip text,
  p_enforce_open_order_limits boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  -- 32 symbols, no lookalikes: the 23 letters that are not I, L or O, and the digits 1-9 (no 0).
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ123456789';
  c_reference_len constant int := 8;

  -- ORD-13's limits (the header above is the spec; the app's constants.ts must agree — the
  -- drift pinner reads both).
  c_open_orders_email_limit constant int := 3;
  c_open_orders_phone_limit constant int := 3;
  c_open_orders_ip_limit constant int := 10;

  v_name text := btrim(p_buyer_name, E' \t\r\n');
  v_email text := lower(btrim(p_buyer_email, E' \t\r\n'));
  v_phone text := btrim(p_buyer_phone, E' \t\r\n');
  v_phone_digits text;
  v_id_number text := nullif(btrim(p_buyer_id_number, E' \t\r\n'), '');
  v_ip inet;
  v_elem jsonb;
  v_elem_count int;
  v_line_type_text text;
  v_line_qty text;
  v_ids uuid[] := '{}';
  v_qtys bigint[] := '{}';
  v_modes public.delivery_mode[] := '{}';
  v_names jsonb[] := '{}';          -- per line, the line's names as one jsonb array (jsonb[] elements
                                    -- are scalars, so lines may carry different counts of names)
  v_final_names jsonb[] := '{}';    -- the same, after the ORD-20 defaults were filled in
  v_mode public.delivery_mode;
  v_line_names text[];
  v_names_jsonb jsonb;
  v_line record;
  v_type public.ticket_types%rowtype;
  v_committed bigint;
  v_total bigint := 0;
  v_reference text;
  v_bytes bytea;
  v_i int;
  v_j int;
  v_needed int;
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
  -- The address, when one is given, is parsed once here: an unparseable one is NO address
  -- (not given — see the header), never a crash and never a refusal word of its own.
  if p_buyer_ip is not null then
    begin
      v_ip := p_buyer_ip::inet;
    exception when invalid_text_representation then
      v_ip := null;
    end;
  end if;

  -- The lines: one to thirty objects with the ticket type, the whole positive number of entries, and
  -- at most the two structure members of this step (ORD-19/20). Nothing else may ever ride along.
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
       or (select count(*) from jsonb_object_keys(v_elem) k) not between 2 and 4
       or exists (select 1 from jsonb_object_keys(v_elem) k
                  where k not in ('ticket_type_id', 'quantity', 'delivery_mode', 'holder_names'))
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

    -- The delivery mode (ORD-19): missing is 'separate' (the shape every order had until now), and
    -- the two enum words are taken exactly, case included — the same strictness the proof mime has.
    if not (v_elem ? 'delivery_mode') then
      v_mode := 'separate';
    elsif jsonb_typeof(v_elem -> 'delivery_mode') is distinct from 'string'
       or (v_elem ->> 'delivery_mode') not in ('separate', 'group')
    then
      raise exception 'items_invalid' using errcode = '22023';
    else
      v_mode := (v_elem ->> 'delivery_mode')::public.delivery_mode;
    end if;
    -- A line of one has no choice (ORD-19): a group pass admits several, a single entry is a ticket.
    if v_mode = 'group' and v_line_qty::int = 1 then
      raise exception 'items_invalid' using errcode = '22023';
    end if;

    -- The holder names (ORD-20): missing means none; anything else must be an array of strings, each
    -- 1..200 characters once clean_one_line has cleaned it (the buyer name's own cleaner and limit),
    -- and the CLEANED name is what is stored. The cardinality bound is the table's own check.
    if not (v_elem ? 'holder_names') then
      v_names_jsonb := '[]'::jsonb;
    elsif jsonb_typeof(v_elem -> 'holder_names') is distinct from 'array'
       or exists (select 1 from jsonb_array_elements(v_elem -> 'holder_names') el
                  where jsonb_typeof(el) is distinct from 'string')
    then
      raise exception 'items_invalid' using errcode = '22023';
    else
      if exists (select 1 from jsonb_array_elements_text(v_elem -> 'holder_names') el
                 where private.clean_one_line(el) = ''
                    or length(private.clean_one_line(el)) > 200)
      then
        raise exception 'items_invalid' using errcode = '22023';
      end if;
      select coalesce(array_agg(private.clean_one_line(el)), '{}')
      into v_line_names
      from jsonb_array_elements_text(v_elem -> 'holder_names') el;
      if (v_mode = 'group' and cardinality(v_line_names) > 1)
         or (v_mode = 'separate' and cardinality(v_line_names) > v_line_qty::int)
      then
        raise exception 'names_invalid' using errcode = '22023';
      end if;
      v_names_jsonb := to_jsonb(v_line_names);
    end if;

    v_ids := v_ids || (v_line_type_text::uuid);
    v_qtys := v_qtys || (v_line_qty::bigint);
    v_modes := array_append(v_modes, v_mode);
    v_names := array_append(v_names, v_names_jsonb);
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

  -- ORD-13: the open-order limits, only for the buyer door (the comp/cash door calls the core
  -- with the flag off). They sit after the event's fail-fast read and before the first lock:
  -- an open order answers before anybody waits, and the counts are cheap indexed scans. The
  -- counts are advisory (nothing takes a lock for them) — the guard is abuse control, not
  -- inventory; the stock itself is guarded under the type locks below, as it always was.
  if p_enforce_open_order_limits then
    if (select count(*) from public.orders o
          where o.event_id = p_event
            and o.status in ('pending_payment', 'proof_submitted')
            and o.buyer_email = v_email) >= c_open_orders_email_limit
    then
      raise exception 'open_orders_email_limit' using errcode = '22023';
    end if;
    if (select count(*) from public.orders o
          where o.event_id = p_event
            and o.status in ('pending_payment', 'proof_submitted')
            and regexp_replace(translate(o.buyer_phone, ' ()-', ''), '^\+', '') = v_phone_digits
    ) >= c_open_orders_phone_limit
    then
      raise exception 'open_orders_phone_limit' using errcode = '22023';
    end if;
    if v_ip is not null
       and (select count(*) from public.orders o
              where o.event_id = p_event
                and o.status in ('pending_payment', 'proof_submitted')
                and o.buyer_ip = v_ip) >= c_open_orders_ip_limit
    then
      raise exception 'open_orders_ip_limit' using errcode = '22023';
    end if;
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

  -- Each line, under its type's lock, in the same ascending id order. First the line's own content
  -- (the mode the event allows, the names its setting demands — EVT-10, re-read under the event lock
  -- above the way the status is), then everything the line's type decides.
  for v_line in select u.id, u.qty, u.mode, u.names
                from unnest(v_ids, v_qtys, v_modes, v_names) as u(id, qty, mode, names)
                order by u.id loop
    if (v_line.mode = 'group' and not v_locked.allow_group)
       or (v_line.mode = 'separate' and not v_locked.allow_separate)
    then
      raise exception 'delivery_mode_not_allowed' using errcode = '22023';
    end if;
    v_needed := case when v_line.mode = 'group' then 1 else v_line.qty::int end;
    if v_locked.recipient_names = 'off' and jsonb_array_length(v_line.names) > 0 then
      raise exception 'names_invalid' using errcode = '22023';
    end if;
    if v_locked.recipient_names = 'required' and jsonb_array_length(v_line.names) < v_needed then
      raise exception 'names_required' using errcode = '22023';
    end if;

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

  -- The ORD-20 defaults, on optional events only (see the header): every missing name of a line
  -- becomes the buyer's own for the first of the line and "buyer · guest N" for the rest. On 'off'
  -- the rows keep '{}'; on 'required' nothing is missing — the rules above refused it.
  v_final_names := v_names;
  if v_locked.recipient_names = 'optional' then
    for v_i in 1 .. array_length(v_ids, 1) loop
      v_needed := case when v_modes[v_i] = 'group' then 1 else v_qtys[v_i]::int end;
      select coalesce(array_agg(el), '{}') into v_line_names
      from jsonb_array_elements_text(v_final_names[v_i]) el;
      for v_j in 1 .. v_needed loop
        if v_j > coalesce(array_length(v_line_names, 1), 0) or v_line_names[v_j] is null then
          v_line_names[v_j] := case when v_j = 1 then v_name else v_name || ' · guest ' || v_j end;
        end if;
      end loop;
      v_final_names[v_i] := to_jsonb(v_line_names);
    end loop;
  end if;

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
        status, source, total_minor, currency, expires_at, buyer_ip
      ) values (
        v_id, p_event, v_reference, v_name, v_email, v_phone, v_id_number,
        'pending_payment', 'buyer', v_total, v_locked.currency, v_expires, v_ip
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

  insert into public.order_items (order_id, event_id, ticket_type_id, quantity, unit_price_minor, delivery_mode, holder_names)
  select v_id, p_event, u.id, u.qty, tt.price_minor, u.mode,
         coalesce((select array_agg(el) from jsonb_array_elements_text(u.names) el), '{}')
  from unnest(v_ids, v_qtys, v_modes, v_final_names) as u(id, qty, mode, names)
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

revoke execute on function private.create_order_core(uuid, text, text, text, text, jsonb, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The buyer door: the same signature plus the address, forwarding to the core with the limits
-- ON. The old six-argument function is dropped first — one door, not two (the header).
-- ---------------------------------------------------------------------------

drop function public.create_order(uuid, text, text, text, text, jsonb);

create function public.create_order(
  p_event uuid,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_buyer_ip text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return private.create_order_core(
    p_event, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number, p_items,
    p_buyer_ip, true
  );
end $$;

revoke execute on function public.create_order(uuid, text, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.create_order(uuid, text, text, text, text, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- The comp/cash door, rerouted to the core with the limits OFF (Part 1's pinned constraint:
-- a comp/cash order is never refused for the buyer's open orders). The body is Part 1's,
-- byte for byte, apart from the one call and its comment.
-- ---------------------------------------------------------------------------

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
