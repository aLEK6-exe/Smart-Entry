# Data retention: what runs, and what you must schedule

Date: 2026-11-28 · Requirement: NFR-07 · Promise: `docs/legal/privacy.es.md`, section 7

The privacy policy says buyers' data does not stay forever. Two things make that true. One runs by itself. **The other does not, and has to be scheduled on the server.**

## What is deleted, and when

"After the event" is counted from the event's end date, whatever its status (a cancelled event ages the same way).

| What | When | Who does it |
|---|---|---|
| Payment proof files, and their rows | 90 days after the event | **The endpoint** (needs a timer) |
| The IP address an order was placed from | 90 days after the event | The database, daily |
| "Recover your orders" attempts (an IP and a time) | 90 days after the attempt | The database, daily |
| Who the buyer was: name, e-mail, phone, ID number, holder names, and the free-text reject and void reasons | 24 months after the event | The database, daily |

After 24 months the order, its lines, its tickets and its scans **stay**, so sales and door reports still add up. Only the person is removed: the name, phone and ticket holder read `—`, and the e-mail reads `deleted@smartentry.invalid`. The app never sends mail to that address.

The periods live in one place, `private.retention_window` in `supabase/migrations/20261219120000_data_retention.sql`. They apply to the whole platform, not per organization. Changing one means a new migration, and changing the privacy policy to match.

## 1. The database part (nothing to do)

`public.apply_data_retention()` runs every day at 06:17 UTC (03:17 in Asunción and São Paulo) through pg_cron, under the job name `smartentry-data-retention`. The migration schedules it, locally and on hosted Supabase alike.

To see that it ran:

```sql
select start_time, status, return_message
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'smartentry-data-retention')
order by start_time desc
limit 10;
```

## 2. The proof files (you must schedule this)

SQL cannot delete a file from Supabase Storage, so the proof files are removed by the application: `POST /api/cron/retention`. It asks the database which proofs are due, removes those files, then deletes their rows, and also runs the database part and reports its counts.

**Until a timer calls this endpoint, proof files are never deleted.**

Set-up, once per deployment:

1. Set `CRON_SECRET` in the server's environment to a long random value (at least 16 characters). With no secret the endpoint answers 503 to everyone.
2. Call the endpoint once a day with that secret. With curl:

   ```sh
   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://YOUR-DOMAIN/api/cron/retention
   ```

   Any scheduler works: a systemd timer or a crontab line on the server, or the hosting provider's own scheduled jobs. Pick an hour when no event is running.

What it answers:

```json
{ "proofs_deleted": 0, "proofs_complete": true, "ips_cleared": 0, "link_attempts_deleted": 0, "orders_anonymized": 0 }
```

- `200`: done. `proofs_complete: false` means it stopped at its limit (4,000 proofs per call) with more still due; the next call continues.
- `500` with an `error`: something failed part-way. The counts say what was done before it. Nothing is left half-deleted: a file that could not be removed keeps its row and is tried again next time. Calling again is always safe.
- `401`: wrong or missing secret. `503`: no secret configured.

## What this does not cover

- **Event cover images** are not personal data and are not deleted.
- **Team members' accounts, bank details and the activity log** are not on a timer. The policy says they are kept while the organization exists; closing an organization or an account is done by hand, on request.
- **The 24-month anonymization cannot be undone.** Backups older than the run still hold the data until they rotate out.
- **Free text an organizer typed elsewhere** (an event's description, an alert's note) is not touched.

## How it was checked (2026-11-28)

- `supabase/tests/database/data_retention.test.sql` (32 assertions): what is due and what is not at 80 days, 100 days and 25 months; what anonymizing takes and leaves; a second run does nothing; only the server may call it.
- `src/lib/data-retention.test.ts`: files are removed before rows, a failed removal keeps the rows, the run is bounded, the secret check.
- On the local stack the endpoint answered 401 without the secret, 503 with none configured, and 200 with zeros (no local event is 90 days old).
- **Not exercised: removing a real file from storage.** No local proof is old enough, and making one meant writing test rows straight into the database.
