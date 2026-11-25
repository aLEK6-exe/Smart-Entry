"use server";

import { isEmailShape } from "@/lib/mail-message";
import { sendOrderLinksEmail, type OrderLinkFact } from "@/lib/mail/tickets-email";
import { createSecretClient } from "@/lib/supabase/secret";
import type { ResendState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function readClaims(data: unknown): OrderLinkFact[] | null {
  if (!Array.isArray(data)) return null;
  const claims: OrderLinkFact[] = [];
  for (const row of data) {
    if (typeof row !== "object" || row === null) continue;
    const { order_id: orderId, reference, event_title: eventTitle } = row as Record<string, unknown>;
    if (typeof orderId !== "string" || !UUID.test(orderId)) continue;
    if (typeof reference !== "string" || reference === "" || reference.length > 8) continue;
    if (typeof eventTitle !== "string" || eventTitle.trim() === "" || eventTitle.length > 140) continue;
    claims.push({ orderId, reference, eventTitle });
  }
  return claims;
}

export async function requestOrderLinks(_previous: ResendState, formData: FormData): Promise<ResendState> {
  const emailValue = formData.get("email");
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  if (email === "" || !isEmailShape(email) || email.length > 320) {
    return { status: "error", error: "email_invalid" };
  }

  try {
    const supabase = createSecretClient();
    const token = crypto.randomUUID();
    const { data, error } = await supabase.rpc("claim_order_link_delivery", {
      p_email: email, p_token: token,
    });
    const facts = error === null ? readClaims(data) : null;
    if (facts && facts.length > 0) {
      const result = await sendOrderLinksEmail(email, facts);
      if (result !== "sent") {
        const { error: releaseError } = await supabase.rpc("release_order_link_delivery", { p_token: token });
        if (releaseError) console.warn("[mail] order link claim release failed");
      }
    }
  } catch {
    // Preserve the claim through expiry if the outcome could not be established.
    console.warn("[mail] order link recovery failed");
  }

  // The response is identical for an unknown address, a cooling address, and a delivery attempt.
  return { status: "sent" };
}
