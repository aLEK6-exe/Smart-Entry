import { describe, expect, it } from "vitest";
import {
  PROOF_ACCEPT,
  PROOF_BUCKET,
  PROOF_COMPRESS_MAX_DIMENSION,
  PROOF_COMPRESS_MIN_BYTES,
  PROOF_COMPRESS_QUALITY,
  PROOF_EXTENSION,
  PROOF_KINDS,
  PROOF_MAX_BYTES,
  PROOF_MAX_MB,
  PROOF_MIME,
  earlyProofFileError,
  isProofPath,
  mapProofError,
  needsCompression,
  pickProofFile,
  proofFileKind,
  proofObjectName,
} from "./payment-proof";

const EVENT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ORDER = "123e4567-e89b-42d3-a456-426614174000";
const FILE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER_EVENT = "9f8b7c6d-1234-5678-9abc-def012345678";
const OTHER_ORDER = "aaaabbbb-cccc-4ddd-8eee-ffff00001111";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

// Real signatures, the way the files arrive.
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d);
const WEBP = bytes(...ascii("RIFF"), 0x24, 0x08, 0, 0, ...ascii("WEBP"), ...ascii("VP8 "));
const PDF = bytes(...ascii("%PDF-1.4\n"), 1, 2, 3, 4, 5, 6);

describe("limits and types", () => {
  it("are the ones the bucket and the table have", () => {
    expect(PROOF_BUCKET).toBe("payment-proofs");
    expect(PROOF_MAX_BYTES).toBe(10485760);
    expect(PROOF_MAX_MB).toBe(10);
    expect([...PROOF_KINDS]).toEqual(["jpeg", "png", "webp", "pdf"]);
    expect(PROOF_MIME).toEqual({
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      pdf: "application/pdf",
    });
    expect(PROOF_EXTENSION).toEqual({ jpeg: "jpg", png: "png", webp: "webp", pdf: "pdf" });
    expect(PROOF_ACCEPT).toBe("image/jpeg,image/png,image/webp,application/pdf");
  });
});

