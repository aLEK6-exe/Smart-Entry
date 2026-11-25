"use server";

import { createHash } from "node:crypto";
import { verifyOrderToken } from "@/lib/order-link";
import { orderLinkKeys } from "@/lib/order-link-server";
import {
  isProofPath,
  mapProofError,
  PROOF_BUCKET,
  PROOF_MAX_BYTES,
  PROOF_MIME,
  proofFileKind,
  proofObjectName,
  type ProofError,
} from "@/lib/payment-proof";
import { createSecretClient } from "@/lib/supabase/secret";
import { sendProofNoticeEmail } from "@/lib/mail/tickets-email";
import type { ProofState } from "./proof-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (error: ProofError): ProofState => ({ status: "error", error });

// uploadProof() is the proof half of the checkout confirmation (step 2.3, ORD-04). The buyer is
// anonymous: possession of a valid signed order token is required. Submitted identifiers must
// match the token and the stored order before privileged storage access. Ours exist so
// a request that could not work never uploads a file, exactly like the cover action of 1.9c.
//
// THE ORDER OF THE WORK mirrors attach_payment_proof's own order of checks (the migration header of
// 20261118120000_attach_payment_proof.sql is the spec; src/lib/payment-proof.ts maps its messages):
//   1. The two ids, read out of the form: an order id that is not a UUID makes Postgres throw, so
//      it is stopped here; anything else is the database's business.
//   2. The file, by its own bytes and never by its name or the type the browser reports (a phone's
//      in-app browser reports the file name's extension, and a screenshot without one reports
//      nothing at all): present, within the limit, and sniffed to one of the four kinds. The KIND
//      decides both the stored mime type and the extension of the object name, so they can never
//      disagree. The client may have compressed the image already (the canvas rules of
//      payment-proof.ts); the server compresses nothing, it only re-checks what arrived.
//   3. The hash, computed here from the same bytes that are sent, so the row never disagrees with
//      the file (ORD-15's queue warning and the later dedup work all read it).
//   4. The upload: the file goes into the private bucket FIRST, through the secret-key client —
//      the anonymous buyer has no storage grant of any kind, and service_role is the only door.
//      A fresh UUID file name every time, upsert: false, so an object is never overwritten.
//   5. attach_payment_proof, under the order's lock. If it refuses (the hold elapsed while the
//      buyer was picking the file, the organizer approved from another tab), the file just
//      uploaded is deleted again — guarded by isProofPath, so the delete can only ever remove a
//      proof of THIS order — and the mapped message goes to the buyer. So the app can leave a
//      harmless leftover FILE, never a row without its file.
//
// DELIBERATELY NO revalidatePath, for the same reason placeOrder has none: the confirmation
// belongs to the buyer's own submit and must survive any router refresh, and nothing the public
// pages read changed.
export async function uploadProof(formData: FormData): Promise<ProofState> {
  const orderIdValue = formData.get("orderId");
  const eventIdValue = formData.get("eventId");
  const orderId = typeof orderIdValue === "string" ? orderIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  if (!UUID.test(orderId) || !UUID.test(eventId)) return fail("generic");

  const token = formData.get("orderToken");
  if (typeof token !== "string") return fail("generic");
  const verified = verifyOrderToken(token, { keys: orderLinkKeys() });
  if (!verified.ok || verified.orderId !== orderId.toLowerCase()) return fail("generic");

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("no_file");
  if (file.size > PROOF_MAX_BYTES) return fail("too_big");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = proofFileKind(bytes);
  if (kind === null) return fail("wrong_type");

  const hash = createHash("sha256").update(bytes).digest("hex");
  const name = proofObjectName(eventId, orderId, kind, crypto.randomUUID());

  const supabase = createSecretClient();
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id")
    .eq("id", verified.orderId)
    .eq("event_id", eventId.toLowerCase())
    .maybeSingle();
  if (orderError || !order) return fail("generic");

  const { error: uploadError } = await supabase.storage
    .from(PROOF_BUCKET)
    .upload(name, bytes, { contentType: PROOF_MIME[kind], upsert: false });
  if (uploadError !== null) return fail("upload_failed");

  const { error: attachError } = await supabase.rpc("attach_payment_proof", {
    p_order: orderId.toLowerCase(),
    p_storage_path: name,
    p_mime_type: PROOF_MIME[kind],
    p_size_bytes: bytes.byteLength,
    p_file_hash: hash,
  });
  if (attachError !== null) {
    // The row was refused; the file the upload just wrote goes away again, whatever the reason
    // was (see the header). A failed delete is ignored: the worst case is one unused file in the
    // bucket, and the buyer must see the real reason, not a housekeeping noise.
    if (isProofPath(eventId, orderId, name)) {
      try {
        await supabase.storage.from(PROOF_BUCKET).remove([name]);
      } catch {
        // ignored on purpose, see above
      }
    }
    return fail(mapProofError(attachError));
  }

  // ORD-14's e-mail half (2.7): the event's owners and managers are told a proof landed. Awaiting
  // the send (not `void`) keeps it inside the action's request — pageUrl needs the request's
  // headers — and the send itself NEVER throws and NEVER changes the buyer's answer: the upload
  // succeeded, the queue's count catches up, and a mail door that hiccuped is the delivery log's
  // to record, not the buyer's to read.
  await sendProofNoticeEmail(orderId.toLowerCase()).catch(() => undefined);

  return { status: "uploaded" };
}
