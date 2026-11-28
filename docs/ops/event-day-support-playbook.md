# Event-day support playbook

Date: 2026-11-28 · Tracker step 7.2 · For whoever answers the phone for Smart Entry on the night of an event

This is for the platform's side, not the organizer's. The organizer's own list is `docs/guides/event-day-checklist.es.md`. Read both before the first event.

**Written from the code and the tests, not from a real night at a door.** No event has run on Smart Entry yet, and the real-phone tests (tracker steps 0.5 and 6.2) were skipped. Treat every "this is what happens" below as what the product is built to do, and correct this file after the first event.

## The one rule

**People waiting at a door come first; data comes second; the cause comes last.** If a fix is not obvious within two minutes, move the door to the fallback (section 3) and diagnose afterwards. A queue that is moving on a paper list is a good night. A queue that is standing still while someone debugs is not.

## 1. Before the event

The day before, with the organizer:

- [ ] The event is published and its bank details are right.
- [ ] Every door person is **assigned to the event** (the event's Settings tab → Door staff). An unassigned door person sees no event in the scanner. This is the most likely first call of the night.
- [ ] Every door phone did the rehearsal: installed, signed in, "Ready to work offline", one ticket read in airplane mode.
- [ ] The organizer downloaded the attendee CSV (the event's Analytics tab → CSV downloads) and has it on a second device or on paper.
- [ ] The organizer knows who their door supervisor is (an Owner or a Manager), and that person will be at the door with their own phone.
- [ ] If tickets will be sold at the door: **sales stay open**. A cash or complimentary order can only be created while the event is on sale, and closing sales cannot be undone.

On your side:

- [ ] You can sign in to the admin area (`/admin`) and to the Supabase, Resend and hosting dashboards **from the phone you will have with you**.
- [ ] A sign-in code reaches your own inbox within a minute (that tests Supabase's mail).
- [ ] A test order on any event, approved, sends its ticket e-mail (that tests Resend).
- [ ] The organizer has one number to call, and you have the door supervisor's.
- [ ] You know the event's size, its gates and how many phones.

## 2. What you can and cannot do

| You can | Where |
|---|---|
| See organizations and their events; unlist an event from the agenda; suspend or reinstate an organization | `/admin` |
| Create an organization and issue its owner link | `/admin` |
| See whether an e-mail was accepted, bounced or marked as spam | Resend's dashboard |
| Read any row (orders, tickets, scans, devices, assignments) | Supabase's dashboard, table editor |
| See errors and whether the site is up | The hosting provider's logs |

| You cannot | Instead |
|---|---|
| Sign in as an organizer, or act for one | Talk them through it on the phone |
| Approve, reject or void an order | Only the organizer's Owner, Manager or Payment reviewer can |
| See what a door phone holds, or its pending scans, until it syncs | Ask the person holding it |
| Wipe or lock a scanner phone from afar | Remove the member from the team (it stops their next sync and their next pack); what is already on the phone stays there |
| Undo an admission | The door supervisor can, from their own scanner, within 60 seconds |

**Do not edit rows by hand during an event.** The order, stock, ticket and scan tables are kept consistent by database functions; a hand edit can oversell an event or break a ticket's count. If you believe a row must change, write down what and why, and do it after the doors close.

**Suspending an organization takes its public pages and its members' access offline at once.** Never do it during that organization's event unless the event itself is the problem.

## 3. The fallback: the door without scanners

Use it when no phone at a gate works and the cause is not obvious.

1. The supervisor opens the attendee CSV (downloaded beforehand; if not, download it now from Analytics on any phone with signal).
2. Check each person against the list by **name or order reference**, and mark them.
3. Ask for the ticket e-mail or the order page on the buyer's phone, to see that the name matches.
4. Keep the marked list. Afterwards, the supervisor records those entries with "Manual lookup" in the scanner so the reports are complete.

It does not detect a copied ticket shown twice. Say so to the organizer: for the time it is in use, they are trusting the list.

## 4. At the door: what you will be told, and what to do

The scanner's screens are in English; the words in quotes are what staff read on it.

### "I don't see my event" / the event list is empty

The person is not assigned to the event, or signed in with a different e-mail from the one that was invited.

- The organizer opens the event's Settings tab → **Door staff**, ticks the person, saves. The person reopens the scanner **with signal** and the event appears.
- If the person is not listed there at all, they have no Door staff role in that organization: the organizer invites them from Team, they accept, then assign.
- **Quickest fix when time is short:** the supervisor (Owner or Manager) scans with their own phone. They need no assignment.

### "This account cannot prepare that event"

The same cause seen from the Prepare button: assigned after the list loaded, or removed from the team. Fix as above, then reload the scanner.

### The scanner will not open, or shows a blank page, with no signal

A scanner cannot be opened **for the first time** without a connection, and one opened from a browser tab instead of the home-screen icon may have had its data cleared by the phone.

- Get that phone onto any connection (a hotspot from another phone), open it from the home-screen icon, sign in, "Prepare for offline".
- If that is not possible, that phone is out. Use another prepared phone, or the supervisor's.

### "Not ready for offline yet"

One row of the Setup list is not green. Read which one: not installed ("Open this page from the home-screen icon"), no pack ("Tap Prepare to download it"), no camera permission. Each row says what to do. All of them need signal.

### The camera does not start ("No camera found", or a black frame)

- The phone's browser was refused camera access: phone settings → the browser (or the installed app) → Camera → allow, then reopen the scanner.
- Another app holds the camera: close it.
- "Switch camera" if the front camera opened.
- Still nothing: use "Manual lookup" on that phone, or swap phones.

### Every ticket reads red, "FORGED" or "INVALID CODE"

One ticket reading "FORGED" is a forged or altered ticket. **Every** ticket reading it is a problem with the phone, not with the tickets.

- Check the phone is on the right site (the production address, not a test one) and re-run "Prepare for offline" with signal.
- If a prepared phone still refuses tickets that another phone accepts, take that phone out.
- If **all** phones refuse **all** tickets: move to the fallback (section 3) now. Then check whether the ticket-signing keys on the server changed (`docs/ops/signing-key-rotation.md`): tickets signed with a key the scanners do not have read as forged. This is the one failure that cannot be fixed at the door.

### Every ticket reads "WRONG EVENT"

The phone is prepared for another event. Setup → choose the right event → "Prepare for offline".

### A buyer's ticket reads "ALL ENTRIES USED" and they say they never came in

The screen shows when, at which gate and by whom it was used.

- If that was seconds ago at the same gate, staff read it twice: let them in.
- Otherwise someone entered with a copy of that QR (a forwarded e-mail, a screenshot sent to a friend). The scanner cannot tell which person is the real buyer.
- **It is the organizer's decision, not yours.** Their supervisor can check the buyer's ID against the order's name and admit by hand with "Manual lookup", which is recorded with a reason. Tell them the count for that ticket will show as over its limit afterwards.

### Many tickets read amber, "NOT IN PACK"

Those tickets were approved after the phone was prepared. They are valid: staff let them in. When there is signal, "Prepare for offline" again and the amber stops.

### "NOT SAVED" / "Could not write to this phone. Do not admit."

The phone could not record the scan (storage full or blocked). **Nobody is admitted on that phone.** Swap it for another prepared phone. Keep the faulty phone as it is, signed in and untouched, until someone can look at it: it may hold earlier scans that have not synced.

### "Sync failed. Retrying automatically." / pending scans keep growing

The scanner keeps working; only the upload is failing. Nothing is lost while the phone keeps its data.

- No signal: expected. Sync when there is some.
- Signal but still failing: check the site is up (section 6). If the site is down, the door carries on offline.
- "Signed out. Sign in and prepare again.": the session ended. Sign in again (it needs signal and the e-mailed code). The scans made so far stay on the phone and upload after signing in.
- Tell staff: **do not clear the browser's data and do not uninstall the scanner while scans are pending.** Signing out does not delete them; clearing data does.

### A phone died, was lost or was stolen

- **Dead battery:** the scans it made are saved. Charge it, open the scanner, "Sync now". Put another prepared phone at that gate meanwhile.
- **Lost or stolen:** the scans it had not synced are gone, so the totals for that gate will be short; write down the time. The phone cannot forge tickets (it holds only the public key). It does hold the event's ticket list with holder names. The organizer removes that person from the team so the phone gets nothing new, and you note it as a data incident (section 7).

### Two gates, both offline

Each phone only knows its own scans. A copied ticket can enter once at each gate, and a group pass can be over-admitted. This is a known limit of working offline, not a fault. The system finds every such case when the phones sync and raises an over-admission warning. During the night: one phone per gate, a hotspot at each gate if possible, and send a group through one gate.

## 5. Sales and payments on the day

### "A buyer says they paid and has no ticket"

The organizer looks the order up in the event's Orders tab by reference or e-mail:

- **Awaiting review:** nobody approved it yet. The reviewer checks the bank and approves; the ticket is e-mailed at once.
- **Pending payment, no proof:** the buyer never uploaded the proof. They open the link in their order e-mail and upload it, or show the transfer to the reviewer, who can create a cash order instead.
- **Expired:** the hold ran out. "Reopen" if there is stock, then approve.
- **Approved, no e-mail:** see the next case.

### "The buyer was approved and the e-mail never came"

- The order's e-mail log says what happened: "sent", "failed", or "skipped" (e-mail is not connected on the server).
- The organizer presses **resend**. The buyer can also ask for their links again at `/order/resend` with the address they bought with.
- A typo in the address means it went to someone else or nowhere: the organizer opens the order page and shows the buyer the ticket's QR on the organizer's own phone, or admits by hand at the door.
- "Sent" but nothing arrived: check Resend's dashboard for a bounce or a spam complaint. The app does not show bounces.

### Selling at the door

The organizer creates a **cash order** from the event's Orders tab. It is approved as it is created and the ticket is e-mailed. It needs the event to be on sale and stock left on that ticket type.

### "We approved a fake proof"

The organizer **voids** the order. Its tickets stop working at every phone after that phone's next sync; a phone with no signal keeps accepting it until then. If the person is already inside, that is the organizer's matter.

### "We closed sales by mistake" / "we cancelled by mistake"

Neither can be undone from the dashboard. Closing sales does not affect the door: issued tickets still scan. If sales really must reopen, it is a hand change to the event's status in the database, after the event or with great care; write down who asked and when.

## 6. When the platform itself is failing

| Symptom | What still works | Do |
|---|---|---|
| The site does not load | Prepared scanners, fully, offline. The QR image inside each ticket e-mail | Tell the door to carry on. Buyers show the e-mail, not the ticket page. Check the hosting dashboard |
| Sign-in codes do not arrive | Everyone already signed in (a session is meant to last through the event; confirm the session length in the hosted Supabase project) | Nobody signs out. Check Supabase's Auth logs and the SMTP settings, and Resend |
| Ticket e-mails do not go out | Orders and tickets themselves: the order page shows the tickets | Organizers show buyers the order link. Check Resend's status and API key |
| The database is down | Prepared scanners. Nothing else | Door carries on offline. Check Supabase's status page. No orders can be placed or approved |
| Slow everything | Scanning is local and is not affected | Leave the door alone. Look at the hosting and database dashboards |

There is **no automatic monitoring and no alerting today** (the requirements ask for it; it is not set up). You will hear about an outage from an organizer. Until that changes, open the site and the dashboards yourself at doors-open time.

## 7. Security and data incidents

Write down the time first, then act.

- **An owner or invitation link was sent to the wrong person:** an invitation can be cancelled from Team while it is pending; an unused owner link is cancelled by issuing a new one from `/admin`. If it was already accepted, the organizer removes that member.
- **A team member's e-mail account was taken over:** the organizer removes the member. That ends what they can do at their next request.
- **A scanner phone was lost:** section 4. It held holder names for one event.
- **Tickets that should not exist are being accepted, or you suspect the signing key leaked:** `docs/ops/signing-key-rotation.md`, the "Revoke a key" part. Revoking a key voids every ticket signed with it; do it after the event unless forged tickets are entering now.
- **An organization is running a scam or an event that must come down:** unlist the event or suspend the organization from `/admin`. Both are recorded with who did it.

For any of these involving personal data, keep a record of what happened, what data and how many people. The privacy policy says affected people are told when the law requires it.

## 8. After the event

- [ ] Every phone synced: the event's Analytics tab shows no device with pending scans.
- [ ] The organizer looked at every over-admission warning and closed it with a note.
- [ ] Entries recorded on paper during a fallback were entered through "Manual lookup".
- [ ] You wrote the incident note below, even for a quiet night.
- [ ] Anything in this playbook that turned out wrong is corrected.

**Incident note** (keep them together; they are how this file gets better):

```
Event / organization:
Date, doors open, doors close:
Gates and phones:
What happened (times):
What the door did meanwhile:
What fixed it:
Scans or sales affected (numbers):
What we change before the next event:
```

## 9. Messages you can send (Spanish)

**No ven el evento en el lector**

> Falta asignar a esa persona al evento. Entrá al evento → pestaña Ajustes → Personal de puerta, tildala y guardá. Después que abra el lector de nuevo con señal. Mientras tanto, quien tenga rol Titular o Gestión puede leer entradas con su teléfono sin asignación.

**Entrada ya usada**

> La pantalla roja muestra a qué hora y en qué puerta se usó. Si fue recién y en la misma puerta, es una doble lectura: dejala pasar. Si no, alguien entró antes con una copia de ese QR. El sistema no puede saber quién es el comprador real: decidilo vos con el documento y el nombre del pedido. Si la dejás pasar, hacelo con "Manual lookup" para que quede registrado.

**No hay señal en la puerta**

> El lector sigue funcionando sin señal y guarda todo en el teléfono. No cierres sesión ni borres datos. Cuando haya señal, abrí el lector y tocá "Sync now".

**El lector no funciona en ningún teléfono**

> Pasá a la lista: abrí el CSV de asistentes y controlá por nombre o referencia del pedido. Marcá a quién dejás pasar. Lo cargamos después. Ya estoy mirando qué pasó.

**El comprador pagó y no tiene entrada**

> Buscá el pedido en la pestaña Pedidos por referencia o email. Si está en revisión, mirá tu banco y aprobalo: la entrada sale al instante. Si venció, reabrilo y aprobalo. Si ya estaba aprobado, tocá reenviar.

**El sitio está caído**

> El sitio está con problemas y lo estamos viendo. La puerta puede seguir: los lectores ya preparados funcionan sin conexión, y cada comprador tiene su QR dentro del email de la entrada.

## 10. Contacts

Fill these in before the first event.

| Who | How |
|---|---|
| Platform support on the night | [NAME, PHONE] |
| Second person, if the first does not answer | [NAME, PHONE] |
| Hosting provider's support | [LINK] |
| Supabase status and support | https://status.supabase.com |
| Resend status | Resend's status page (linked from its dashboard) |
| Organizer's door supervisor | (per event) |
