import { describe, expect, it } from "vitest";
import {
  COVER_ACCEPT,
  COVER_BUCKET,
  COVER_EXTENSION,
  COVER_KINDS,
  COVER_MAX_BYTES,
  COVER_MAX_MB,
  COVER_MIME,
  coverFileKind,
  coverObjectName,
  coverPublicUrl,
  earlyCoverFileError,
  isCoverPath,
  mapCoverError,
  type CoverError,
} from "./event-cover";

const EVENT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER_EVENT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const FILE = "123e4567-e89b-42d3-a456-426614174000";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

describe("limits and types", () => {
  it("are the ones the bucket has", () => {
    expect(COVER_BUCKET).toBe("event-covers");
    expect(COVER_MAX_BYTES).toBe(5242880);
    expect(COVER_MAX_MB).toBe(5);
    expect([...COVER_KINDS]).toEqual(["jpeg", "png", "webp"]);
    expect(COVER_MIME).toEqual({ jpeg: "image/jpeg", png: "image/png", webp: "image/webp" });
    expect(COVER_EXTENSION).toEqual({ jpeg: "jpg", png: "png", webp: "webp" });
    expect(COVER_ACCEPT).toBe("image/jpeg,image/png,image/webp");
  });
});

describe("coverFileKind", () => {
  it("recognises a JPEG by FF D8 FF", () => {
    expect(coverFileKind(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46))).toBe("jpeg");
    expect(coverFileKind(bytes(0xff, 0xd8, 0xff))).toBe("jpeg");
  });

  it("recognises a PNG by its 8-byte signature", () => {
    expect(coverFileKind(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d))).toBe("png");
  });

  it("recognises a WebP by RIFF, 4 size bytes and WEBP", () => {
    expect(coverFileKind(bytes(...ascii("RIFF"), 0x24, 0x08, 0, 0, ...ascii("WEBP"), ...ascii("VP8 ")))).toBe(
      "webp",
    );
    // exactly 12 bytes is enough
    expect(coverFileKind(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBP")))).toBe("webp");
  });

  it("refuses other RIFF files (WAV, AVI)", () => {
    expect(coverFileKind(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WAVE")))).toBeNull();
    expect(coverFileKind(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("AVI ")))).toBeNull();
  });

  it("refuses a PDF, an SVG, a GIF and a HEIC, whatever they were renamed to", () => {
    expect(coverFileKind(bytes(...ascii("%PDF-1.7\n")))).toBeNull();
    expect(coverFileKind(bytes(...ascii('<svg xmlns="http://www.w3.org/2000/svg"></svg>')))).toBeNull();
    expect(coverFileKind(bytes(...ascii("<?xml version=\"1.0\"?><svg/>")))).toBeNull();
    expect(coverFileKind(bytes(...ascii("GIF89a"), 1, 0, 1, 0))).toBeNull();
    // an ISO base media file: 4 size bytes, "ftyp", brand "heic"
    expect(coverFileKind(bytes(0, 0, 0, 0x18, ...ascii("ftypheic")))).toBeNull();
  });

  it("refuses files too short to tell", () => {
    expect(coverFileKind(bytes())).toBeNull();
    expect(coverFileKind(bytes(0xff, 0xd8))).toBeNull();
    expect(coverFileKind(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a))).toBeNull(); // 7 of 8 bytes
    expect(coverFileKind(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEB")))).toBeNull(); // 11 of 12 bytes
  });

  it("only looks at the start: a signature further in does not count", () => {
    expect(coverFileKind(bytes(0, 0xff, 0xd8, 0xff))).toBeNull();
    expect(coverFileKind(bytes(...ascii("xRIFF"), 1, 2, 3, ...ascii("WEBP")))).toBeNull();
  });
});

describe("coverObjectName", () => {
  it("is {event}/{uuid}.{extension}", () => {
    expect(coverObjectName(EVENT, "jpeg", FILE)).toBe(`${EVENT}/${FILE}.jpg`);
    expect(coverObjectName(EVENT, "png", FILE)).toBe(`${EVENT}/${FILE}.png`);
    expect(coverObjectName(EVENT, "webp", FILE)).toBe(`${EVENT}/${FILE}.webp`);
  });

  it("lower-cases both ids, which is what the database pattern needs", () => {
    expect(coverObjectName(EVENT.toUpperCase(), "png", FILE.toUpperCase())).toBe(`${EVENT}/${FILE}.png`);
  });

  it("always passes isCoverPath for its own event", () => {
    for (const kind of COVER_KINDS) {
      expect(isCoverPath(EVENT, coverObjectName(EVENT, kind, FILE))).toBe(true);
    }
  });
});

describe("isCoverPath", () => {
  const good = `${EVENT}/${FILE}.jpg`;

  it("accepts a cover of this event, with the event id in any case", () => {
    expect(isCoverPath(EVENT, good)).toBe(true);
    expect(isCoverPath(EVENT.toUpperCase(), good)).toBe(true);
  });

  it("refuses the folder of another event", () => {
    expect(isCoverPath(OTHER_EVENT, good)).toBe(false);
  });

  it("refuses anything that is not exactly two segments of the right shape", () => {
    expect(isCoverPath(EVENT, `${EVENT}/${FILE}.jpeg`)).toBe(false);
    expect(isCoverPath(EVENT, `${EVENT}/${FILE}.JPG`)).toBe(false);
    expect(isCoverPath(EVENT, `${EVENT}/${FILE}.gif`)).toBe(false);
    expect(isCoverPath(EVENT, `${EVENT}/${FILE}`)).toBe(false);
    expect(isCoverPath(EVENT, `${EVENT}/nested/${FILE}.jpg`)).toBe(false);
    expect(isCoverPath(EVENT, `/${EVENT}/${FILE}.jpg`)).toBe(false);
    expect(isCoverPath(EVENT, `${good}\n`)).toBe(false);
    expect(isCoverPath(EVENT, `${EVENT}/../${FILE}.jpg`)).toBe(false);
    expect(isCoverPath(EVENT, `not-a-uuid/${FILE}.jpg`)).toBe(false);
    expect(isCoverPath(EVENT, "")).toBe(false);
  });

  it("refuses a value that is not text", () => {
    expect(isCoverPath(EVENT, null)).toBe(false);
    expect(isCoverPath(EVENT, undefined)).toBe(false);
    expect(isCoverPath(EVENT, 42)).toBe(false);
  });
});

describe("coverPublicUrl", () => {
  const path = `${EVENT}/${FILE}.webp`;

  it("builds the public Storage address", () => {
    expect(coverPublicUrl("http://127.0.0.1:54321", path)).toBe(
      `http://127.0.0.1:54321/storage/v1/object/public/event-covers/${path}`,
    );
  });

  it("does not double the slash when the base ends with one", () => {
    expect(coverPublicUrl("https://abc.supabase.co/", path)).toBe(
      `https://abc.supabase.co/storage/v1/object/public/event-covers/${path}`,
    );
    expect(coverPublicUrl("https://abc.supabase.co///", path)).toBe(
      `https://abc.supabase.co/storage/v1/object/public/event-covers/${path}`,
    );
  });

  it("is null when there is no cover", () => {
    expect(coverPublicUrl("http://127.0.0.1:54321", null)).toBeNull();
    expect(coverPublicUrl("http://127.0.0.1:54321", undefined)).toBeNull();
    expect(coverPublicUrl("http://127.0.0.1:54321", "")).toBeNull();
  });

  it("is null for a stored value that is not a cover name, so it never becomes a link", () => {
    expect(coverPublicUrl("http://127.0.0.1:54321", "../../secret.png")).toBeNull();
    expect(coverPublicUrl("http://127.0.0.1:54321", `${EVENT}/../${FILE}.jpg`)).toBeNull();
    expect(coverPublicUrl("http://127.0.0.1:54321", "cover.jpg")).toBeNull();
    expect(coverPublicUrl("http://127.0.0.1:54321", `${EVENT}/${FILE}.svg`)).toBeNull();
  });
});

describe("mapCoverError", () => {
  const cases: [string, { message?: string; code?: string }, CoverError][] = [
    ["event_locked", { message: "event_locked", code: "55000" }, "event_locked"],
    ["cover_invalid", { message: "cover_invalid", code: "22023" }, "cover_invalid"],
    ["cover_missing", { message: "cover_missing", code: "22023" }, "cover_missing"],
    ["event_not_found by message", { message: "event_not_found", code: "P0002" }, "not_found"],
    ["event_not_found by code", { message: "no data", code: "P0002" }, "not_found"],
    ["not allowed", { message: "not allowed", code: "42501" }, "not_allowed"],
    ["42501 with another message", { message: "permission denied", code: "42501" }, "not_allowed"],
    ["not authenticated", { message: "not authenticated", code: "28000" }, "not_allowed"],
    ["not authenticated, no code", { message: "not authenticated" }, "not_allowed"],
    ["something else", { message: "boom", code: "XX000" }, "generic"],
    ["an empty error", {}, "generic"],
  ];

  it.each(cases)("%s", (_name, error, expected) => {
    expect(mapCoverError(error)).toBe(expected);
  });

  it("treats a null message like no message", () => {
    expect(mapCoverError({ message: null, code: null })).toBe("generic");
  });

  it("never returns the file errors: only the actions produce those", () => {
    const fileErrors: CoverError[] = ["no_file", "too_big", "wrong_type", "upload_failed"];
    for (const [, error] of cases) {
      expect(fileErrors.includes(mapCoverError(error))).toBe(false);
    }
  });
});

describe("earlyCoverFileError", () => {
  it("accepts a normal image of any of the three types", () => {
    expect(earlyCoverFileError({ size: 2_000_000, type: "image/jpeg" })).toBeNull();
    expect(earlyCoverFileError({ size: 2_000_000, type: "image/png" })).toBeNull();
    expect(earlyCoverFileError({ size: 2_000_000, type: "image/webp" })).toBeNull();
  });

  it("says no_file for an empty file", () => {
    expect(earlyCoverFileError({ size: 0, type: "image/jpeg" })).toBe("no_file");
  });

  it("accepts exactly 5 MiB and refuses one byte more", () => {
    expect(earlyCoverFileError({ size: COVER_MAX_BYTES, type: "image/png" })).toBeNull();
    expect(earlyCoverFileError({ size: COVER_MAX_BYTES + 1, type: "image/png" })).toBe("too_big");
  });

  it("refuses a type that is not one of the three", () => {
    expect(earlyCoverFileError({ size: 1000, type: "image/svg+xml" })).toBe("wrong_type");
    expect(earlyCoverFileError({ size: 1000, type: "image/gif" })).toBe("wrong_type");
    expect(earlyCoverFileError({ size: 1000, type: "image/heic" })).toBe("wrong_type");
    expect(earlyCoverFileError({ size: 1000, type: "application/pdf" })).toBe("wrong_type");
  });

  it("lets an empty reported type through: the action decides by the first bytes", () => {
    expect(earlyCoverFileError({ size: 1000, type: "" })).toBeNull();
    expect(earlyCoverFileError({ size: 1000, type: "  " })).toBeNull();
  });

  it("ignores case in the reported type", () => {
    expect(earlyCoverFileError({ size: 1000, type: "IMAGE/JPEG" })).toBeNull();
  });

  it("reports too big before the wrong type", () => {
    expect(earlyCoverFileError({ size: COVER_MAX_BYTES + 1, type: "application/pdf" })).toBe("too_big");
  });
});
