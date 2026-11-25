# Codex development handoff

Continue SmartEntry from the existing Git working history. Read AGENTS.md, requirements.md (section 0), docs/rls-strategy.md, and relevant installed Next.js guides before editing.

## Checkpoint
- Step 3.8 complete (scanner admission undo and reconciliation).
- Step 4.1A complete: database authorization migration 20261206120000_role_enforcement.sql, 2,049 database assertions in 32 files. Earlier scanner undo migration 20261205120000_scan_undo.sql also applied on the Windows development database.
- Step 4.1B in progress: order and alert resource binding, 43 additional authorization tests, buyer proof upload signed-order-token authorization, signing configuration preflight before checkout reserves stock, email cooldown read fail-closed, ticket claim binding. Latest npm run check passed (2,067 tests in 88 files). The buyer fixes still need focused regression tests.
- Step 4.1C pending: role-by-role regression, security documentation, final verification.
- Previous browser baseline: 7 Playwright tests passed before the latest buyer changes; production build passed at Step 3.8. Do not claim these were rerun for the latest changes.

## Next tasks
1. Review the latest buyer authorization changes and add focused tests (missing/invalid/cross-order token, event mismatch, storage never called on refusal, valid token, signer absent/mismatched, email cooldown query failure, ticket claims).
2. Finish the privileged-client and role-enforcement audit; verify real RLS/resource bindings, not just mocked tests. Consider resend cooldown concurrency, document residual risks.
3. Update docs/rls-strategy.md and permissions coverage; run npm run check, db:test, e2e and build when environment supports them.
4. Update requirements.md after validated milestones; complete 4.1 before 4.2 RRPP invitations and attribution.

## Environment
Use npm ci. CI uses Node 26; inspect package.json and .github/workflows/ci.yml. Use .env.example as the configuration template. Never commit real credentials or signing keys. Generate fresh development signing keys with npm run keys:gen. Configure an isolated development/test Supabase environment; cloud Codex does not inherit the Windows database, .env files or running services. Do not connect to or reset the existing Windows or production database. Local Supabase/Docker availability in cloud must be verified; report blocked DB/browser checks explicitly.

## Working rules
Preserve history and existing work. No database reset, production deployment, unrelated file changes or edits to .workbuddy-ai. Do not mark unvalidated work complete. Commit/push only when explicitly requested by the user. Use reviewable diffs and substantial validated batches.
