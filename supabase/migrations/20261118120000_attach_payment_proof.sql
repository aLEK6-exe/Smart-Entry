-- Smart Entry: attaching an uploaded payment proof to its order (requirements ORD-04, ORD-15;
-- tracker step 2.3, together with src/lib/payment-proof.ts and the proof half of the checkout
-- confirmation).
--
-- WHAT THIS ADDS
--   * public.attach_payment_proof(p_order, p_storage_path, p_mime_type, p_size_bytes, p_file_hash):
--     the one and only way a payment proof comes into the database. In ONE transaction, under the
--     order's row lock, it re-checks that the order may still take a proof and that the path names
--     this order's folder, writes the payment_proofs row, moves the order to `proof_submitted`
--     (the trigger orders_updated maintains updated_at), and returns {id, status}. The FILE is not
--     moved by this function: the caller (the proof action, through the secret-key client of 2.1)
--     stores it in the private bucket FIRST and deletes it again when this call fails, so a row
--     without its file cannot happen from the app, and a file without a row lives only as long as
--     that same delete (a later cleanup job may sweep the rest). This differs from
--     set_event_cover, which re-checks the object exists: there the organizer can delete a cover
--     themselves at any time; here the only writer is the action, in the same breath.
--   * A unique index on payment_proofs(storage_path): the referee behind storage_path_taken. Every
--     upload gets a fresh UUID file name, so a violation "will not happen from the app" — the same
--     shape as create_order's reference_collision — but the database still refuses what the app
--     would never send: one path, one row.
--   * The browser gets no new grants of any kind: `anon` and `authenticated` cannot call the
--     function, and they have no INSERT policy on the bucket either (schema v0 gave the review
--     roles a READ policy and nothing else). The anonymous buyer never talks to Storage or to the
--     database directly; only `service_role` can call this function, so the secret-key client is
--     the only door, exactly like create_order (2.1).
--
-- THE RULES, in the order they are checked (the first problem is the one reported; the list is the
-- one src/lib/payment-proof.ts maps, payment-proof-sql.test.ts pins it):
--   * The parameters, before anything that touches the database (a bad request never takes a lock).
--     The mime type must be exactly one of the four the bucket accepts — 'image/jpeg',
--     'image/png', 'image/webp', 'application/pdf' (mime_invalid; no SVG, no GIF, no HEIC, the
--     same list as the bucket's allowed_mime_types and as PROOF_MIME in payment-proof.ts). The
--     size must be 1 to 10485760 bytes (size_invalid; the bucket's file_size_limit and the table's
--     own check). The hash must be 64 lower-case hex digits (hash_invalid; sha-256, the column's
--     own check and ORD-15's key).
--   * The storage path, still before any read: exactly three segments
--     {event_id}/{order_id}/{file}, all three lower-case UUIDs, the file ending `.jpg`, `.png`,
--     `.webp` or `.pdf` — and the SECOND segment must be p_order itself. All of that is one
--     message, storage_path_invalid, so a path that names any other order's folder is refused
--     before the order is even read.
--   * The order, locked (for no key update, the row 2.5's review and 2.8's expiry job take too):
--     it must exist (order_not_found), its status must be one that takes a proof —
--     `pending_payment` (the first upload), `proof_submitted` (the buyer corrects a mistaken
--     upload before the review) or `rejected` (the buyer pays again, ORD-15's re-upload path) —
--     and everything else answers order_closed (approved, expired, voided: an approved order is
--     being fulfilled and an expired or voided one is finished, so no proof of it is ever looked
--     at again), and its hold must still run: expires_at in the future (hold_expired; a rejected
--     order holds its stock until the hold elapses, exactly as create_order wrote it, and this
--     refuses what 2.8's job is about to expire anyway). A null p_order answers order_not_found
--     like an unknown one, so no id can be probed.
--   * The path's FIRST segment, after the read: it must be the locked order's own event (the same
--     storage_path_invalid; checked here because only now the event is known). The read policy of
--     schema v0 walks that segment, so a row whose folder names another event would show itself
--     to that other event's team — this check is what makes that impossible.
--
-- WHAT IT WRITES AND RETURNS
--   * payment_proofs: one row — order_id, event_id (both from the locked order, never from the
--     form), the path, the hash, the mime, the size. Several rows per order are the DESIGN: the
--     table keeps the history (a first proof, the rejected one, the re-upload), and the review
--     queue (2.5) shows the newest as the one to review. The file hash is NOT checked for
--     duplicates here and never refuses an upload: ORD-15's duplicate warning is computed by the
--     queue from payment_proofs_hash_idx, across orders, and shown to the organizer there —
--     the same screenshot sent for two orders is exactly what the queue wants to SEE, not to block.
--   * orders: status 'proof_submitted' (from pending_payment, rejected or proof_submitted alike;
--     the update is under the lock, so it cannot race a review or the expiry job).
--   * Returns one jsonb: {id: the new proof row's id, status: 'proof_submitted'} — what the action
--     needs to answer, and nothing else.
--
-- SECURITY. security definer, set search_path = '', every name qualified, exactly like create_order:
--   the caller IS the server (service_role, the secret-key client), there is no auth.uid() to check,
--   and the function's own checks are the whole of its authority. Revoked from public, anon and
--   authenticated; granted to service_role only.
--
-- NOT here yet, on purpose: reviewing, approving and rejecting (2.5), ticket issuance (2.6) and
--   the emails (2.7), the hold-expiry job (2.8), proof retention and deletion (NFR-07, a later job),
--   the audit log and the email row (the buyer is anonymous; the organizer's trail starts at 2.5),
--   and the storage upload itself (the action's business, above).
--
-- Error messages the app maps to friendly text (SQLSTATE in brackets; payment-proof.ts writes the map):
--   mime_invalid, size_invalid, hash_invalid, storage_path_invalid [22023]
--   order_not_found [P0002] · order_closed [55000] · hold_expired [22023]
--   storage_path_taken [23505]

create unique index payment_proofs_storage_path_key on public.payment_proofs (storage_path);

create function public.attach_payment_proof(
  p_order uuid,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes bigint,
  p_file_hash text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_event uuid;
  v_status public.order_status;
  v_expires timestamptz;
  v_proof_id uuid;
begin
  -- The parameters first: nothing here reads the database, so a bad request never takes a lock.
  if p_mime_type is null
     or p_mime_type not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  then
    raise exception 'mime_invalid' using errcode = '22023';
  end if;
  if p_size_bytes is null or p_size_bytes not between 1 and 10485760 then
    raise exception 'size_invalid' using errcode = '22023';
  end if;
  if p_file_hash is null or p_file_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'hash_invalid' using errcode = '22023';
  end if;

  -- The path: three segments, all lower-case UUIDs, the last one a proof file — and the second
  -- segment must name THIS order, all before the order is read (see the header).
  if p_storage_path is null
     or p_storage_path !~ ('^'
       || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
       || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
       || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
       || '\.(jpg|png|webp|pdf)$')
     or split_part(p_storage_path, '/', 2) <> p_order::text
  then
    raise exception 'storage_path_invalid' using errcode = '22023';
  end if;

  -- The order, locked: the row the review (2.5) and the expiry job (2.8) take too, so the status
  -- read and the status write below are one move against both.
  select o.event_id, o.status, o.expires_at into v_event, v_status, v_expires
  from public.orders o
  where o.id = p_order
  for no key update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;
  if v_status not in ('pending_payment', 'proof_submitted', 'rejected') then
    raise exception 'order_closed' using errcode = '55000';
  end if;
  if v_expires is null or v_expires <= now() then
    raise exception 'hold_expired' using errcode = '22023';
  end if;

  -- The path's first segment: the locked order's own event, the folder the read policy walks.
  if split_part(p_storage_path, '/', 1) <> v_event::text then
    raise exception 'storage_path_invalid' using errcode = '22023';
  end if;

  -- The row. A storage path is taken once in the whole table (the unique index above); from the
  -- app this cannot happen, because every upload draws a fresh UUID file name.
  v_proof_id := gen_random_uuid();
  begin
    insert into public.payment_proofs (id, order_id, event_id, storage_path, file_hash, mime_type, size_bytes)
    values (v_proof_id, p_order, v_event, p_storage_path, p_file_hash, p_mime_type, p_size_bytes);
  exception
    when unique_violation then
      raise exception 'storage_path_taken' using errcode = '23505';
  end;

  update public.orders set status = 'proof_submitted' where id = p_order;

  return jsonb_build_object('id', v_proof_id, 'status', 'proof_submitted');
end $$;

revoke execute on function public.attach_payment_proof(uuid, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.attach_payment_proof(uuid, text, text, bigint, text) to service_role;
