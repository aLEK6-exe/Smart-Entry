// Pure helpers for the event cover image (step 1.9c, Part 2): what a cover file may be, how its
// object is named, where the public copy lives and how the errors of the cover actions read.
// No database, storage or framework imports, so they are easy to unit test. The database and the
// bucket stay the real authority: everything here only checks early, builds names and addresses,
// and makes errors friendly. If a rule here and the bucket ever disagree, the bucket wins and the
// person sees a friendly error instead of a broken upload.
//
// The rules (they mirror supabase/migrations/20261113120000_event_covers.sql, and
// event-cover-sql.test.ts reads that file to catch drift):
//   * Bucket `event-covers`, PUBLIC (the public event page and the WhatsApp preview load the image
//     without signing in), 5 MiB (5242880 bytes) per file, only JPEG, PNG and WebP. No SVG (it can
//     carry script) and no GIF.
//   * Object names are `{event_id}/{file}`: two segments, `{file}` a random lower-case UUID plus
//     `.jpg`, `.png` or `.webp`. Every upload gets a NEW name and an object is never overwritten,
//     so a replaced cover can never be served from a stale cache.
//   * The kind of a file is decided by its first bytes, never by its name or by the type the browser
//     reports: a PDF or an SVG renamed `.jpg` is refused.
//
// What set_event_cover raises (SQLSTATE in brackets; see 20261113130000_event_cover_set.sql):
//   not authenticated [28000] · not allowed [42501] · event_locked [55000]
//   cover_invalid, cover_missing [22023] · event_not_found [P0002]
// The file errors (no_file, too_big, wrong_type, upload_failed) never come from the database: the
// cover actions produce them before or around the call.

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

export const COVER_BUCKET = "event-covers";

/** 5 MiB, the bucket's `file_size_limit`. */
export const COVER_MAX_BYTES = 5 * 1024 * 1024;
/** The same limit in the unit people read ("up to 5 MB"). */
export const COVER_MAX_MB = COVER_MAX_BYTES / (1024 * 1024);

export const COVER_KINDS = ["jpeg", "png", "webp"] as const;
export type CoverKind = (typeof COVER_KINDS)[number];

/** The type each kind is stored and served with. */
export const COVER_MIME: Record<CoverKind, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** The file extension each kind gets in its object name. */
export const COVER_EXTENSION: Record<CoverKind, string> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
};

/** For `<input type="file" accept>`: only a hint to the picker, the action checks again. */
export const COVER_ACCEPT = COVER_KINDS.map((kind) => COVER_MIME[kind]).join(",");

/**
 * Recognises JPEG, PNG and WebP by their first bytes: FF D8 FF; 89 "PNG" 0D 0A 1A 0A; and "RIFF"
 * + 4 size bytes + "WEBP". Anything else (a PDF, an SVG, a GIF, a HEIC, a WAV, a file that is too
 * short to tell) is null. Only the first 12 bytes are looked at; a damaged file with a good
 * header still passes, which is fine: this keeps the wrong kind of file out, it does not
 * validate images.
 */
export function coverFileKind(bytes: Uint8Array): CoverKind | null {
  const startsWith = (signature: readonly number[], offset = 0): boolean =>
    bytes.length >= offset + signature.length && signature.every((value, i) => bytes[offset + i] === value);

  if (startsWith([0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  // "RIFF", then the 4 size bytes we skip, then "WEBP" ("WAVE" and "AVI " are RIFF files too).
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  return null;
}

// ---------------------------------------------------------------------------
// Names and addresses
// ---------------------------------------------------------------------------

const UUID_LOWER = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Exactly the shape the database accepts: private.can_manage_cover_object and set_event_cover.
const COVER_PATH = new RegExp(`^(${UUID_LOWER})/${UUID_LOWER}\\.(jpg|png|webp)$`);

/** `{event_id}/{uuid}.jpg|png|webp`. Both ids are lower-cased, as the database pattern requires. */
export function coverObjectName(eventId: string, kind: CoverKind, uuid: string): string {
  return `${eventId.toLowerCase()}/${uuid.toLowerCase()}.${COVER_EXTENSION[kind]}`;
}

/**
 * True when `path` is a cover object name that lives in THIS event's folder. Used before deleting
 * a file the database named, so the app can only ever delete a cover of the event it is working
 * on, whatever comes back.
 */
export function isCoverPath(eventId: string, path: unknown): path is string {
  if (typeof path !== "string") return false;
  const found = COVER_PATH.exec(path);
  return found !== null && found[1] === eventId.toLowerCase();
}

/**
 * The address anybody can open without signing in, or null when there is no cover (or the stored
 * value is not a cover name: a made-up path is never turned into a link). `baseUrl` is the
 * Supabase address (NEXT_PUBLIC_SUPABASE_URL), which differs between local and hosted.
 */
export function coverPublicUrl(baseUrl: string, path: string | null | undefined): string | null {
  if (typeof path !== "string" || !COVER_PATH.test(path)) return null;
  return `${baseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${COVER_BUCKET}/${path}`;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the cover section may have to say about a failed upload or removal. */
export type CoverError =
  // Produced by the actions (and, early, by the form), never by the database.
  | "no_file"
  | "too_big"
  | "wrong_type"
  | "upload_failed"
  // What set_event_cover raises.
  | "event_locked"
  | "cover_invalid"
  | "cover_missing"
  | "not_allowed"
  | "not_found"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what set_event_cover raises (see the header) to a friendly key. An expired session reaches
 * the database as "anon" and fails with 42501, so it reads as not_allowed, the same way the other
 * actions treat it. Anything unknown is generic.
 */
export function mapCoverError(error: DbError): CoverError {
  const message = error.message ?? "";
  if (message.includes("event_locked")) return "event_locked";
  if (message.includes("cover_invalid")) return "cover_invalid";
  if (message.includes("cover_missing")) return "cover_missing";
  if (message.includes("event_not_found") || error.code === "P0002") return "not_found";
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "not_allowed";
  }
  return "generic";
}

/**
 * The early, friendly check the form does the moment a file is chosen, from what the browser
 * reports: nothing chosen or empty, over the limit, or a reported type that is not one of the
 * three. A file whose reported type is EMPTY is let through (some systems cannot tell), and so is
 * any file whose reported type is one of the three, whatever its real content: the browser takes
 * the type from the file name, so only the first bytes, which only the action reads, can tell a
 * PDF renamed `.jpg`. null means "nothing wrong that the browser can see".
 */
export function earlyCoverFileError(file: { size: number; type: string }): CoverError | null {
  if (file.size <= 0) return "no_file";
  if (file.size > COVER_MAX_BYTES) return "too_big";
  const type = file.type.trim().toLowerCase();
  if (type !== "" && !COVER_KINDS.some((kind) => COVER_MIME[kind] === type)) return "wrong_type";
  return null;
}
