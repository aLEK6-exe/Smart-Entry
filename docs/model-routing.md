# Model routing decisions (per step)

Decided: 2026-11-18. Scope: every unchecked step in `requirements.md`.

The candidate set given was "GLM-5.3 / DeepSeek V4.1 Flash / GLM-5.3 / Kimi-K3" — GLM-5.3 appears twice, so the effective candidates are three:

| Agent | Route to it when |
|---|---|
| **GLM-5.3** | Correctness is load-bearing: SQL/RLS and transaction reasoning, money math, crypto/tokens, security-sensitive doors, state machines, debugging a stuck or subtle failure, and careful bilingual (ES/EN) writing. The default for anything that can lose money or let the wrong person in. |
| **DeepSeek V4.1 Flash** | Fast and cheap: pattern-following work on pages/forms/checklists that reuse an existing house pattern (dashboard pages, share buttons, public read-only pages, ops checklists, config-only DNS steps). |
| **Kimi-K3** | Long-context breadth: whole-repo or cross-module work with no single tricky kernel — combinatorial test matrices, big test-file authoring, cross-source reconciliation, aggregation dashboards, full-codebase audits. |

Escalation rule: if Flash or Kimi stalls two rounds on a step (a wrong approach, not a wrong typo), the step escalates to GLM-5.3 for the remainder of that part. Never de-escalate mid-part.

## Decisions per step

| Step | Title | Agent | Rationale |
|---|---|---|---|
| 0.5 | Go/no-go on real iPhone + two Androids | DeepSeek V4.1 Flash | Human field test; the agent's job is the checklist and the record, not the verdict. |
| 0.6 | Email domain setup (SPF/DKIM/DMARC) | DeepSeek V4.1 Flash | "Only DNS work": generate records, verify, wait for reputation. Small and mechanical. |
| 1.9a | Event edit, backend (helpers + database) | GLM-5.3 | SQL door + RLS + drift pinners in the house's strict pattern; a wrong policy is a leak. |
| 1.9b | Event edit page | GLM-5.3 | 404-for-non-managers rule, form + action wiring, dense message files in two languages. |
| 1.9c | Event cover image (public bucket, upload, replace, remove) | GLM-5.3 | Storage policies and replace/remove are permission-sensitive; four parts with image handling. |
| 2.7 | Ticket email + web ticket page — finish validation, tick, notes | GLM-5.3 | Parts 1–5 are committed; what's left is debugging the hung OTP verify and the hand test — exactly a "stuck failure" case. |
| 2.8 | Hold-expiry job, extend and reopen | GLM-5.3 | Cron + `select ... for update` + state transitions; concurrency reasoning, no second opinion allowed. |
| 2.9 | Comp/cash orders, voiding, CAPTCHA, rate limits, audit log | GLM-5.3 | Money + abuse surfaces + an audit trail that must be append-only and honest. |
| 3.1 | Staff invite page + install guide | DeepSeek V4.1 Flash | Reuses step 1.5's invite pattern plus help copy from the appendix. |
| 3.2 | Event pack and "Prepare for offline" screen | Kimi-K3 | Broad cross-module serialization (events, types, tickets, keys) with a client-bundle budget; breadth over depth. |
| 3.3 | Scanner UI and offline decision (green/red/amber) | GLM-5.3 | The decision logic, latency paths and edge cases are the product; camera + offline UX correctness. |
| 3.4 | Local scan log and sync engine (idempotent upload, conflicts, revocations) | GLM-5.3 | The hardest correctness problem in the codebase: idempotence, conflict resolution, revocation replay. Kimi-K3 as fallback if it needs whole-repo sweeps. |
| 3.5 | Manual lookup, counters, gates, multi-device | Kimi-K3 | Many surfaces that must stay coherent across devices; no single tricky kernel. |
| 3.6 | Reconciliation report + CSV | Kimi-K3 | Cross-source joins (local scan logs vs server), long-form report and export generation. |
| 3.7 | Playwright offline tests | Kimi-K3 | Long test files, many scenarios, heavy context; patterns once learned repeat. |
| 4.1 | Role enforcement pass + authorization tests for every role | Kimi-K3 | Combinatorial matrix: every role × every route; breadth is the whole job. |
| 4.2 | RRPP invite, unique code and link, order attribution | GLM-5.3 | Uniqueness, attribution integrity and link forgery resistance are correctness-critical. |
| 4.3 | RRPP dashboard (own orders only) + WhatsApp share | DeepSeek V4.1 Flash | Reuses the 1.15 share button and the existing dashboard patterns; RLS already does the guarding. |
| 4.4 | RRPP-only ticket types, commission rules, CSV statement | GLM-5.3 | Commission math is money; rounding and currency (PYG) rules must be exact. |
| 4.5 | Event dashboard and Analytics tab | GLM-5.3 | Aggregation SQL with over-admission warnings (DLV/UX) — a wrong query is a wrong business decision. |
| 5.1 | `/agenda` with filters; opt-in toggle per event | DeepSeek V4.1 Flash | Public read-only page following the 1.14/1.15 patterns; one toggle in event edit. |
| 5.2 | Directory branding (Under Access) | DeepSeek V4.1 Flash | Styling and copy only; no logic. |
| 5.3 | Platform-admin back-office: unlist, suspend | GLM-5.3 | New privileged surface — privilege-escalation risk demands the careful reviewer. |
| 6.1 | Security review, load tests, backup/restore drill | Kimi-K3 | Full-codebase audit is the definition of a long-context job; pair findings with GLM for anything exploitable. |
| 6.2 | Dead-zone field test and real-device matrix | DeepSeek V4.1 Flash | Runbooks, matrices and result recording; execution is human. |
| 6.3 | Terms, privacy, refund template; onboarding guide | GLM-5.3 | Legal-adjacent bilingual writing where wording is the deliverable. |
| 6.4 | Pilot event (100–300 attendees) + fix-list sprint | GLM-5.3 | Mixed live debugging under time pressure; triage judgment. |
| 7.1 | Soft launch with 3–5 organizers | DeepSeek V4.1 Flash | Ops checklists, monitoring notes, rollout steps. |
| 7.2 | Event-day support playbook | GLM-5.3 | Judgment-heavy writing: what to do when the door fails mid-event. |
| 7.3 | Public announcement and weekly review cadence | DeepSeek V4.1 Flash | Announcement drafts and a repeating review routine. |

Tally: GLM-5.3 × 15 · Kimi-K3 × 6 · DeepSeek V4.1 Flash × 8 (27 steps: everything from the 2.7 finish through launch).

## The gate prompt

Before any step is started, the working agent must ask this, and must not begin work until it is answered:

> **Pre-flight model check.** The next step is **{STEP ID} — {STEP TITLE}**. The routing decision on file (`docs/model-routing.md`) assigns this step to **{AGENT}**, because: {one-line rationale from the table above}.
>
> Are you running as **{AGENT}** right now?
> - If **yes** — say so in one line, then begin the step.
> - If **no** — state which agent you actually are. If the router allows a substitute (Flash/Kimi per the table, or escalation to GLM-5.3 after two stalled rounds), name it and why, and wait for explicit confirmation before writing anything.
>
> No file is edited, no command is run, and no part of the step begins until this is answered.

Answer shape the user gives: "Yes — using {AGENT}, proceed." or "No — actually {OTHER}, proceed anyway" or "Stop."
