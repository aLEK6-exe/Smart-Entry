# Legal documents — drafts for review (step 6.3)

Date: 2026-11-28 · Status: **draft, not reviewed by a lawyer, not published**

These are working drafts written for a Paraguayan professional to review. Nothing here is legal advice, and none of it should be shown to buyers or organizers until that review is done and the gaps below are closed.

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
- **Operator:** a company. Its details are not known yet, so the drafts use placeholders.
- **Refunds:** the organizer decides and pays. The platform is not a party to the sale and never holds the money (decisions D1 and D2 of `requirements.md`).
- **Format:** markdown drafts first; pages in the app (`/terms`, `/privacy`) only after the review.

## Placeholders to fill in

Search for the square brackets. Every one of them must be gone before publishing.

| Placeholder | What goes there |
|---|---|
| `[RAZÓN SOCIAL]` / `[COMPANY NAME]` | The company's registered name |
| `[RUC]` | Its tax number |
| `[DOMICILIO]` / `[ADDRESS]` | Its registered address |
| `[EMAIL DE CONTACTO]` / `[CONTACT EMAIL]` | Where people write about the service |
| `[EMAIL DE PRIVACIDAD]` / `[PRIVACY EMAIL]` | Where people send data requests (may be the same) |
| `[DOMINIO]` / `[DOMAIN]` | The site's address |
| `[PROVEEDOR DE ALOJAMIENTO]` / `[HOSTING PROVIDER]` | Where the application runs, and in which country |
| `[FECHA]` / `[DATE]` | The date the text takes effect |

## Gaps between these drafts and the product

The privacy policy describes what the product should do. Three things it says are **not true of the code today** and must be fixed, or the text changed, before publishing:

1. **Retention is not implemented.** NFR-07 asks for payment proofs to be deleted 90 days after the event. There is no cleanup job: nothing deletes proofs, orders or IP addresses. The policy states the 90 days for proofs and 24 months for order data. Either build the job or change the numbers to what really happens.
2. **Where the data lives is not decided.** The database is Supabase and e-mail goes through Resend, both outside Paraguay. The hosting of the application and the Supabase region are not chosen. The policy's section on other countries needs the real list.
3. **Error monitoring.** `.env.example` has Sentry variables, but the code does not load Sentry. The policy lists it as "if enabled". Remove the line if it is never turned on.

Also true today, and stated in the policy: no advertising or analytics trackers; one sign-in cookie for team members; the theme choice kept in the browser's local storage; the buyer's IP address stored with each order to limit abuse (step 2.9 of the tracker).

## Questions for the lawyer

1. **Ley 7593/2025 (personal data).** Enacted in late November 2025 with a transition period reported as about 24 months, so it is expected to apply from around November 2027. Should the policy be written to it now? In particular: the legal basis for each use, the organizer as controller and the platform as processor for buyer data, international transfers, the rights and the time to answer, and whether anything must be registered with the new agency.
2. **Ley 1334/98 (consumer protection) and Ley 4868/13 (electronic commerce).** Does a right of withdrawal apply to a ticket for an event on a fixed date, and if so for how many days and with what exceptions? The refund template assumes the organizer may say "no refund unless the event is cancelled or moved"; confirm that this holds. A new consumer code was in public consultation in 2026 and may change this.
3. **Who is the "provider" towards the buyer.** The drafts say the organizer sells the ticket and the platform only supplies the tool. Does Paraguayan consumer law accept that split when the platform's name is on the page and on the e-mail, or does the platform carry joint liability?
4. **Information the buyer must be shown before paying** under Ley 4868/13 (provider's identity, tax number, address, price, conditions). Today the checkout shows the organizer's bank details and the event; does it need the organizer's legal name and RUC as well?
5. **Receipts and tax.** The platform issues a ticket, not an invoice. Confirm that invoicing is the organizer's duty alone and that the terms say so in the right words.
6. **Age.** Many events are for adults only. Is a clause enough, or must checkout ask?
7. **Limitation of liability and the offline-scanning clause** (section 9 of the terms): are they enforceable as written against an organizer that is a business?
8. **Jurisdiction and disputes.** The drafts name the courts of Asunción. Is a consumer entitled to their own courts or to SEDECO regardless?
9. **Business model.** The drafts say the service is free during the pilot (decision D8 is still open). When a fee is set, the terms need a payment section.

## Sources checked while drafting

- Ley 7593/2025: https://www.bacn.gov.py/leyes-paraguayas/12924/ley-n-7593 and https://ferrere.com/en/news/paraguay-adopts-personal-data-protection-law/
- Ley 4868/13: https://www.bacn.gov.py/leyes-paraguayas/961/ley-n-4868-comercio-electronico-br
- The consumer code in consultation (2026): https://www.hoy.com.py/nacionales/2026/04/28/nuevo-codigo-de-defensa-al-consumidor-en-que-consiste-y-que-cambios-plantea

The number of days of any right of withdrawal could not be confirmed from these sources, so the drafts do not state one.
