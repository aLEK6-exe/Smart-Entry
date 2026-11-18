-- Smart Entry: event settings (requirements EVT-05, EVT-06, EVT-10, tracker step 1.10 Part 1.1).
--
-- What this adds
--   * update_event_settings(p_event, p_hold_minutes, p_proof_required, p_max_entries_per_order,
--     p_allow_separate, p_allow_group, p_recipient_names, p_bank_details_override): the checked, audited
--     way to change the seven settings of an event. Same pattern as update_event (1.9a) and
--     update_organization (1.7): it checks the caller's role itself, validates every value and writes the
--     audit log. Returns nothing. All seven values are sent every time; there are no "leave it as it is"
--     values.
--   * The browser loses its direct UPDATE grant on exactly those seven columns: hold_minutes,
--     proof_required, max_entries_per_order, allow_separate, allow_group, recipient_names and
--     bank_details_override. Without that, "every change is checked and audit-logged" would only be true
--     for people who use the function. slug, status, listed_publicly, currency, capacity and
--     door_manual_admit keep their direct grant until step 1.10 Part 2 and later steps (see decision 10).
--   * It reuses private.bank_details_shape_ok(jsonb) from step 1.7 for the override.
--
-- The rules (docs/rls-strategy.md decision 10; src/lib/event-settings.ts mirrors them)
--   * Only an owner or a manager of THE EVENT'S organization can call it, as in the permission matrix.
--     Reviewers, door staff, RRPP, strangers, removed members and owners of a suspended organization are
--     refused. Platform admins are refused too: they go through the server with the secret key.
--   * Authority is checked before anything else and the event is read through this definer function, so
--     an unknown event answers "not allowed" just like a foreign one and nobody can probe event ids.
--   * Only draft, published and sales_closed events can be changed (the same statuses as update_event:
--     isEventEditable in the app). ended, cancelled and any status this migration does not know are
--     refused (event_locked): it fails closed. This is checked right after authority, so an event that
--     cannot be changed at all outranks bad values. Orders only arrive in Phase 2: what a later change of
--     hold_minutes or of the entry options means for orders already made is decided there.
--   * hold_minutes: a whole number of minutes, 1 to 10080 (7 days). The table only says > 0; the upper
--     limit is the app's decision and is enforced here as well. Null is refused.
--   * proof_required: not null.
--   * max_entries_per_order: 1 to 100, counting people (not QR codes). Null is refused.
--   * allow_separate and allow_group: not null, and at least one of them true (the table has the same
--     check; the function says so with its own message instead of a constraint name).
--   * recipient_names: the TEXT off, optional or required. The parameter is text, not the enum, so a wrong
--     word raises recipient_names_invalid instead of a cast error (22P02). Null is refused.
--   * bank_details_override: SQL null, JSON null and {} all mean "not set: use the organization's" and are
--     stored as null (one way to say it, so "no override" never has two representations). Anything else
--     must pass private.bank_details_shape_ok: an object whose only keys are bank, holder, account and
--     notes, every value a non-blank string of at most 100 characters (notes 500).
--   * Every value that is SENT is checked, even when it equals the stored one.
--   * The checks run in this order and the first problem is the one reported: not authenticated,
--     not allowed, event_locked, hold_minutes, proof_required, max_entries, entry_options,
--     recipient_names, bank_details.
--
-- What changed, and the audit entry (action 'event.settings_updated', entity 'event')
--   * Each cleaned value is compared with the stored one using IS DISTINCT FROM (the override as jsonb, so
--     the order of its keys does not matter). When nothing differs nothing is written: no UPDATE and no
--     audit entry.
--   * When something differs the function writes all seven columns (the trigger events_updated sets
--     updated_at) and ONE audit entry: event_id = entity_id = the event, org_id = its organization,
--     metadata = {"changed": [...], "bank_fields": [...]}.
--       changed: which of hold_minutes, proof_required, max_entries_per_order, allow_separate, allow_group,
--         recipient_names, bank_details_override changed, in that order.
--       bank_fields: only when the override changed: which of bank, holder, account, notes differ (added,
--         changed or removed). These are KEY names. The log is append-only, so no value is ever written to
--         it, not even a bank account number.
--
-- Concurrency: the function locks the organization row (FOR NO KEY UPDATE, the lock create_event and the
-- team, settings and edit functions take), then the event row (FOR NO KEY UPDATE, so a direct UPDATE of the
-- status, which the browser may still do until Part 2, cannot slip in between the status check and the
-- write) and checks authority and status AGAIN: a removal, a suspension or a status change may have
-- committed while this call waited. Authority, status and the input are checked before the locks, so a bad
-- request never takes them.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapEventSettingsError):
--   not authenticated [28000] · not allowed [42501] · event_locked [55000]
--   hold_minutes_invalid, proof_required_invalid, max_entries_invalid, entry_options_invalid,
--   recipient_names_invalid, bank_details_invalid [22023]
--   event_not_found [P0002]
-- event_not_found cannot normally be reached: a missing event fails the first authority check as
-- "not allowed". It is only left for the event disappearing between that check and the locks.

