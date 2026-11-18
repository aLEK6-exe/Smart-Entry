// Pure helpers for the payment proof upload (step 2.3, ORD-04): what a proof file may be, how its
// object is named in the private bucket, which files the browser compresses before sending, and
// how the errors of the proof action read. No database, storage or framework imports, so they are
// easy to unit test. The database and the bucket stay the real authority: everything here only
// checks early, builds names and decisions, and makes errors friendly. If a rule here and the
// bucket ever disagree, the bucket wins and the buyer sees a friendly error instead of a broken
// upload.
//
// The rules (they mirror the bucket and the table of 20261110120000_schema_v0.sql and
// attach_payment_proof in 20261118120000_attach_payment_proof.sql, whose messages this file maps;
// payment-proof-sql.test.ts reads that file to catch drift):
//   * Bucket `payment-proofs`, PRIVATE (a proof is a screenshot of somebody's bank transfer: only
//     the organizer's review roles ever see one, through short-lived signed URLs, which is 2.5's
//     business), 10 MiB (10485760 bytes) per file, only JPEG, PNG, WebP and PDF. No SVG (it can
//     carry script), no GIF, no HEIC (a browser cannot decode HEIC to compress it either; an iPhone
//     turns its HEIC photos into JPEG the moment the picker is offered exactly this list).
//   * Object names are `{event_id}/{order_id}/{file}` (the shape schema v0's storage read policy
//     walks): three segments, `{file}` a random lower-case UUID plus `.jpg`, `.png`, `.webp` or
//     `.pdf`. Every upload gets a NEW name and an object is never overwritten.
//   * The kind of a file is decided by its first bytes, never by its name or by the type the
//     browser reports: a text file renamed `.jpg` is refused, by the form early and by the action
//     for good.
//
// THE COMPRESSION (ORD-04, "client-side image compression"): a photo straight off a phone camera is
// 3-10 MiB, and inside an in-app browser on a slow link a 10 MiB upload is a failed upload, so an
// IMAGE bigger than PROOF_COMPRESS_MIN_BYTES is re-encoded by the BROWSER before it is sent: drawn
// onto a canvas scaled down to PROOF_COMPRESS_MAX_DIMENSION pixels on its longest side and saved
// as JPEG at PROOF_COMPRESS_QUALITY. The RULES live here (pure, unit-tested); the canvas itself
// lives in the client component, because a canvas cannot run in a unit test. The path to the
// canvas is the one every in-app browser can take (WhatsApp and Instagram both wrap the phone's
// own engine: WKWebView on iOS, Chromium WebView on Android): a plain <img> fed from an object
// URL and drawn onto a plain canvas — no OffscreenCanvas, no createImageBitmap, whose support in
// those WebViews has holes; and JPEG as the output, because every one of those engines encodes
// JPEG. PDFs are never compressed (a canvas cannot re-encode them anyway), and a compression that
// ENDED UP BIGGER than the original sends the original instead (`pickProofFile` below): a
// screenshot that is already small stays exactly as sharp as the buyer made it.
//
// What attach_payment_proof raises (SQLSTATE in brackets; see the migration header):
//   order_not_found [P0002] · order_closed [55000] · hold_expired [22023]
//   storage_path_invalid, mime_invalid, size_invalid, hash_invalid [22023]
//   storage_path_taken [23505, the case that will not happen from the app]
// The file errors (no_file, too_big, wrong_type, upload_failed) never come from the database: the
// proof action produces them before or around the call.

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

export const PROOF_BUCKET = "payment-proofs";

/** 10 MiB, the bucket's `file_size_limit` and the table's own check. */
export const PROOF_MAX_BYTES = 10485760;

/** The same limit in the unit people read ("up to 10 MB"). */
export const PROOF_MAX_MB = PROOF_MAX_BYTES / (1024 * 1024);

export const PROOF_KINDS = ["jpeg", "png", "webp", "pdf"] as const;
export type ProofKind = (typeof PROOF_KINDS)[number];

/** The type each kind is stored and served with. */
export const PROOF_MIME: Record<ProofKind, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

/** The file extension each kind gets in its object name. */
export const PROOF_EXTENSION: Record<ProofKind, string> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
  pdf: "pdf",
};

/**
 * For `<input type="file" accept>`: only a hint to the picker (the form and the action check the
 * real bytes again). Exactly the bucket's four types, spelled out one by one and never as
 * `image/*`: an iPhone offered `image/*` hands over HEIC files, which nothing on this side can
 * read, while an iPhone offered exactly this list converts the same photos to JPEG on the pick.
 */
export const PROOF_ACCEPT = PROOF_KINDS.map((kind) => PROOF_MIME[kind]).join(",");

/**
 * Recognises JPEG, PNG, WebP and PDF by their first bytes: FF D8 FF; 89 "PNG" 0D 0A 1A 0A; "RIFF"
 * + 4 size bytes + "WEBP"; and "%PDF-" (every PDF a payment app makes starts with it). Anything
 * else (a GIF, an SVG, a HEIC, a WAV, a file too short to tell) is null. Only the first 12 bytes
 * are looked at; a damaged file with a good header still passes, which is fine: this keeps the
 * wrong kind of file out, it does not validate documents.
 */
