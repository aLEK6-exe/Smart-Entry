-- Step 4.4: an active RRPP code in the event's organization unlocks RRPP-only tickets.
-- Keep the public projection and checkout on the same membership lookup.
create function private.active_rrpp_for_code(p_org uuid, p_code text) returns uuid
language sql stable set search_path = '' as $$
  select m.id
  from public.memberships m
  where m.org_id = p_org
    and m.role = 'rrpp'
    and m.active
    and m.rrpp_code = upper(btrim(p_code))
    and m.rrpp_code ~ '^[A-Z0-9]{4,16}$';
$$;

revoke execute on function private.active_rrpp_for_code(uuid, text)
  from public, anon, authenticated, service_role;

create function public.get_public_event(p_slug text, p_ticket_type uuid, p_rrpp_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
  v_org public.organizations%rowtype;
  v_types jsonb;
  v_has_rrpp boolean;
begin
  -- A slug that is not a slug is not an error: it is somebody typing in the address bar. Nothing.
  if p_slug is null
     or length(p_slug) < 3
     or length(p_slug) > 80
     or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  then
    return null;
  end if;

  select e.* into v_event
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.slug = p_slug
    and e.status in ('published', 'sales_closed', 'ended', 'cancelled')
    and o.suspended_at is null;

  if not found then
    return null;
  end if;

  select o.* into v_org from public.organizations o where o.id = v_event.org_id;
  v_has_rrpp := private.active_rrpp_for_code(v_event.org_id, p_rrpp_code) is not null;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id', t.id,
               'name', t.name,
               'description', t.description,
               'price_minor', t.price_minor,
               'quantity', t.quantity,
               'committed', private.ticket_type_committed(t.id),
               'sale_starts_at', t.sale_starts_at,
               'sale_ends_at', t.sale_ends_at,
               'min_per_order', t.min_per_order,
               'max_per_order', t.max_per_order,
               'perk_label', t.perk_label
             )
             order by t.sort_order, t.created_at, t.id
           ),
           '[]'::jsonb
         )
  into v_types
  from public.ticket_types t
  where t.event_id = v_event.id
    and t.is_active
    and (p_ticket_type is null or t.id = p_ticket_type)
    and (
      t.visibility = 'public'
      or (t.visibility = 'link_only' and p_ticket_type is not null)
      or (t.visibility = 'rrpp_only' and v_has_rrpp)
    );

  return jsonb_build_object(
    'event', jsonb_build_object(
      'id', v_event.id,
      'slug', v_event.slug,
      'title', v_event.title,
      'description', v_event.description,
      'cover_image_path', v_event.cover_image_path,
      'starts_at', v_event.starts_at,
      'ends_at', v_event.ends_at,
      'timezone', v_event.timezone,
      'venue_name', v_event.venue_name,
      'address', v_event.address,
      'map_url', v_event.map_url,
      'category', v_event.category,
      'city', v_event.city,
      'status', v_event.status::text,
      'currency', v_event.currency,
      'max_entries_per_order', v_event.max_entries_per_order,
      'allow_separate', v_event.allow_separate,
      'allow_group', v_event.allow_group,
      'recipient_names', v_event.recipient_names::text,
      'organization', jsonb_build_object('name', v_org.name, 'slug', v_org.slug)
    ),
    'ticket_types', v_types
  );
end $$;

revoke execute on function public.get_public_event(text, uuid, text) from public;
grant execute on function public.get_public_event(text, uuid, text) to anon, authenticated;

-- Legacy reads and public previews use the existing signature with no referral.
create or replace function public.get_public_event(p_slug text, p_ticket_type uuid default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.get_public_event(p_slug, p_ticket_type, null::text);
$$;

-- The existing checkout core now resolves the code under the organization and event locks,
-- applies it to ticket visibility, and inserts the resulting attribution with the order.
create function private.create_order_core(
  p_event uuid,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_buyer_ip text,
  p_enforce_open_order_limits boolean,
  p_rrpp_code text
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
  v_rrpp_membership uuid;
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

  -- Membership role changes and removals take the same organization lock.
  v_rrpp_membership := private.active_rrpp_for_code(v_org, p_rrpp_code);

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
       or (v_type.visibility = 'rrpp_only' and v_rrpp_membership is null)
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
        status, source, total_minor, currency, expires_at, buyer_ip, rrpp_membership_id
      ) values (
        v_id, p_event, v_reference, v_name, v_email, v_phone, v_id_number,
        'pending_payment', 'buyer', v_total, v_locked.currency, v_expires, v_ip, v_rrpp_membership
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

revoke execute on function private.create_order_core(uuid, text, text, text, text, jsonb, text, boolean, text)
  from public, anon, authenticated, service_role;

-- Staff comp/cash continues to use the existing core signature with no referral.
create or replace function private.create_order_core(
  p_event uuid,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_buyer_ip text,
  p_enforce_open_order_limits boolean
) returns jsonb
language sql security definer set search_path = '' as $$
  select private.create_order_core(
    p_event, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number, p_items,
    p_buyer_ip, p_enforce_open_order_limits, null::text
  );
$$;

create or replace function public.create_order(
  p_event uuid,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_buyer_id_number text,
  p_items jsonb,
  p_buyer_ip text default null,
  p_rrpp_code text default null
) returns jsonb
language sql security definer set search_path = '' as $$
  select private.create_order_core(
    p_event, p_buyer_name, p_buyer_email, p_buyer_phone, p_buyer_id_number, p_items,
    p_buyer_ip, true, p_rrpp_code
  );
$$;
