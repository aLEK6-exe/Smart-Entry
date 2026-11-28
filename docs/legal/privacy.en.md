# Smart Entry privacy policy

> **Draft. Not published.** Planned effective date: [DATE].
> This is a translation. The Spanish version (`privacy.es.md`) is the one that binds.
> Two statements in this text depend on deployment (deleting proofs needs a scheduled task on the server; error monitoring is not turned on). They are detailed in `README.md`.

## 1. Who answers for your data

Smart Entry is a service of ITG Solutions, tax number [RUC], registered at [ADDRESS], Republic of Paraguay. For any request about your data: [PRIVACY EMAIL].

There are two different situations:

- **Data of an event's buyers and attendees.** The event's **Organizer** decides what it is used for: they are the controller. Smart Entry stores and processes it on the Organizer's behalf, so the event can run.
- **Data of organizers and their teams, and data about use of the service.** The controller is ITG Solutions.

## 2. What data we handle

### If you buy tickets

| Data | What for |
|---|---|
| Name, email, phone or WhatsApp | To create your order, send you the tickets and let the Organizer contact you about the event |
| ID number, only if the Organizer asks for it | The event's entry control |
| Names of the people you buy for | To put a name on each ticket, for the door |
| Payment proof (photo or PDF) | So the Organizer can confirm your payment |
| The IP address you ordered from | To limit abusive and automated orders |
| Order status, the reason for a rejection, tickets issued or voided | To manage your order |
| A log of the emails we sent you (date, kind, whether it arrived) | To know whether you got your tickets and to resend them |

We do not ask for or store card details or bank passwords. Payment happens outside Smart Entry.

### If you enter an event

Each read of a ticket is recorded: which ticket, at what time, at which gate, with which phone, who read it and how many people went in. The QR code holds no personal data.

### If you organize events or work in a team

| Data | What for |
|---|---|
| Email | To sign in with the code we send you and to receive service notices |
| Role and organization | To show you only what is yours to see |
| The organization's bank details (bank, holder, account or alias) | To show them to buyers. **They are public to any buyer** |
| Activity log (approvals, rejections, voids, role changes, manual admissions) | Security and control inside the organization |
| An identifier of the phone used to read tickets, and its last sync | To run the door and detect conflicts |
| A promoter's code and personal link, and the orders credited to them | To work out their sales and commissions |

### From everyone who visits the site

- The minimal technical data any server receives (IP address, browser type, date and time), in security logs.
- A bot check when placing an order (Cloudflare Turnstile), which evaluates signals from the browser.

## 3. Cookies and storage on your device

- **Session:** if you are part of a team, a cookie keeps you signed in. It is necessary.
- **Theme:** if you choose the light or dark theme, the choice is kept in your browser. It does not leave your device.
- **Ticket scanner:** the phone of whoever reads tickets keeps the event's ticket list and the reads it made, so it can work offline.

We use no advertising cookies and no analytics or tracking tools.

## 4. On what basis

- **To do what you asked:** process your order, issue and send your tickets, let you in.
- **Legitimate interest:** preventing fraud and abuse (IP address, limits, activity log, detecting repeated proofs) and keeping the service secure.
- **Legal obligation:** when a law or a competent authority requires it.
- **Your consent:** when we ask for it expressly for something not on this list.

## 5. Who sees your data

- **The event's Organizer and the people on their team, according to their role.** Payment proofs are seen only by those who review payments. Door staff see the name and ticket type, not your proof or your phone. A promoter sees only the orders placed through their link, without proofs.
- **Providers that serve us**, only to provide that service:
  - Supabase (database, sign-in and files), in Brazil.
  - Resend (sending email).
  - Cloudflare (bot check).
  - [HOSTING PROVIDER] (where the application runs), in Brazil.
  - Sentry (error logging), if enabled.
- **Authorities**, when the law requires it.

We do not sell personal data or use it for advertising.

## 6. Other countries

Your data is stored outside Paraguay. The application and the database are in Brazil. Sending email (Resend) and the bot check (Cloudflare) may process data in the United States and in other countries where those providers operate. We require them by contract to protect the data to an adequate level.

## 7. How long we keep it

| Data | Period |
|---|---|
| Payment proofs | Deleted 90 days after the event |
| Who bought: name, email, phone, ID number and the names on tickets | 24 months after the event. The order, the tickets and the reads stay, with nothing about the person |
| The order's IP address | 90 days after the event |
| The organization's activity log | While the organization exists and 24 months more |
| A team member's account | Until they ask for it to be closed |

The Organizer may need to keep part of this data longer for their own legal or tax obligations.

## 8. How we protect it

- Encrypted connection (HTTPS) across the site.
- Each organization can reach only its own data, and each role only what it needs.
- Payment proofs sit in private storage; they are shown through links that expire shortly.
- Tickets are digitally signed; the signing key never leaves the server.
- Daily backups.

No system is infallible. If an incident affects your data, we will notify those the law requires.

## 9. Your rights

You can ask: to know what data of yours we hold and to get a copy; to correct it; to have it deleted when it is no longer needed; to object to a use, or to have it restricted.

- If you bought tickets, you can ask the event's Organizer or write to [PRIVACY EMAIL]; we pass the request to the Organizer and help them fulfil it.
- If you are part of a team, write to us directly.

We answer within the time the law sets. We may ask you to confirm who you are (for example, by replying from the order's email). If you are not satisfied, you can complain to Paraguay's personal data protection authority.

## 10. Minors

Smart Entry is not aimed at minors. Events may have their own minimum age, set by the Organizer. If you are a parent or guardian and believe a minor gave us data, write to us.

## 11. Changes

If we change this policy we will publish the new version with its date. If the change is important, we will tell organizers by email.

## 12. Contact

ITG Solutions · [ADDRESS] · [PRIVACY EMAIL]
