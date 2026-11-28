# Email for smartentry.lat: what to set up, in order

Date: 2026-11-28 · Tracker step 0.6 · Requirement DLV-04, NFR-13

**Where it stands (looked at on 2026-11-28, through Resend's API and public DNS):**

| Part | State |
|---|---|
| 1. The sending domain in Resend | **Done.** `smartentry.lat` was added on 2026-10-29 in the São Paulo region and is verified: DKIM and both SPF records pass, sending is enabled, open and click tracking are off |
| DMARC | **There, but blind.** `_dmarc` holds `v=DMARC1; p=none;` with no `rua` address, so no report is ever sent to anyone |
| The app's settings | **Set on the owner's machine** (2026-11-28, at the owner's request): the API key and `EMAIL_FROM=entradas@smartentry.lat` are both in its `.env.local`. **That machine now sends the app's e-mails through Resend for real, not to Mailpit** (see Part 1, step 6). No server has either yet |
| The app's own Resend request | **Works.** One test message was sent on 2026-11-28 through the app's mail code (`sendMail`, with an inline image attached the way a ticket's QR is), from `entradas@smartentry.lat` to `delivered@resend.dev`, Resend's sink address that reaches no person. Resend accepted it and reports it delivered. No e-mail has gone to a real inbox from this domain through the app |
| 2. Sign-in codes (Supabase SMTP) | Not done: there is no hosted Supabase project yet |
| 3. The support mailbox | **Mail to `soporte@smartentry.lat` arrives at Resend, not in an inbox.** The domain's `MX` record points at Resend's receiving service. See Part 3 |

A new sending domain earns its reputation over days and weeks, and the first real event should not be its first day of real mail.

The records below are what Resend showed for this domain; they are kept here as a description, not as something to type again.

## The three kinds of mail

| Mail | Who sends it | From | Needs |
|---|---|---|---|
| Tickets, order links, rejections, alerts to organizers | The app, through Resend's API | `EMAIL_FROM` | Part 1 |
| Sign-in codes (the 6 digits) | Supabase Auth | The SMTP sender set in Supabase | Part 2 |
| Mail people write to `soporte@smartentry.lat` | A mailbox provider you choose | — | Part 3 |

Part 3 is the one that is easy to forget: the terms, the privacy policy and both guides tell people to write to `soporte@smartentry.lat`. **Today a message sent there is received by Resend and waits in its dashboard; nobody is told it arrived.**

## Decisions still open

1. **The sender address.** The root domain is what was verified, so any address at `smartentry.lat` can send. Suggested: `entradas@smartentry.lat` for the app and for sign-in codes. Do not send from `soporte@`: keep the address people reply to apart from the one that sends thousands of tickets.
2. **How mail to `soporte@` reaches a person** (Part 3).

## Part 1: the sending domain in Resend

1. **Done:** the domain `smartentry.lat` in the region **São Paulo (sa-east-1)**. The region is chosen once per domain; changing it later means deleting the domain and adding it again.
2. **Done:** its records, in the newer CNAME shape. All four read "verified":

   | For | Type | Name | Points at |
   |---|---|---|---|
   | DKIM | `TXT` | `resend._domainkey` | the public key Resend generated |
   | SPF | `CNAME` | `send` | `send.forge.rmta.net` |
   | SPF | `CNAME` | `rsend` | `rsend-sae1.forge.rmta.net` |
   | Receiving | `MX` (priority 10) | the root | `receive-sae1.forge.rmta.net` |

3. **To do: give DMARC somewhere to report.** Change the `TXT` record on `_dmarc` from `v=DMARC1; p=none;` to

   ```
   v=DMARC1; p=none; rua=mailto:soporte@smartentry.lat;
   ```

   `p=none` only watches. The `rua` address receives daily reports from mail providers, so it must be one a person reads (Part 3).
4. **To do: a key for the server that can only send.** The key now in `.env.local` has full access to the Resend account (it can list and change domains and keys). The app only ever sends. In Resend, **API keys → Create**, permission "Sending access", limited to `smartentry.lat`, and use that one on the server.
5. **To do, on the server only:**

   ```
   RESEND_API_KEY=<the sending-only key>
   EMAIL_FROM=entradas@smartentry.lat
   ```

   Both must be set or the app sends nothing (it then records each e-mail as "skipped"). Use the bare address: a display name in `EMAIL_FROM` was not tried.
6. **On a developer's machine, know what `EMAIL_FROM` does.** With the key and no sender, `npm run dev` keeps sending the app's e-mails to the local Mailpit. With both set, it sends them through Resend for real: approving, rejecting or resending a test order mails whatever address that order has. The local test data uses made-up addresses (`…@example.test`), and mail to those would bounce, which counts against the domain. **The app guards against that:** through Resend it never mails a domain reserved for tests (`.test`, `.example`, `.invalid`, `.localhost`, and `example.com`, `.net`, `.org`). Such a send is recorded as "skipped" (`test_address`) and no request is made. So with both set, a test order on a made-up address sends nothing at all, neither to Resend nor to Mailpit; to see its e-mail in Mailpit, empty `EMAIL_FROM` again. A test order on a real address you own is mailed for real. Sign-in codes are not affected: locally they still come from Supabase and land in Mailpit.

Things that go wrong:

- **Typing the full name.** Most DNS providers want only `send`, not `send.smartentry.lat`; some add the domain to the value as well and break it.
- **Cloudflare's proxy.** If the DNS is on Cloudflare, every one of these records must be "DNS only" (grey cloud).
- **A second SPF record on the same name.** A name may hold one SPF record. Resend's sits on `send`, so it does not collide with the mailbox provider's SPF on the root (Part 3).
- **A CNAME next to other records.** A name that holds a CNAME cannot hold anything else.

## Part 2: sign-in codes (Supabase Auth)

The 6-digit code is sent by Supabase, not by the app. A hosted Supabase project's built-in mail is only for testing: it sends very few e-mails per hour and from Supabase's own address. **Without custom SMTP, organizers and door staff will not be able to sign in on event day.**

In the hosted project: **Authentication → Emails → SMTP settings**, enable custom SMTP with Resend's SMTP service (host `smtp.resend.com`, port `465`, username `resend`, password a Resend API key; confirm the values on Resend's SMTP page), and the sender `entradas@smartentry.lat` with the name `Smart Entry`.

Then check, in the same project:

- **Rate limits:** raise "e-mails per hour" to fit a team signing in on the same evening (the local config uses 20).
- **Templates:** the two templates in `supabase/templates/` (`magic_link.html` for existing addresses, `confirmation.html` for new ones) show the code, not a link. The hosted project needs the same two.
- **Site URL and redirect URLs:** the production address.
- **Code length and lifetime:** 6 digits, 15 minutes, as in `supabase/config.toml`.

## Part 3: the support mailbox

The domain's `MX` record points at Resend's receiving service, so a message to any address at `smartentry.lat` is accepted by Resend and listed in its dashboard under received e-mails. It is not delivered to an inbox, and nothing notifies anyone. Pick one:

- **Keep Resend receiving, and forward.** Resend can call a webhook for each received e-mail; something has to turn that into a notification or a forwarded message. That something is not built.
- **Use a mailbox provider** (Google Workspace, Zoho, Proton, the registrar's own mail, or a plain forward to a personal inbox). It will ask you to replace the root `MX` record with its own, and usually to add an SPF `TXT` and a DKIM record of its own. Resend's sending records (`send`, `rsend`, `resend._domainkey`) are not touched; only receiving moves. **This is the simpler choice.**

Either way, afterwards send a message to `soporte@smartentry.lat` from outside and check a person sees it. Until then, look at Resend's received e-mails by hand.

## Check it end to end

1. From the deployed site, sign in with an address at Gmail and one at Outlook or Hotmail: the code arrives in the inbox, not in spam.
2. Place a test order, approve it: the tickets e-mail arrives within a minute, with the QR images showing.
3. In Gmail, open the message, **Show original**: `SPF: PASS`, `DKIM: PASS`, `DMARC: PASS`.
4. Reply to nothing; write to `soporte@smartentry.lat`: it arrives.
5. In the dashboard, an order's e-mail log shows "sent".

This is also the moment to look at the new e-mail design in a real mail app, which is still an open check (the Daylight notes).

## After the first events

- Read the DMARC reports for two or three weeks. When everything passes, tighten the policy: `p=quarantine`, and later `p=reject`.
- Watch Resend's bounce and complaint rates after each event.

## What the product does not do yet

- **Bounces and complaints do not come back into the app.** DLV-04 asks for it; there is no webhook. An e-mail that bounces still reads "sent" in the order's log, and the bounce is only visible in Resend's dashboard. An organizer who says "the buyer never got it" should use "resend", and you check Resend.
- **No reply-to.** A buyer who replies to a ticket e-mail writes to the sender address. Either give `entradas@` a mailbox or a forward to `soporte@`, or expect those replies to be lost.

## Where the data goes

The São Paulo region decides where Resend sends from. Resend keeps account data, logs and message metadata in the United States whatever the region. The privacy policy already says e-mail may be processed in the United States.
