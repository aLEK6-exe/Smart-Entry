# Getting started for organizers

> Draft (step 6.3). It describes the product as it is today. Button and tab names are the ones on screen.
> This is a translation of `organizer-onboarding.es.md`.

Smart Entry does three things for you: it publishes your event with a link to share, lets you confirm the payments that reach you by bank transfer, and lets people in by reading QR codes with a phone, even with no signal.

**What to know before you start:**

- **The money never passes through Smart Entry.** You are paid into your own account. You look at the proof and approve. No approval, no ticket.
- **Nothing is downloaded from a store.** Everything opens from a link. The scanner is added to the phone's home screen.
- **Refunds are yours.** Publish your policy before you sell (there is a template in `docs/legal/refund-policy-template.en.md`).

## 1. Sign in

Your organization is created by the Smart Entry team, which sends an owner link to your email. Open it, ask for the 6-digit code, type it in, and you are in. There is no password: you always sign in with a code sent to your email.

## 2. Enter your bank details

**Settings → Bank details.** Bank, holder, account or alias, and notes. This is what a buyer sees when it is time to pay.

- Check them twice. A mistyped number is money going to someone else's account.
- Never write passwords, PINs or card numbers: every buyer sees this.
- If one event is paid into a different account, it can be changed for that event only, in its Settings.

## 3. Build your team

**Team → Invite someone.** Pick the role and, if you like, the email. You get a link to send: copy it right then, because it is not shown again. It lasts 7 days.

| Role | What they can do |
|---|---|
| Owner | Everything, including the team and the bank details |
| Manager | Create and edit events, review payments, scan tickets, manage the team (except owners) |
| Payment reviewer | Only see orders and approve or reject proofs |
| Door staff | Only scan tickets, and only for the events they are assigned to |
| Promoter | Sell with a personal link and see only their own sales |

**One person, one access.** If two door staff share an email, you will not be able to tell who let whom in.

**Assigning door staff to an event.** Someone with the Door staff role sees in the scanner only the events they are assigned to. You assign them on each event: **Settings tab → Door staff**, tick each person, type their gate if you like ("Gate A") and **Save door staff**. Owners and Managers can scan at any event without being on that list.

## 4. Create the event

**Events → New event.** Title, start and end date and time, timezone, currency, venue. It is created as a draft: nobody sees it yet.

Then, in the event's **Settings** tab:

- **Cover.** The image shown when you share the link on WhatsApp. Use a landscape one.
- **Description.** Put your refund policy and conditions here (minimum age, last entry time).
- **Time to pay.** How long a place is held while the buyer transfers (24 hours by default). After that the order expires and the place goes back on sale.
- **Proof required**, **maximum people per order**, and **entry options** (see point 6).

## 5. Create the ticket types

**Tickets** tab. Each type has a name, a price and a quantity. **Price and quantity are per person.**

- **Visibility:** public (anyone sees it), link-only (for presales or guests), or promoters only.
- **Sale window, minimum and maximum per order, label** ("VIP", "Open bar": shown large on the ticket and at the door).
- You can hide a type without deleting it, and change the order.
- The quantity cannot go below what is already sold. Changing the price does not touch orders already placed.

## 6. Separate tickets or a group pass

When someone buys for several people they can choose:

- **Separate tickets:** one QR and one name per person. Good when people arrive separately.
- **Group pass:** one QR for the whole party. At the door everyone can be let in together or in parts.

A group pass is used by whoever holds the QR. If you want control per person, allow separate tickets only, in the event's Settings.

## 7. Publish and share

In **Settings**, **Publish event**. From then on the link works. Share it with the WhatsApp button.

To list it in the public agenda: **Settings → Public agenda → Show in the agenda**.

**Try it before you announce it:** place an order yourself from a phone, upload any proof, approve it and check the ticket reaches your email. Then void that order.

## 8. Review the payments

**Orders** tab. Those awaiting review come first. For each one:

1. Open the proof.
2. **Check in your bank that the money arrived**, with the exact amount and the order's reference. The proof is a picture: it can be edited. What counts is your account.
3. **Approve** (the ticket goes out by email at once) or **Reject** with a reason (the buyer can upload another proof while the hold has not run out).

If the **repeated proof** warning shows, the same image was used on another order. Look closely.

Other things you can do from an order: extend the hold, reopen an expired one if there is room, resend the tickets, and **void** an approved order (its tickets stop working at the door).

**Cash and complimentary:** from Orders you can create a comp or cash order, with no proof. The ticket is issued all the same.

## 9. Promoters

Invite each promoter by email with the Promoter role. Each has a personal link for the event; whatever is bought through it is credited to them. They see only their own sales, without proofs.

In the **Commissions** tab you can set a rule (a fixed amount per person or a percentage) and download the statement as CSV. Commissions count approved sales only. If an order was credited to the wrong person, you can reassign it.

## 10. Before the event

Follow the **event-day checklist** (`event-day-checklist.en.md`). The essential part: each door phone is prepared **online, before leaving**, not at the door.

## 11. After the event

- **Analytics** tab: sales, door, staff and scan history. All of it downloads as CSV.
- If there is an **over-admission warning** (more people went in than a ticket allowed), open it: it shows which phones, who and when. It is closed with a note from you; never by itself.
- If a phone is shown as **not synced**, the totals are incomplete until that phone connects and syncs.

## What Smart Entry does not do

- It does not take or return money.
- It does not check that the transfer arrived: you look at that in your bank.
- It does not tell buyers if you cancel the event: cancelling only stops the sale. Tell them yourself, and void the orders you refund.
- It does not issue invoices.
- It does not let a ticket change holder or be resold.

## If something goes wrong

Write to soporte@smartentry.lat with the event's name, the order's reference if there is one, and a screenshot.
