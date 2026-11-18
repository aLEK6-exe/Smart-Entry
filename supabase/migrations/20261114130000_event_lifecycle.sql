-- Smart Entry: event lifecycle (requirements EVT-02, tracker step 1.10 Part 2.1).
--
-- What this adds
--   * publish_event(p_event), close_event_sales(p_event) and cancel_event(p_event): the checked, audited
--     way to move an event from one status to the next. Same pattern as update_event (1.9a) and
--     update_event_settings (1.10 Part 1.1): each checks the caller's role itself, takes the locks and
--     writes the audit log. All three return nothing and take only the event id, so the app can never
--     ask for an arbitrary status (there is no function that sets `ended`, see (b) below). They are three
--     thin wrappers around ONE private function, private.move_event_status(p_event, p_target), so the
--     rules live in one place and cannot drift apart. The private function is not callable by the
--     browser: only the three wrappers (security definer, same owner) can reach it.
--   * private.event_move_outcome(p_from, p_target): the move table as a function, kept on its own because
--     it is asked twice (before the locks and again after), like private.bank_details_shape_ok.
--   * The browser loses its direct UPDATE grant on three more columns of events: status, slug and
--     currency (see (e)). Without the status lock a manager could still publish with a plain UPDATE and
--     skip every check below, which is the same reason the INSERT grant went in 1.8.
--
-- The rules (docs/rls-strategy.md decision 11; src/lib/event-lifecycle.ts mirrors them)
--   * Only an owner or a manager of THE EVENT'S organization can call them, as in the permission matrix.
--     Reviewers, door staff, RRPP, strangers, removed members and owners of a suspended organization are
--     refused. Platform admins are refused too: they go through the server with the secret key.
--   * Authority is checked before anything else and the event is read through this definer code, so an
--     unknown event answers "not allowed" just like a foreign one and nobody can probe event ids.
--   * The move table (private.event_move_outcome):
--       from \ move      publish        close sales    cancel
--       draft            moves          not allowed    moves
--       published        already there  moves          moves
--       sales_closed     not allowed    already there  moves
--       ended            locked         locked         locked
--       cancelled        locked         locked         already there
--       anything else    locked         locked         locked        (it fails closed)
--     "locked" raises event_locked: ended and cancelled are final, and so is a status this migration does
--     not know (the same set update_event refuses, so an event that cannot be edited cannot be moved).
--     "not allowed" raises transition_invalid: the event is alive but this move does not lead from here
--     (no way back to draft, no reopening of closed sales). "already there" is not an error: the function
--     returns, writes nothing and writes no audit entry, so a second click, or a click in a second tab,
--     is harmless. "moves" changes the status.
--   * Publishing an event whose end is already in the past is refused (ends_in_past): from step 1.8
--     decision (b), a draft may have any dates and publishing is where an event that is over is stopped.
--     The test is ends_at <= now(): an event that ends this very second is over. It only runs when the
--     event really moves to published, so a publish on an event that is already published never
--     complains about its date. Closing sales and cancelling have no date rule.
--   * The checks run in this order and the first problem is the one reported: not authenticated,
--     not allowed, event_locked, transition_invalid, ends_in_past. Authority outranks the status, and
--     the status outranks the date.
--
-- What changed, and the audit entry (entity 'event')
--   * One entry per real move, action 'event.published', 'event.sales_closed' or 'event.cancelled':
--     event_id = entity_id = the event, org_id = its organization, metadata = {"from": old, "to": new}.
--     The two status names are the only thing written. Nothing is written (no UPDATE, so the trigger
--     events_updated does not run either, and no audit entry) when the event is already there.
--
-- Concurrency: the functions lock the organization row (FOR NO KEY UPDATE, the lock create_event and the
-- team, settings and edit functions take), then the event row (FOR NO KEY UPDATE), then check authority
-- AND READ THE STATUS AGAIN, and decide from the status they read after the locks. So two clicks (or a
-- click and a change made by the server with the secret key) cannot both win: the second one sees what
-- the first one wrote and ends as "already there" or as an error. ends_at is read again too, because
-- update_event may have moved it while this call waited. Authority, status and date are also checked
-- before the locks, so a bad request never takes them.
--
-- Decisions written down here (step 1.10 Part 2.1 asked for them)
--   (a) Cancel only changes the status. It does not void tickets, release stock or email buyers:
--       that is EVT-09 (a Should) and waits for orders (Phase 2). Nothing exists to void yet.
--       Cancelling does not touch listed_publicly either: the public agenda (step 5.1) must hide an
--       event by its status, whatever listed_publicly says.
--   (b) No function sets `ended`, and nothing sets it yet. `ended` is final everywhere (update_event,
--       update_event_settings and these functions refuse it), so it is safe to leave it unreachable
--       until a later step decides how an event becomes ended (a job after ends_at, or a button). That
--       step will need its own function, run by the server, and a new migration.
--   (c) There is no reopen-sales function and no unpublish: not in this step's list. The table above
--       says transition_invalid for both. If reopening is wanted later it is one more row of the table.
--   (d) DELETE: the direct DELETE grant on events and its policy "events: owner, manager delete drafts"
--       are left as they are. After the status lock a draft can only stop being a draft through
--       publish_event or cancel_event, so the policy (status = 'draft') still means "an event that never
--       went public and never had a sale", and nothing in the app deletes events yet (there is no button).
--       Two things stay open and are written down so they are not forgotten: a direct delete is not
--       audit-logged, and it leaves the cover files of the event behind (known since 1.9c). Whoever adds
--       a "delete draft" button should add a delete_event function that does both, and then revoke the
--       DELETE grant. Until then it is a plain-CRUD path that only reaches drafts.
--   (e) Grants after Part 1.1 and this part. Locked now (REVOKE UPDATE): status (this step), slug and
--       currency. slug: the link may already be shared and the public address is /e/{slug}; 1.9a made it
--       not editable on the form and nothing in the app changes it, so a direct UPDATE could only break
--       a shared link; renaming the link of a draft would be a new function. currency: it is the money
--       of every ticket price and order, and 1.10's list does not change it. Both could be changed
--       before only by typing a request by hand. Still with a direct UPDATE grant, and who owns them:
--         listed_publicly   the public agenda, step 5.1 (the opt-in toggle per event)
--         capacity          EVT-08 (a Should), no step yet
--         door_manual_admit the door scanner, step 3.5 (manual lookup and admit)
--       rls.test.sql uses capacity as its witness for "a manager can edit events", so it keeps working
--       and is not changed in this part.
--   (f) The functions are security definer, so the revoke does not affect them, and the trigger
--       events_updated keeps setting updated_at. A platform admin or the secret key (service role) can
--       still set any status: they are not subject to column grants of `authenticated`.
--
-- Not covered (and why): the order and ticket consequences of each move (Phase 2), voiding and e-mails
-- (EVT-09), and a job that sets `ended` (a later step).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapEventLifecycleError):
--   not authenticated [28000] · not allowed [42501] · event_locked, transition_invalid [55000]
--   ends_in_past [22023]
--   event_not_found [P0002]
-- event_not_found cannot normally be reached: a missing event fails the first authority check as
-- "not allowed". It is only left for the event disappearing between that check and the locks.

