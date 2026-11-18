// The address of one ticket's own web page (step 2.7, DLV-02): `/ticket/{token}`, where the token
// is the ticket's own QR token (ticket-token.ts) — THE SAME STRING the door scanner reads.
//
// WHY THE PAGE AND THE QR SHARE ONE TOKEN, on purpose: the wire format is already an unguessable
// URL-safe string (an Ed25519 signature over the ticket id, base64url, 132 or 135 chars), the
// server verifies it with the same public ring the scanner holds, and a buyer who holds the page
// link holds exactly what the buyer who holds the QR holds — a group pass is a bearer token by
// design (§6.7 rule 3), so the page URL adds no power the QR does not already give. Domain
// separation still holds: an ORDER link can never open this page (a different SIGN_CONTEXT), so a
// pasted `/order/…` link cannot show a QR.
//
// `pageUrl` prefixes this path with the locale it is told to (the same address rule the order link
// and the WhatsApp share follow): an ES buyer gets `/ticket/…`, an EN buyer `/en/ticket/…`.
export function ticketPagePath(token: string): string {
  return `/ticket/${token}`;
}