-- ---------------------------------------------------------------------------
-- update_event_settings
-- ---------------------------------------------------------------------------
create function public.update_event_settings(
  p_event uuid,
  p_hold_minutes integer,
  p_proof_required boolean,
  p_max_entries_per_order integer,
  p_allow_separate boolean,
  p_allow_group boolean,
  p_recipient_names text,
  p_bank_details_override jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  -- SQL null, JSON null and {} all mean "not set" and are stored as null.
  v_override jsonb := case
    when p_bank_details_override is null
      or jsonb_typeof(p_bank_details_override) = 'null'
      or p_bank_details_override = '{}'::jsonb then null
    else p_bank_details_override
  end;
  v_org uuid;
  v_status public.event_status;
  v_old public.events%rowtype;
  v_changed text[] := '{}';
  v_bank_fields text[] := '{}';
  v_field text;
  v_metadata jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock. The event is read here, through
  -- this definer function, so an unknown event and a foreign one both answer "not allowed".
  select e.org_id, e.status into v_org, v_status from public.events e where e.id = p_event;
  if not found or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- An event that cannot be changed at all outranks bad values. Fails closed on an unknown status.
  if v_status is null or v_status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  if p_hold_minutes is null or p_hold_minutes not between 1 and 10080 then
    raise exception 'hold_minutes_invalid' using errcode = '22023';
  end if;
  if p_proof_required is null then
    raise exception 'proof_required_invalid' using errcode = '22023';
  end if;
  if p_max_entries_per_order is null or p_max_entries_per_order not between 1 and 100 then
    raise exception 'max_entries_invalid' using errcode = '22023';
  end if;
  if p_allow_separate is null or p_allow_group is null or not (p_allow_separate or p_allow_group) then
    raise exception 'entry_options_invalid' using errcode = '22023';
  end if;
  if p_recipient_names is null or p_recipient_names not in ('off', 'optional', 'required') then
    raise exception 'recipient_names_invalid' using errcode = '22023';
  end if;
  if v_override is not null and not private.bank_details_shape_ok(v_override) then
    raise exception 'bank_details_invalid' using errcode = '22023';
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

  -- Authority and status again, now that the locks are ours (a removal, a suspension or a status change
  -- may have committed meanwhile). An event that changed organization fails closed as well.
  if v_old.org_id is distinct from v_org or not private.has_org_role(v_org, array['owner', 'manager']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_old.status is null or v_old.status not in ('draft', 'published', 'sales_closed') then
    raise exception 'event_locked' using errcode = '55000';
  end if;

  -- What changed, in the order of the parameters.
  if p_hold_minutes is distinct from v_old.hold_minutes then
    v_changed := array_append(v_changed, 'hold_minutes');
  end if;
  if p_proof_required is distinct from v_old.proof_required then
    v_changed := array_append(v_changed, 'proof_required');
  end if;
  if p_max_entries_per_order is distinct from v_old.max_entries_per_order then
    v_changed := array_append(v_changed, 'max_entries_per_order');
  end if;
  if p_allow_separate is distinct from v_old.allow_separate then
    v_changed := array_append(v_changed, 'allow_separate');
  end if;
  if p_allow_group is distinct from v_old.allow_group then
    v_changed := array_append(v_changed, 'allow_group');
  end if;
  if p_recipient_names::public.recipient_names_mode is distinct from v_old.recipient_names then
    v_changed := array_append(v_changed, 'recipient_names');
  end if;
  if v_override is distinct from v_old.bank_details_override then
    v_changed := array_append(v_changed, 'bank_details_override');
    foreach v_field in array array['bank', 'holder', 'account', 'notes'] loop
      if (v_override -> v_field) is distinct from (v_old.bank_details_override -> v_field) then
        v_bank_fields := array_append(v_bank_fields, v_field);
      end if;
    end loop;
  end if;

  -- Nothing differs: no write, no audit entry.
  if cardinality(v_changed) = 0 then
    return;
  end if;

  update public.events e
     set hold_minutes = p_hold_minutes,
         proof_required = p_proof_required,
         max_entries_per_order = p_max_entries_per_order,
         allow_separate = p_allow_separate,
         allow_group = p_allow_group,
         recipient_names = p_recipient_names::public.recipient_names_mode,
         bank_details_override = v_override
   where e.id = p_event;

  v_metadata := jsonb_build_object('changed', to_jsonb(v_changed));
  if cardinality(v_bank_fields) > 0 then
    v_metadata := v_metadata || jsonb_build_object('bank_fields', to_jsonb(v_bank_fields));
  end if;

  -- Field names only, never values: the log is append-only, so nothing written here can be erased.
  insert into public.audit_log (actor_id, org_id, event_id, action, entity, entity_id, metadata)
  values (v_user, v_org, p_event, 'event.settings_updated', 'event', p_event, v_metadata);
end $$;

revoke execute on function public.update_event_settings(uuid, integer, boolean, integer, boolean, boolean, text, jsonb) from public, anon;
grant execute on function public.update_event_settings(uuid, integer, boolean, integer, boolean, boolean, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Close the plain-table path for the seven settings. From now on the browser can read events but can
-- only change these columns through update_event_settings. The function is security definer, so the lock
-- does not affect it, and the trigger events_updated keeps setting updated_at. slug, status,
-- listed_publicly, currency, capacity and door_manual_admit keep their direct UPDATE grant (and the policy
-- that goes with it) until step 1.10 Part 2 and later steps deal with them.
-- ---------------------------------------------------------------------------
revoke update (hold_minutes, proof_required, max_entries_per_order, allow_separate, allow_group, recipient_names, bank_details_override)
  on public.events from authenticated;
