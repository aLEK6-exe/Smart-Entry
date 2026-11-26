# Codex development handoff

Continue SmartEntry from the existing Git working history. Read AGENTS.md, requirements.md (section 0), docs/rls-strategy.md, and relevant installed Next.js guides before editing.

## Checkpoint
- Step 3.8 complete (scanner admission undo and reconciliation).
- Step 4.1A complete: database authorization migration 20261206120000_role_enforcement.sql, 2,049 database assertions in 32 files. Earlier scanner undo migration 20261205120000_scan_undo.sql also applied on the Windows development database.
- Step 4.1B and 4.1C complete: buyer proof, checkout signer, resend, ticket claims and private Storage permissions have focused regressions. Emailed bearer links use the configured site URL. See the Step 4.1 section of `docs/rls-strategy.md` for the authorization boundaries and remaining cooldown race.
- Step 4.1 validation on Node 26 passed: 2,100 application tests (93 files), 2,061 database assertions (32 files), standard production build and 7 Playwright tests.
- Step 4.2 complete: migration `20261207120000_rrpp_attribution.sql` applied to local Supabase. Email-bound invitation drafts, personal event links, checkout attribution, review-queue filtering and organizer reassignment are implemented. Final validation passed on Node 26 with 2,113 application tests, 2,086 database assertions, the standard production build and 7 Playwright tests. Local Chromium also verified a real attributed purchase and the role-gated screens with temporary fixtures.
- Steps 4.3 through 4.5 are complete on main. The requirements record validation for RRPP sales and sharing, ticket access and commissions, and the event dashboard and Analytics.
- Step 5.1 is complete on main. The public agenda and the organizer's audited preference use `20261213120000_public_agenda.sql`, applied to local Supabase. The full application, database and browser suites passed. Mobile Chromium also verified the organizer setting and public filters against local Supabase.
- Step 5.2 is complete. The agenda supports deployment-level branding, with an Under Access preset and independent name, logo and color overrides. See the README for configuration.
- Step 5.3 is complete. Existing platform administrators can open the moderation back-office from the dashboard. The migration adds audited event overrides and organization suspension with reversal controls. The migration and all suites passed locally, including a seeded mobile moderation flow.

## Next tasks
1. Finish Step 6.1 Part E. The email cooldown can admit two recoveries at once, ingress rate limits are not in place, and ten scanners uploading together have not been measured. Parts A–D are on the branch: the alert update lock, `docs/ops/signing-key-rotation.md`, `scripts/backup-restore-drill.mjs`, and `scripts/load-event-pack.sql`.
2. The Daylight UI rollout is paused. Do not continue it until the owner asks. The stopping point is `docs/superpowers/plans/2026-11-26-ui-redesign-where-we-left-off.md`.
3. Validate the application and database, then update `requirements.md` after each completed milestone.

## Environment
Use npm ci. CI uses Node 26; inspect package.json and .github/workflows/ci.yml. Use .env.example as the configuration template. Never commit real credentials or signing keys. Generate fresh development signing keys with npm run keys:gen. Configure an isolated development/test Supabase environment; cloud Codex does not inherit the Windows database, .env files or running services. Do not connect to or reset the existing Windows or production database. Local Supabase/Docker availability in cloud must be verified; report blocked DB/browser checks explicitly.

## Working rules
Preserve history and existing work. No database reset, production deployment, unrelated file changes or edits to .workbuddy-ai. Do not mark unvalidated work complete. After each validated milestone, commit the step, push its branch, merge it into main on GitHub, and verify the remote result. Follow the repository's branch rules and keep commits scoped to the milestone.
