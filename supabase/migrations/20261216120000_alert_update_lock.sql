-- Step 6.1. The browser could update over_admission_alerts directly. The row policy
-- limited that to an owner or manager, but a direct update writes no audit row and can
-- skip the note rule the acknowledge and resolve doors enforce.
--
-- acknowledge_alert and resolve_alert are security definer, so they keep writing the
-- row with the table owner's privileges. The app calls only those two functions.
-- The UPDATE policy stays in place; without this grant it cannot be used.

revoke update on public.over_admission_alerts from public, anon, authenticated;
