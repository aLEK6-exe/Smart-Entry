-- Smart Entry: organization settings (roadmap Phase 1, requirements EVT-06, tracker step 1.7 Part B).
--
-- What this adds
--   * update_organization(p_org, p_name, p_default_currency, p_bank_details): the checked, audited way
--     to change an organization's name, default currency and bank details. Same pattern as
--     change_member_role / remove_member: it checks the caller's role itself and writes the audit log.
--   * private.bank_details_shape_ok(jsonb): the shape check for bank details, kept as its own function
--     because step 1.10 (events.bank_details_override, "same fields as 1.7") needs the same rule.
--   * The browser loses its direct UPDATE grant on organizations.name, bank_details and default_currency.
--     Without that, "every change is audit-logged" would only be true for people who use the function.
--     accent_color keeps its grant (no page edits it yet). suspended_at never had one.
--
-- The rules (docs/rls-strategy.md decision 6; src/lib/org-settings.ts mirrors them)
--   * Only an owner of the organization can call it. Managers and everyone else get "not allowed".
--     Platform admins read organizations but do not change settings through the browser (they go
--     through the server with the secret key, which does not use this function).
--   * A suspended organization loses all member access (has_org_role), so its owner is refused too.
--   * name: 2 to 100 characters after trimming (the trimmed value is what is stored).
--   * currency: exactly three capital letters A-Z. NOT normalised here: the column is char(3), which
--     pads short values ('US' becomes 'US '), so the check has to be on the text that is passed in.
--   * bank_details: a jsonb object whose only keys are bank, holder, account and notes; every value a
--     string that is not blank and not longer than 100 characters (notes: 500). Lengths count
--     characters, the way length() and org-settings.ts count them. {} means "not set yet".
--   * All three values are sent every time (the form always has all of them). If nothing differs from
--     what is stored, nothing is written and nothing is audited, like giving someone the role they
--     already have.
--
-- Audit entry (action 'organization.updated', entity 'organization')
--   metadata = {"changed": [...], "bank_fields": [...]}
--   * changed: which of name, default_currency, bank_details changed, in that order.
--   * bank_fields: only when bank_details changed: which of bank, holder, account, notes differ
--     (added, changed or removed). These are KEY names. The log is append-only, so no value is ever
--     written to it, not even a bank account number.
--
-- Concurrency: the function locks the organization row (FOR NO KEY UPDATE, the same lock the team
-- functions take) and then looks at the stored values, so two owners saving at the same moment are
-- serialized and each audit entry describes a real difference. Authority is checked before the lock
-- (an outsider cannot hold up an owner) and AGAIN after it, so an owner who was removed or whose
-- organization was suspended while waiting for the lock is refused.
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; see mapOrgSettingsError):
--   not authenticated [28000] · not allowed [42501] · organization_not_found [P0002]
--   name_invalid, currency_invalid, bank_details_invalid [22023]
-- organization_not_found cannot normally be reached: a missing organization fails the first authority
-- check as "not allowed", so a stranger learns nothing about which ids exist. It is only left for the
-- case where the row disappears between that check and the lock.

-- ---------------------------------------------------------------------------
-- private.bank_details_shape_ok: true when the value is a well-formed bank details object.
-- The limits are the same numbers as BANK_DETAIL_MAX in src/lib/org-settings.ts.
-- ---------------------------------------------------------------------------
create function private.bank_details_shape_ok(p_details jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_key text;
  v_value jsonb;
  v_max integer;
  v_text text;
begin
  if p_details is null or jsonb_typeof(p_details) <> 'object' then
    return false;
  end if;

  for v_key, v_value in select e.key, e.value from jsonb_each(p_details) e loop
    v_max := case v_key
               when 'bank' then 100
               when 'holder' then 100
               when 'account' then 100
               when 'notes' then 500
             end;
    if v_max is null then
      return false;                       -- a key that is not one of the four
    end if;
    if jsonb_typeof(v_value) <> 'string' then
      return false;
    end if;
    v_text := v_value #>> '{}';
    if v_text !~ '\S' or length(v_text) > v_max then
      return false;                       -- blank (empty fields are left out, never stored as "") or too long
    end if;
  end loop;

  return true;
end $$;

-- ---------------------------------------------------------------------------
-- update_organization
-- ---------------------------------------------------------------------------
create function public.update_organization(
  p_org uuid,
  p_name text,
  p_default_currency text,
  p_bank_details jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_name text := btrim(p_name, E' \t\r\n');
  v_old public.organizations%rowtype;
  v_changed text[] := '{}';
  v_bank_fields text[] := '{}';
  v_field text;
  v_metadata jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Authority first, before looking at the input or taking any lock.
  if p_org is null or not private.has_org_role(p_org, array['owner']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if v_name is null or length(v_name) not between 2 and 100 then
    raise exception 'name_invalid' using errcode = '22023';
  end if;
  if p_default_currency is null or p_default_currency !~ '^[A-Z]{3}$' then
    raise exception 'currency_invalid' using errcode = '22023';
  end if;
  if not private.bank_details_shape_ok(p_bank_details) then
    raise exception 'bank_details_invalid' using errcode = '22023';
  end if;

  -- One settings or team change at a time per organization, then look at the stored values.
  select * into v_old from public.organizations o where o.id = p_org for no key update;
  if not found then
    raise exception 'organization_not_found' using errcode = 'P0002';
  end if;

  -- Authority again, now that the lock is ours (a removal or a suspension may have committed meanwhile).
  if not private.has_org_role(p_org, array['owner']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if v_name <> v_old.name then
    v_changed := array_append(v_changed, 'name');
  end if;
  if p_default_currency <> v_old.default_currency::text then
    v_changed := array_append(v_changed, 'default_currency');
  end if;
  if p_bank_details <> v_old.bank_details then
    v_changed := array_append(v_changed, 'bank_details');
    foreach v_field in array array['bank', 'holder', 'account', 'notes'] loop
      if (p_bank_details -> v_field) is distinct from (v_old.bank_details -> v_field) then
        v_bank_fields := array_append(v_bank_fields, v_field);
      end if;
    end loop;
  end if;

  -- Nothing differs: no write, no audit entry.
  if cardinality(v_changed) = 0 then
    return;
  end if;

  update public.organizations o
     set name = v_name,
         default_currency = p_default_currency,
         bank_details = p_bank_details
   where o.id = p_org;

  v_metadata := jsonb_build_object('changed', to_jsonb(v_changed));
  if cardinality(v_bank_fields) > 0 then
    v_metadata := v_metadata || jsonb_build_object('bank_fields', to_jsonb(v_bank_fields));
  end if;

  -- Field names only, never values: the log is append-only, so nothing written here can be erased.
  insert into public.audit_log (actor_id, org_id, action, entity, entity_id, metadata)
  values (v_user, p_org, 'organization.updated', 'organization', p_org, v_metadata);
end $$;

revoke execute on function public.update_organization(uuid, text, text, jsonb) from public, anon;
grant execute on function public.update_organization(uuid, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Close the plain-table path. From now on the browser can read organizations but can only change
-- name, default currency and bank details through update_organization. Only accent_color keeps a
-- direct UPDATE grant (and the owner/admin update policy that goes with it).
-- ---------------------------------------------------------------------------
revoke update (name, bank_details, default_currency) on public.organizations from authenticated;
