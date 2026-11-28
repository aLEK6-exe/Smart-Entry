# Legal documents — drafts (step 6.3)

Date: 2026-11-28 · Status: **draft. The site shows the terms and the privacy policy at `/terms` and `/privacy`, marked as a draft, until an effective date is set**

**No lawyer has read these texts, and none will: the owner decided on 2026-11-28 to skip the professional review.** They were written by an AI assistant from the product's requirements and a short check of Paraguayan law. They are not legal advice. The section "Points nobody qualified has checked" below lists where they are most likely to be wrong.

## The files

| File | What it is | Who reads it |
|---|---|---|
| `terms.es.md` / `terms.en.md` | Terms of use of the platform | Organizers, their teams, buyers |
| `privacy.es.md` / `privacy.en.md` | Privacy policy | Everyone |
| `refund-policy-template.es.md` / `refund-policy-template.en.md` | A refund and cancellation text an organizer adapts for their own event | Organizers (and through them, buyers) |

The Spanish version is the one that binds. The English one is a translation.

The onboarding guide and the event-day checklist are in `docs/guides/`.

## Decisions the owner made (2026-11-28)

- **Law:** Paraguay.
- **Operator:** the company **ITG Solutions**. The texts give **no tax number and no address** for it (the owner's answer: "no ruc, no address"), and do not say which country it is registered in.
- **Contact:** soporte@smartentry.lat, for the service and for data requests alike. The site's address in the terms, smartentry.lat, was taken from that e-mail and not confirmed.
- **Where the data lives:** the application and the Supabase project are hosted in **Brazil**.
- **Refunds:** the organizer decides and pays. The platform is not a party to the sale and never holds the money (decisions D1 and D2 of `requirements.md`).
- **No professional review.**
- **Format:** these markdown files are the source. The pages `/terms` and `/privacy` read `terms.*.md` and `privacy.*.md` straight from this folder when the site is built, so editing a file here changes the page at the next build. The refund template is not a page: organizers copy it.

## How the pages go from draft to in force

Two constants in `src/lib/legal-status.ts` decide it:

- `LEGAL_EFFECTIVE_DATE` (null today). While it is null both pages show "Draft: this text is not in force yet" and ask search engines not to list them, and **checkout does not say that buying means accepting the texts** (the owner's decision: nobody is asked to accept a draft). Set it to a date (`"2027-01-15"`) and the banner becomes "In force since …" and the sentence "By confirming you accept the Terms of use and the Privacy policy" appears under the checkout's button.
- `HOSTING_PROVIDER` (null today). While it is null the policy says "our hosting provider"; set it to the company's name once chosen.

The lines at the top of each file that start with `>` are notes to the editor and are never shown on the page. A test fails if a file gains a placeholder the page cannot fill.

## Placeholders to fill in

Search for the square brackets.

| Placeholder | What goes there |
|---|---|
| `[PROVEEDOR DE ALOJAMIENTO]` / `[HOSTING PROVIDER]` | The name of the company the application is hosted with, in Brazil. Not chosen yet |
| `[FECHA]` / `[DATE]` | The date the text takes effect. Not decided yet |

The company's legal form (S.A., S.R.L., E.A.S.) is not in the name given; add it if the registered name has one.

## Gaps between these drafts and the product

The privacy policy describes what the product should do. Two things still stand between the text and the truth:

1. **The proof files are only deleted once a timer is set up on the server.** The retention job is built (2026-11-28, `docs/ops/data-retention.md`): the database clears IP addresses after 90 days and anonymizes the buyer after 24 months by itself, every day. Deleting the proof FILES needs the server to call `POST /api/cron/retention` once a day with `CRON_SECRET`, and that timer is part of deploying. Until it exists, the policy's "90 days" for proofs is not true. (The 24 months for order data is the drafter's proposal, not a requirement.)
2. **Error monitoring.** `.env.example` has Sentry variables, but the code does not load Sentry. The policy lists it as "if enabled". Remove the line if it is never turned on.

Closed on 2026-11-28: the retention job itself, and where the data lives. The policy now says the application and the database are in Brazil, and that e-mail (Resend) and the bot check (Cloudflare) may process data in the United States and elsewhere. That second half is what those two providers are generally known to do; check each one's own data-processing terms once the accounts exist.

Also true today, and stated in the policy: no advertising or analytics trackers; one sign-in cookie for team members; the theme choice kept in the browser's local storage; the buyer's IP address stored with each order to limit abuse (step 2.9 of the tracker).

## Points nobody qualified has checked

These were going to be the questions for the lawyer. With no review, each is a place where the texts rest on the drafter's assumption.

1. **Ley 7593/2025 (personal data).** Enacted in late November 2025 with a transition period reported as about 24 months, so it is expected to apply from around November 2027. The policy is written in its general spirit (legal bases, the organizer as controller and the platform as processor for buyer data, transfers abroad, rights), not checked against its articles. Nothing was checked about registering with the new agency.
2. **Right of withdrawal.** Ley 1334/98 (consumer protection) and Ley 4868/13 (electronic commerce) provide one, and the number of days and its exceptions could not be confirmed. The refund template lets an organizer say "no refund unless the event is cancelled or moved"; that may not hold for a purchase made online. A new consumer code was in public consultation in 2026 and may change this.
3. **Who is the "provider" towards the buyer.** The terms say the organizer sells the ticket and the platform only supplies the tool. Consumer law may still treat the platform as jointly liable when its name is on the page and on the e-mail.
4. **Information the buyer must be shown before paying** under Ley 4868/13 (provider's identity, tax number, address, price, conditions). Today the checkout shows the organizer's bank details and the event, not the organizer's legal name or RUC. **The same applies to the platform itself:** the terms now identify the operator by name and e-mail only, with no tax number and no address.
5. **Receipts and tax.** The terms say invoicing is the organizer's duty alone.
6. **Age.** The terms leave age limits to the organizer; checkout asks nothing.
7. **Limitation of liability and the offline-scanning clause** (sections 9 and 14 of the terms) may not be enforceable as written, least of all against a consumer.
8. **Jurisdiction.** The terms name the courts of Asunción and keep the consumer's own rights open.
9. **Business model.** The terms say the service is free during the pilot (decision D8 is still open). When a fee is set, the terms need a payment section.

## Sources checked while drafting

- Ley 7593/2025: https://www.bacn.gov.py/leyes-paraguayas/12924/ley-n-7593 and https://ferrere.com/en/news/paraguay-adopts-personal-data-protection-law/
- Ley 4868/13: https://www.bacn.gov.py/leyes-paraguayas/961/ley-n-4868-comercio-electronico-br
- The consumer code in consultation (2026): https://www.hoy.com.py/nacionales/2026/04/28/nuevo-codigo-de-defensa-al-consumidor-en-que-consiste-y-que-cambios-plantea
