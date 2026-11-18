-- Smart Entry: order lines learn their ticket structure (requirements ORD-19 and ORD-20 with EVT-10;
-- tracker step 2.6, Part 1 — the order side of the step. The ticket side, the issuance inside
-- approve_order, is Part 2. The checkout form that sends these members and the friendly error map are
-- Part 3 and Part 4).
--
-- WHAT THIS CHANGES
--   * public.create_order's p_items lines grow TWO OPTIONAL members, so no caller that exists breaks:
--       - delivery_mode: the json string 'separate' or 'group' (ORD-19). Missing means 'separate' —
--         the table's own default, and the shape every order had until now.
--       - holder_names: a jsonb ARRAY of strings, the recipient names of ORD-20. Missing or empty means
--         "the buyer gave none", and on an event whose recipient_names is 'optional' the function
--         writes the defaults itself (see THE DEFAULTS below).
--     A line may carry exactly the four known keys ticket_type_id, quantity, delivery_mode and
--     holder_names, in any count from two up — anything else is still items_invalid, the way an
--     unknown key always was.
--
-- THE NEW RULES, in the order they are checked (the first problem is the one reported; every rule that
-- existed stands, unchanged, in its old place):
--   * Before any lock (a bad request never takes one), per line, in arrival order, after the line's
--     quantity and ticket type checks (so every old message reports exactly where it did):
--       - items_invalid [22023]: a delivery_mode that is not exactly 'separate' or 'group' (case
--         matters, the same strictness the proof mime has); a 'group' line of quantity 1 (ORD-19: a
--         line of one has no choice — the form never sends it, the rule keeps the door honest);
--         holder_names that is not a json array of strings; and a name that is not 1..200 characters
--         after private.clean_one_line (the buyer name's own cleaner and limit; the CLEANED name is
--         what is stored, so what the app sends and what is stored are the same string).
--       - names_invalid [22023]: more names than the line's mode takes — over 1 for a group, over the
--         quantity for separate (the table's own cardinality check, enforced at the door).
--   * Under the event row lock (the settings are re-read the way the status is; a change made while
--     this call waited cannot slip in), per line, in ticket type id order as before, and before the
--     line's type rules in each line (the line's own content outranks its relation to the type):
--       - delivery_mode_not_allowed [22023]: the event's allow_separate/allow_group (EVT-10, exactly
--         as update_event_settings wrote them) refuses the asked mode. A quantity-1 line on a
--         group-only event lands here too: it cannot be a group of one, and separate is off.
--       - names_invalid [22023] again, when the event's recipient_names is 'off' and the line carries
--         any name at all: on such an event no names are collected, and the lines keep '{}'.
--       - names_required [22023] when the event's recipient_names is 'required' and the line carries
--         fewer names than its mode needs: the quantity for separate, exactly 1 for group (the upper
--         bound is already refused before the lock).
--
-- THE DEFAULTS (ORD-20, written by the FUNCTION, never the form: a direct call with empty names meets
-- the same honesty the lower-cased e-mail has): on an event whose recipient_names is 'optional', every
-- missing name of a line becomes the buyer's name for the first of the line and "buyer · guest N" for
-- the rest (a group's single default is the buyer's own name), so an order's rows hold real holder
-- names from creation and door lookup works even before 2.6 Part 2 issues the tickets. On 'off' the
-- rows keep '{}' (Part 2's defensive default makes the ticket honest at issuance); on 'required'
-- nothing is missing (the rule above refused it).
--
-- WHAT DOES NOT CHANGE: the signature (the members ride the jsonb; the grants stand), the locks, the
-- stock math, the window, the reference, the total, the price copy (TKT-04), every message that
-- existed, and the return's shape. reject_order, proofs and approval are untouched here.
--
-- SECURITY. Unchanged: security definer, set search_path = '', every name qualified, service_role
-- only — the caller is the server and the function's own checks are the whole of its authority.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; Part 3 writes the map):
--   items_invalid, names_invalid, names_required, delivery_mode_not_allowed [22023]

create or replace function public.create_order(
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

revoke execute on function public.create_order(uuid, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_order(uuid, text, text, text, text, jsonb) to service_role;
