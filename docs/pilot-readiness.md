# Pilot readiness

The standard production build uses the bundled Latin variable fonts from Fontsource 5.3.0. The scanner route stays on system fonts.

## Local database drill

With the current migrations applied to the local Supabase stack, run:

```sh
npm run check
npm run db:test
bash scripts/pilot-db-drill.sh
```

The drill reads schema from the local Smart Entry container, creates two temporary databases, loads synthetic data, and removes the databases and dumps on exit. It uses the cluster's existing roles and excludes the `pg_cron` extension from the scratch databases.

- Ten simulated scanner users call the real sync RPC concurrently. The fixture has 10,000 issued entries and commits 100 batches of 100 admissions. Check for 100 successful transactions, ten registered devices, exactly one admission per ticket, and zero over-admission alerts.
- Ten concurrent recovery calls ask for the same order. Check that exactly one call gets the delivery claim before any mail log exists.
- Restore the synthetic database into the second database. The drill asserts the same event, ledger totals, and public access rules in both databases. It also verifies that anonymous clients can read the agenda projection and lack direct order or recovery-claim access.
- The existing database suite runs two further 50-connection checkout tests. It verifies the stock boundary for both one-entry requests and orders with more than one entry.

The cloud drill processed all 100 scan batches at about 15.5 batches/s with an average batch latency of 645 ms, and all ten recovery requests completed. Use these figures as a local reference under the measured workload. Phone scan latency and hosted concurrency still need separate measurements.

## Payment-proof retention

Apply the retention migration and set a server-only `CRON_SECRET`. Leave the secret empty to disable the endpoint. `PAYMENT_PROOF_RETENTION_DAYS` defaults to 90 days, measured from the later of the event end and proof upload. An upload after the event receives the full configured window.

1. Send an authenticated `GET /api/cron/payment-proof-retention` in staging. Use the configured secret in the `Authorization: Bearer` header. The response reports counts for up to 50 candidates. Preview leaves files and metadata in place.
2. Review the preview and schedule authenticated `POST` requests from the maintenance scheduler. A successful batch removes the private objects through Supabase Storage and then removes the corresponding proof metadata. If `batchFull` is true, the scheduler can send another request to drain the backlog.
3. Alert on a non-success HTTP status. Failed Storage and metadata operations keep the proof marked for retry. A later call can finish an already-deleted object. Investigate invalid paths in the database before editing or resuming those records.

Validate the configured deadline and scheduler in staging before enabling scheduled deletion on the live deployment. The job handles attached proofs. Objects left unattached by a failed upload require separate reconciliation. Backup retention follows the backup policy.

## Staging backup and recovery

1. Confirm daily Supabase database backups, the configured retention period, and access for the person responsible for recovery. Record the last successful backup time and expected recovery point.
2. Restore a backup to an isolated staging project. Record elapsed time and compare its latest order, ticket, scan, and audit timestamps with the chosen recovery point. Verify migrations, JWT roles, auth, and scheduled jobs including hold expiry.
3. Restore Storage object bytes through the configured backup process. Check one public cover and one private payment proof with a signed URL. Check the proof remains inaccessible without authorization. The local drill verified a synthetic proof restore byte for byte and confirmed it could be read by the organizer through a signed URL.
4. Restore application configuration and signing-key access through the environment or secret manager. Verify a ticket issued before the backup against the restored key ring. Verify that a new staging purchase can be approved, emailed, and scanned.
5. Confirm the checkout and scanner monitoring routes, escalation contact, and log handling. Redact order and ticket bearer URLs from logs and reports.
6. Record the measured recovery point and restore time with the result. Keep staging email recipients and alert destinations isolated from real buyers.

## Real-device and dead-zone acceptance

Use a staging event with two gates, assigned staff accounts, one separate-ticket order, and one group-pass order. Include an approved order after the initial pack download and add a second device to generate a deliberate duplicate. Run the [organizer checklist](organizer-pilot-checklist.md) on an installed iPhone PWA and on a mid-range Android phone. Repeat installation and offline reload on a second Android device.

| Measurement | Pass evidence |
|---|---|
| Installed scanner and camera | Each device opens the installed scanner, starts the camera, and reports a prepared event pack. |
| Offline reload | With airplane mode enabled, close and reopen the installed scanner, then admit a valid ticket and confirm a used ticket is declined. |
| Group admission | Admit part of a group, admit the remainder, and verify the next attempt is declined with the expected counts. |
| Reconciliation | Sync all devices. Verify the deliberate duplicate and expected over-admission warning, and compare event totals with the scan export. |
| Offline speed | Record device model, OS, browser, and timestamps for QR decode and result display. The offline decision target is under 200 ms at p95. Typical scan-to-result should take under 1 s. |
| Buyer experience | Check checkout from WhatsApp and Instagram and measure event-page LCP over 4G on the mid-range Android phone. The target is under 3 s. |

Capture redacted evidence only. Record any check that was skipped and run it before treating the pilot as ready.
