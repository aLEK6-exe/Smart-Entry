// The QR an e-mail inlines and a page renders (step 2.7, DLV-01/02, UX-07). One module, one rule:
// the QR sits on a SOLID LIGHT CARD, black on white, with the standard quiet zone of four modules,
// never inverted, never tinted — legibility beats style, because the thing that reads it is a
// camera on a cracked phone at a dark door. The `qrcode` package is the same one spike A proved
// (level M, the spike's own finding: small tokens scan from small codes).
//
// Not server-only: nothing secret is read here — the CALLER mints the token. But only server code
// imports it (the e-mail senders and the ticket page); a client component that wanted it would
// ship the library for nothing.

import QRCode from "qrcode";

const QR_OPTIONS = {
  errorCorrectionLevel: "M" as const,
  margin: 4,
  color: { dark: "#000000", light: "#ffffff" },
};

/** One ticket's QR as a PNG's base64 (no data: prefix), sized for an e-mail's inline image. */
export async function ticketQrPngBase64(token: string): Promise<string> {
  const buffer = await QRCode.toBuffer(token, {
    ...QR_OPTIONS,
    type: "png",
    // Double the CSS size the e-mail shows, so a retina client renders it crisp.
    width: 480,
  });
  return buffer.toString("base64");
}

/**
 * One ticket's QR as an SVG string, for the ticket page to render server-side: vector-sharp at any
 * size, no image request, no client bundle. Black on white with the quiet zone — the page puts it
 * on the light card UX-07 demands.
 */
export async function ticketQrSvg(token: string): Promise<string> {
  return QRCode.toString(token, { ...QR_OPTIONS, type: "svg", width: 320 });
}
