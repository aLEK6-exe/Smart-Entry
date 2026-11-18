-- ---------------------------------------------------------------------------
-- Event cover images, storage side (step 1.9c Part 1.1).
--
-- The public bucket `event-covers` holds one optional cover image per event. The public page /e/{slug} and
-- the WhatsApp link preview must load it without signing in, so the bucket is PUBLIC: reading a public
-- object goes through the Storage "public" route and does not use RLS at all. The policies below are only
-- about who may WRITE (and the narrow SELECT that deleting needs).
--
-- Object names are `{event_id}/{file}`, where {file} is a random UUID (gen_random_uuid() as text) plus
-- `.jpg`, `.png` or `.webp`. Every upload gets a NEW name and an object is never overwritten (there is no
-- UPDATE policy), so a replaced cover can never be served from a stale cache.
--
-- Who may upload and delete: an active owner or manager of the event's organization, through
-- private.has_event_role (so a removed member and a member of a suspended organization fail by themselves).
-- Platform admins are NOT included: they go through the server with the secret key, as in 1.7 to 1.9a.
--
-- Policies (all `to authenticated`; anon has none and can do nothing):
--   INSERT  upload a new file.
--   DELETE  remove a file.
--   SELECT  the same rule and nothing wider. The Storage API's `remove` runs a DELETE with a WHERE on
--           bucket_id and name, and PostgreSQL applies the SELECT policy to a row that a WHERE or RETURNING
--           clause reads, so without a SELECT policy `remove` deletes nothing and reports no error. (From
--           the Storage and PostgreSQL docs; the Storage API itself was NOT run when this was written.)
--           This is not a general listing right: a member sees only files of events they manage.
--   no UPDATE policy: nobody can overwrite or rename an object.
--
-- Not solved here, on purpose:
--   * An upload whose set_event_cover call never ran (Part 1.2) leaves an unused file in the bucket. A
--     cleanup job comes later.
--   * Deleting an event (step 1.10) does not delete its files.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-covers', 'event-covers', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- True for exactly `{event uuid}/{uuid}.jpg|png|webp` (two segments, nothing else) when the caller is an
-- owner or manager of that event. Same shape as private.can_read_proof_object.
create function private.can_manage_cover_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
      then private.has_event_role(split_part(p_name, '/', 1)::uuid, array['owner','manager'])
    else false
  end
$$;

create policy "event-covers: owners and managers upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'event-covers' and private.can_manage_cover_object(name));

create policy "event-covers: owners and managers delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'event-covers' and private.can_manage_cover_object(name));

create policy "event-covers: owners and managers read" on storage.objects
  for select to authenticated
  using (bucket_id = 'event-covers' and private.can_manage_cover_object(name));