describe("proofFileKind", () => {
  it("recognises a JPEG by FF D8 FF", () => {
    expect(proofFileKind(JPEG)).toBe("jpeg");
    expect(proofFileKind(bytes(0xff, 0xd8, 0xff))).toBe("jpeg");
  });

  it("recognises a PNG by its 8-byte signature", () => {
    expect(proofFileKind(PNG)).toBe("png");
  });

  it("recognises a WebP by RIFF, 4 size bytes and WEBP", () => {
    expect(proofFileKind(WEBP)).toBe("webp");
    // exactly 12 bytes is enough
    expect(proofFileKind(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBP")))).toBe("webp");
  });

  it("recognises a PDF by %PDF-", () => {
    expect(proofFileKind(PDF)).toBe("pdf");
    expect(proofFileKind(bytes(...ascii("%PDF-")))).toBe("pdf");
  });

  it("refuses other RIFF files (WAV, AVI)", () => {
    expect(proofFileKind(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WAVE")))).toBeNull();
    expect(proofFileKind(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("AVI ")))).toBeNull();
  });

  it("refuses a GIF, an SVG and a HEIC", () => {
    expect(proofFileKind(bytes(...ascii("GIF89a")))).toBeNull();
    expect(proofFileKind(bytes(...ascii("<svg on")))).toBeNull();
    expect(proofFileKind(bytes(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, ...ascii("heic")))).toBeNull();
  });

  it("refuses files too short to tell and empty ones", () => {
    expect(proofFileKind(bytes())).toBeNull();
    expect(proofFileKind(bytes(0xff))).toBeNull();
    expect(proofFileKind(bytes(0xff, 0xd8))).toBeNull();
    expect(proofFileKind(bytes(...ascii("%PD")))).toBeNull();
  });
});

describe("the compression rules", () => {
  it("compress only images over the threshold, never PDFs or unknown files", () => {
    expect(PROOF_COMPRESS_MIN_BYTES).toBe(1048576);
    expect(PROOF_COMPRESS_MAX_DIMENSION).toBe(2000);
    expect(PROOF_COMPRESS_QUALITY).toBe(0.82);

    expect(needsCompression("jpeg", 1048577)).toBe(true);
    expect(needsCompression("jpeg", 1048576)).toBe(false);
    expect(needsCompression("png", 10 * 1024 * 1024)).toBe(true);
    expect(needsCompression("webp", 1048577)).toBe(true);
    expect(needsCompression("pdf", 10 * 1024 * 1024)).toBe(false);
    expect(needsCompression(null, 10 * 1024 * 1024)).toBe(false);
  });

  it("send the compressed file only when it is genuinely smaller", () => {
    expect(pickProofFile(3_000_000, 400_000)).toBe("compressed");
    expect(pickProofFile(1_050_000, 1_050_000)).toBe("original");
    expect(pickProofFile(1_050_000, 1_100_000)).toBe("original");
    expect(pickProofFile(3_000_000, 0)).toBe("original");
  });
});

describe("proofObjectName", () => {
  it("builds {event}/{order}/{uuid}.{ext} with lower-case ids", () => {
    expect(proofObjectName(EVENT.toUpperCase(), ORDER, "jpeg", FILE)).toBe(
      `${EVENT}/${ORDER}/${FILE}.jpg`,
    );
    expect(proofObjectName(EVENT, ORDER, "pdf", FILE)).toBe(`${EVENT}/${ORDER}/${FILE}.pdf`);
  });
});

describe("isProofPath", () => {
  it("accepts only paths inside this event's and this order's folder", () => {
    const path = proofObjectName(EVENT, ORDER, "webp", FILE);
    expect(isProofPath(EVENT, ORDER, path)).toBe(true);
    expect(isProofPath(EVENT.toUpperCase(), ORDER.toUpperCase(), path)).toBe(true);

    expect(isProofPath(OTHER_EVENT, ORDER, path)).toBe(false);
    expect(isProofPath(EVENT, OTHER_ORDER, path)).toBe(false);
  });

  it("refuses everything that is not a proof object name", () => {
    expect(isProofPath(EVENT, ORDER, null)).toBe(false);
    expect(isProofPath(EVENT, ORDER, 42)).toBe(false);
    expect(isProofPath(EVENT, ORDER, "")).toBe(false);
    expect(isProofPath(EVENT, ORDER, `${EVENT}/${FILE}.jpg`)).toBe(false);
    expect(isProofPath(EVENT, ORDER, `${EVENT}/${ORDER}/${FILE}.gif`)).toBe(false);
    expect(isProofPath(EVENT, ORDER, `${EVENT}/${ORDER}/${FILE}.jpg/x`)).toBe(false);
    expect(isProofPath(EVENT, ORDER, `x/${ORDER}/${FILE}.jpg`)).toBe(false);
  });
});

describe("mapProofError", () => {
  it("maps every message attach_payment_proof raises", () => {
    expect(mapProofError({ message: "order_not_found" })).toBe("order_not_found");
    expect(mapProofError({ message: "ERROR: order_closed" })).toBe("order_closed");
    expect(mapProofError({ message: "hold_expired" })).toBe("hold_expired");
    expect(mapProofError({ message: "storage_path_taken" })).toBe("storage_path_taken");
    expect(mapProofError({ message: "storage_path_invalid" })).toBe("storage_path_invalid");
    expect(mapProofError({ message: "mime_invalid" })).toBe("mime_invalid");
    expect(mapProofError({ message: "size_invalid" })).toBe("size_invalid");
    expect(mapProofError({ message: "hash_invalid" })).toBe("hash_invalid");
  });

  it("reads anything else as generic, like every other action", () => {
    expect(mapProofError({})).toBe("generic");
    expect(mapProofError({ message: null })).toBe("generic");
    expect(mapProofError({ message: "something new" })).toBe("generic");
  });
});

describe("earlyProofFileError", () => {
  it("reads the bytes, not the reported type: a real file with an empty or lying type passes", () => {
    expect(earlyProofFileError({ size: 1000, bytes: JPEG })).toBeNull();
    expect(earlyProofFileError({ size: 1000, bytes: PDF })).toBeNull();
  });

  it("refuses nothing-chosen, over-limit and unrecognized content", () => {
    expect(earlyProofFileError({ size: 0, bytes: JPEG })).toBe("no_file");
    expect(earlyProofFileError({ size: 10485761, bytes: JPEG })).toBe("too_big");
    expect(earlyProofFileError({ size: 10485760, bytes: JPEG })).toBeNull();
    expect(earlyProofFileError({ size: 1000, bytes: bytes(...ascii("GIF89a")) })).toBe("wrong_type");
    expect(earlyProofFileError({ size: 5, bytes: bytes(1, 2, 3, 4, 5) })).toBe("wrong_type");
  });
});