-- ---------------------------------------------------------------------------
-- private.event_move_outcome: what a move would do from a status. Pure: it looks at nothing else.
--   returns 'moves', 'already_there', 'not_allowed' or 'locked'. Any status it does not know, and a null,
--   is 'locked' (it fails closed).
-- ---------------------------------------------------------------------------
create function private.event_move_outcome(p_from public.event_status, p_target public.event_status)
returns text
language sql immutable set search_path = '' as $$
  select case
    -- Final or unknown statuses: nothing leaves them. Cancelling a cancelled event is the one harmless repeat.
    when p_from is null or p_target is null then 'locked'
    when p_from = 'cancelled' and p_target = 'cancelled' then 'already_there'
    when p_from not in ('draft', 'published', 'sales_closed') then 'locked'
    -- The event is alive. A move into the status it already has changes nothing.
    when p_from = p_target then 'already_there'
    -- Only these three moves lead anywhere.
    when p_from = 'draft' and p_target = 'published' then 'moves'
    when p_from = 'published' and p_target = 'sales_closed' then 'moves'
    when p_target = 'cancelled' then 'moves'
    -- Everything else (back to draft, reopening sales, publishing after sales closed, setting ended) has no way.
    else 'not_allowed'
  end
$$;

-- ---------------------------------------------------------------------------
-- private.move_event_status: the one place that moves a status. Reached only through the three wrappers.
-- ---------------------------------------------------------------------------
create function private.move_event_status(p_event uuid, p_target public.event_status)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_status public.event_status;
  v_ends timestamptz;
  v_old public.events%rowtype;
  v_check text;
  v_action text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at anything else or taking any lock. The event is read here, through
  -- this definer function, so an unknown event and a foreign one both answer "not allowed".
  select e.org_id, e.status, e.ends_at into v_org, v_status, v_ends from public.events e where e.id = p_event;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- What the move would do from the status read so far. Locked and not-allowed outrank the date.
  v_check := private.event_move_outcome(v_status, p_target);
  if v_check = 'locked' then
    raise exception 'event_locked' using errcode = '55000';
  elsif v_check = 'not_allowed' then
    raise exception 'transition_invalid' using errcode = '55000';
  elsif v_check = 'already_there' then
    return;
  end if;
  if p_target = 'published' and v_ends <= now() then
    raise exception 'ends_in_past' using errcode = '22023';
  end if;

  -- One team, settings or event change at a time per organization, then the event row itself.
  perform 1 from public.organizations o where o.id = v_org for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  select * into v_old from public.events e where e.id = p_event for no key update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  -- Authority again, now that the locks are ours (a removal or a suspension may have committed
  -- meanwhile). An event that changed organization fails closed as well.
  if v_old.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The status again, read from the locked row: this is what decides. Two clicks cannot both win.
  v_check := private.event_move_outcome(v_old.status, p_target);
  if v_check = 'locked' then
    raise exception 'event_locked' using errcode = '55000';
  elsif v_check = 'not_allowed' then
    raise exception 'transition_invalid' using errcode = '55000';
  elsif v_check = 'already_there' then
    return;
  end if;
  if p_target = 'published' and v_old.ends_at <= now() then
    raise exception 'ends_in_past' using errcode = '22023';
  end if;

  -- Only the three moves exist. The table above already refuses every other target (draft, ended) with
  -- not_allowed or already_there, so this can only fire if a wrapper is ever added with a target that
  -- the table was not taught: it fails closed instead of writing a wrong audit label.
  v_action := case p_target
    when 'published' then 'event.published'
    when 'sales_closed' then 'event.sales_closed'
    when 'cancelled' then 'event.cancelled'
  end;
  if v_action is null then
    raise exception 'transition_invalid' using errcode = '55000';
  end if;

  update public.events e set status = p_target where e.id = p_event;

  -- The two status names only: the log is append-only, so nothing written here can be erased.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (
    v_user, v_org, p_event, v_action, 'event', p_event,
    jsonb_build_object('from', v_old.status::text, 'to', p_target::text)
  );