export function proofFileKind(bytes: Uint8Array): ProofKind | null {
  const startsWith = (signature: readonly number[], offset = 0): boolean =>
    bytes.length >= offset + signature.length && signature.every((value, i) => bytes[offset + i] === value);

  if (startsWith([0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  // "RIFF", then the 4 size bytes we skip, then "WEBP" ("WAVE" and "AVI " are RIFF files too).
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // % P D F -
  return null;
}

// ---------------------------------------------------------------------------
// The compression rules (ORD-04)
// ---------------------------------------------------------------------------

/** Images bigger than this are re-encoded by the browser before they are sent; smaller ones pass as picked. */
export const PROOF_COMPRESS_MIN_BYTES = 1024 * 1024;

/** The longest side of the re-encoded image, in pixels; anything above it is scaled down. */
export const PROOF_COMPRESS_MAX_DIMENSION = 2000;

/** The JPEG quality of the re-encoded image. */
export const PROOF_COMPRESS_QUALITY = 0.82;

/**
 * Whether the browser should re-encode this file before sending it: an IMAGE over the threshold.
 * A PDF is never compressed (a canvas cannot re-encode one), and neither is anything the sniffer
 * did not recognise (the form refuses that file before sending anyway).
 */
export function needsCompression(kind: ProofKind | null, sizeBytes: number): boolean {
  return kind !== null && kind !== "pdf" && sizeBytes > PROOF_COMPRESS_MIN_BYTES;
}

/**
 * The decision after the canvas answered: the compressed file is sent only when it is genuinely
 * smaller than what was picked. A re-encode that grew (a tiny image at high quality can) sends the
 * original, and so does a canvas that answered with nothing (size 0, an encode that failed):
 * an empty file is never the buyer's proof, so the buyer's own file is never made worse for nothing.
 */
export function pickProofFile(originalSize: number, compressedSize: number): "original" | "compressed" {
  return compressedSize > 0 && compressedSize < originalSize ? "compressed" : "original";
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const UUID_LOWER = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Exactly the shape the database accepts: a fixed regex, then the segment equality the caller
// checks (attach_payment_proof re-checks both, see the migration).
const PROOF_PATH = new RegExp(`^(${UUID_LOWER})/(${UUID_LOWER})/(${UUID_LOWER})\\.(jpg|png|webp|pdf)$`);

/** `{event_id}/{order_id}/{uuid}.jpg|png|webp|pdf`. All three ids are lower-cased, as the database reads them. */
export function proofObjectName(
  eventId: string,
  orderId: string,
  kind: ProofKind,
  uuid: string,
): string {
  return `${eventId.toLowerCase()}/${orderId.toLowerCase()}/${uuid.toLowerCase()}.${PROOF_EXTENSION[kind]}`;
}

/**
 * True when `path` is a proof object name that lives in THIS event's and THIS order's folder. Used
 * before deleting a file the upload just wrote, so the action can only ever delete a proof of the
 * order it is working on, whatever comes back.
 */
export function isProofPath(eventId: string, orderId: string, path: unknown): path is string {
  if (typeof path !== "string") return false;
  const found = PROOF_PATH.exec(path);
  return found !== null && found[1] === eventId.toLowerCase() && found[2] === orderId.toLowerCase();
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the proof upload may have to say about a failed send. */
export type ProofError =
  // Produced by the action (and, early, by the form), never by the database.
  | "no_file"
  | "too_big"
  | "wrong_type"
  | "upload_failed"
  // What attach_payment_proof raises, in the order the migration checks them.
  | "mime_invalid"
  | "size_invalid"
  | "hash_invalid"
  | "storage_path_invalid"
  | "order_not_found"
  | "order_closed"
  | "hold_expired"
  | "storage_path_taken"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what attach_payment_proof raises (see the header) to a friendly key. The messages are
 * matched first because the SQLSTATEs are shared (a 22023 means "a parameter was wrong", not which
 * one); the codes are the fallback for a hiccup that arrives as something unknown, which reads as
 * generic like everywhere else in the app.
 */
export function mapProofError(error: DbError): ProofError {
  const message = error.message ?? "";
  if (message.includes("order_not_found")) return "order_not_found";
  if (message.includes("order_closed")) return "order_closed";
  if (message.includes("hold_expired")) return "hold_expired";
  if (message.includes("storage_path_taken")) return "storage_path_taken";
  if (message.includes("storage_path_invalid")) return "storage_path_invalid";
  if (message.includes("mime_invalid")) return "mime_invalid";
  if (message.includes("size_invalid")) return "size_invalid";
  if (message.includes("hash_invalid")) return "hash_invalid";
  return "generic";
}

/**
 * The early, friendly check the form does the moment a file is chosen, from what the file itself
 * says: nothing chosen or empty, over the limit, or a content sniff that does not recognise the
 * bytes. Unlike the cover form (a signed-in organizer on a desktop), this reads the file's FIRST
 * BYTES even here, because the buyer is on a phone in an in-app browser whose "type" is only the
 * file name's extension: a screenshot saved without one arrives with an empty type that is
 * perfectly good, and a renamed file arrives with a lying one. null means "nothing wrong the form
 * can see".
 */
export function earlyProofFileError(file: { size: number; bytes: Uint8Array }): ProofError | null {
  if (file.size <= 0) return "no_file";
  if (file.size > PROOF_MAX_BYTES) return "too_big";
  if (proofFileKind(file.bytes) === null) return "wrong_type";
  return null;
}
