# Codex development handoff

Continue SmartEntry from the existing Git working history. Read AGENTS.md, requirements.md (section 0), docs/rls-strategy.md, and relevant installed Next.js guides before editing.

## Checkpoint
- Step 3.8 complete (scanner admission undo and reconciliation).
- Step 4.1A complete: database authorization migration 20261206120000_role_enforcement.sql, 2,049 database assertions in 32 files. Earlier scanner undo migration 20261205120000_scan_undo.sql also applied on the Windows development database.
- Step 4.1B and 4.1C complete: buyer proof, checkout signer, resend, ticket claims and private Storage permissions have focused regressions. Emailed bearer links use the configured site URL. See the Step 4.1 section of `docs/rls-strategy.md` for the authorization boundaries and delivery-claim behavior.
- Step 4.1 validation on Node 26 passed: 2,100 application tests (93 files), 2,061 database assertions (32 files), standard production build and 7 Playwright tests.
- Step 4.2 complete: migration `20261207120000_rrpp_attribution.sql` applied to local Supabase. Email-bound invitation drafts, personal event links, checkout attribution, review-queue filtering and organizer reassignment are implemented. Final validation passed on Node 26 with 2,113 application tests, 2,086 database assertions, the standard production build and 7 Playwright tests. Local Chromium also verified a real attributed purchase and the role-gated screens with temporary fixtures.

- Steps 4.3–4.5 complete. See the tracker for RRPP sales, commissions, and event analytics.
- Steps 5.1–5.2 complete. Migration `20261213120000_public_agenda.sql` adds the public agenda projection and organizer opt-in. Directory branding is configured in `.env.example`.

- Step 5.3 complete. Migration `20261214120000_platform_moderation.sql` adds the audited admin moderation RPCs. Mobile Chromium verified unlisting, suspension, reinstatement, and restoration of agenda eligibility.
- Step 6.1 local hardening complete. Reproduce the 10,000-admission load and synthetic restore with `bash scripts/pilot-db-drill.sh`. See [pilot readiness](pilot-readiness.md) for staging and real-device checks.
- NFR-07 payment-proof retention is implemented. Local Supabase verified Storage deletion, interrupted-run recovery, and preservation of recent files. The scheduled job needs staging validation and operator configuration.
- Step 6.3 has a Spanish organizer checklist and policy drafts for local review.

## Next tasks
Complete the staging backup and recovery checks, then run the installed-PWA device matrix before scheduling the pilot. Confirm organizer details and obtain local review of the policy drafts.

## Environment
Use npm ci. CI uses Node 26; inspect package.json and .github/workflows/ci.yml. Use .env.example as the configuration template. Never commit real credentials or signing keys. Generate fresh development signing keys with npm run keys:gen. Configure an isolated development/test Supabase environment; cloud Codex does not inherit the Windows database, .env files or running services. Do not connect to or reset the existing Windows or production database. Local Supabase/Docker availability in cloud must be verified; report blocked DB/browser checks explicitly.

## Working rules
Preserve history and existing work. No database reset, production deployment, unrelated file changes or edits to .workbuddy-ai. Do not mark unvalidated work complete. Commit/push only when explicitly requested by the user. Use reviewable diffs and substantial validated batches.