end $$;

-- Not callable by the browser: only the wrappers below (security definer, same owner) reach it.
revoke execute on function private.move_event_status(uuid, public.event_status) from public, anon, authenticated;
revoke execute on function private.event_move_outcome(public.event_status, public.event_status) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The three moves
-- ---------------------------------------------------------------------------
create function public.publish_event(p_event uuid) returns void
language sql security definer set search_path = '' as $$
  select private.move_event_status(p_event, 'published'::public.event_status)
$$;

create function public.close_event_sales(p_event uuid) returns void
language sql security definer set search_path = '' as $$
  select private.move_event_status(p_event, 'sales_closed'::public.event_status)
$$;

create function public.cancel_event(p_event uuid) returns void
language sql security definer set search_path = '' as $$
  select private.move_event_status(p_event, 'cancelled'::public.event_status)
$$;

revoke execute on function public.publish_event(uuid) from public, anon;
revoke execute on function public.close_event_sales(uuid) from public, anon;
revoke execute on function public.cancel_event(uuid) from public, anon;
grant execute on function public.publish_event(uuid) to authenticated;
grant execute on function public.close_event_sales(uuid) to authenticated;
grant execute on function public.cancel_event(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Close the plain-table path for the status, the slug and the currency. From now on the browser can
-- read events but can only move the status through the three functions above, and nothing in the app
-- can change the slug or the currency after creation. The functions are security definer, so the lock
-- does not affect them, and the trigger events_updated keeps setting updated_at. listed_publicly,
-- capacity and door_manual_admit keep their direct UPDATE grant (and the policy that goes with it):
-- see (e) in the header for who owns each. The DELETE grant on drafts is untouched: see (d).
-- ---------------------------------------------------------------------------
revoke update (status, slug, currency) on public.events from authenticated;
