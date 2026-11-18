-- Smart Entry: lock the cover column (requirements EVT-01, EVT-04, tracker step 1.9c Part 1.3).
-- Needs 20261113130000_event_cover_set.sql (set_event_cover).
--
-- What this does
--   * Revokes the direct UPDATE grant on events.cover_image_path from authenticated. From now on the
--     browser can change the cover only through set_event_cover, which checks the path and writes the
--     audit entry. Without the lock a manager could point an event at any file.
--   * set_event_cover is security definer, so the lock does not affect it: it runs with its owner's
--     privileges, not with the caller's column grants.
--
-- What stays as it is
--   * slug, status, listed_publicly, currency and the settings keep their direct UPDATE grant (and the
--     policy that goes with it) until step 1.10.
--   * The comments in 20261112120000_events_update.sql that say cover_image_path keeps its grant were true
--     when that migration was applied; applied migrations are never edited, so they stay as they are.
--   * The trigger events_updated keeps setting updated_at.
-- ---------------------------------------------------------------------------

revoke update (cover_image_path) on public.events from authenticated;
