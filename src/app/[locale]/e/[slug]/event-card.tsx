import { ImageResponse } from "next/og";
import { iconPaths, type IconName } from "@/components/ui/icon";
import { APP_NAME } from "@/lib/constants";
import { COVER_MIME, coverFileKind, coverPublicUrl } from "@/lib/event-cover";
import {
  CARD_COLORS,
  CARD_COVER_TIMEOUT_MS,
  CARD_MAX_COVER_BYTES,
  CARD_SIZE,
  cardText,
  withAlpha,
} from "@/lib/og-card";
import { supabaseEnv } from "@/lib/supabase/env";
import { eventWhenText } from "@/lib/event-when";
import { loadPublicEvent } from "./load-event";

// The WhatsApp preview card (step 1.15, Part 3): a 1200×630 PNG built at request time by `next/og`,
// served by Next's file convention at `/e/{slug}/opengraph-image`.
//
// WHY A CARD AND NOT THE COVER FILE (decision (a)): a cover may be 5 MiB, and WhatsApp drops an
// image it finds too big — no picture at all. This card is small by construction, so the preview
// always has one, and it DRAWS the cover inside it, so the cover still appears. An event with no
// cover gets the tinted band with the calendar, the same placeholder the event page shows.
//
// WHY THE PHOTO IS A BAND AND NOT THE WHOLE BACKGROUND (measured, not guessed): `ImageResponse`
// only emits PNG, and a full-bleed photograph costs ~950 KB, because PNG does not compress detail.
// Branch's own help page says WhatsApp, unlike Facebook (8 MB), refuses preview images that are too
// large — so a card that reproduced the size problem would defeat its own purpose. Keeping the photo
// to the top band leaves the card at a fraction of that (see the note in `requirements.md`), and it
// also reads better as a thumbnail: the text sits on flat colour instead of on a photo.
//
// The cover is fetched here and inlined as a data URL rather than handed to the renderer as a
// remote address, so three things are decided before anything is drawn: it answers 2xx, it is not
// larger than `CARD_MAX_COVER_BYTES`, and its first bytes really are a JPEG, PNG or WebP
// (`coverFileKind`, the same reader the upload uses). Anything else — a slow bucket, a 404, a
// 6 MiB photo — falls back to the tinted band. A card is worth more than a correct picture.
//
// THE LOOK is Daylight's light theme (see `CARD_COLORS`): the warm page colour for the body, dark
// text, and the violet only as the small mark beside the product's name and as the tint of a band
// with no photo. The one thing it cannot use is the display font: Next's font loader
// downloads Bricolage Grotesque at build time into `.next`, which is not a path a request can read,
// so the card is drawn in the font `next/og` ships (Geist Regular, one weight). Hierarchy comes from
// SIZE and COLOUR instead of weight. (The word for that loader is deliberately not written here:
// `design-tokens.test.ts` requires that only the locale layout imports it.)
//
// A slug that does not load is NOT an error: the card answers a plain brand card. WhatsApp shows
// something either way, and a broken image would be worse than a quiet one.
//
// WHY THIS IS NOT THE ROUTE ITSELF. The route is `src/app/api/og/route.ts`, outside `[locale]`, for
// the reason written in `preview.ts`: Next's `opengraph-image` file convention builds the image's
// address from the request's `Host` header and the route's internal path, so behind a proxy it
// advertised `http://localhost:3000/es/…` and WhatsApp fetched nothing. Here the card is only a
// renderer, and the address is built by the caller from the same origin as `og:url`.

/** The height of the photo band; the body is what is left of the 630. */
const BAND_HEIGHT = 200;
const BODY_HEIGHT = CARD_SIZE.height - BAND_HEIGHT;

/** The side of the icon on a band with no photo. */
const BAND_ICON_SIZE = 84;

/**
 * An icon of the product, drawn for the card: the same strokes `Icon` draws, with the size and
 * the colour as attributes, because the renderer reads no class and has no "current colour".
 */
function CardIcon({ name, size, color }: { name: IconName; size: number; color: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {iconPaths(name).map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

type CardInput = { slug: string; locale: string };

/**
 * The cover as a data URL, or null when it should not be drawn. Never throws and never waits longer
 * than `CARD_COVER_TIMEOUT_MS`: the card must render even when storage is having a bad day.
 */
async function coverDataUrl(path: string | null): Promise<string | null> {
  if (path === null) return null;
  const url = coverPublicUrl(supabaseEnv().url, path);
  if (url === null) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CARD_COVER_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) return null;
    // A declared size above the ceiling is refused before the body is read at all.
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > CARD_MAX_COVER_BYTES) return null;

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > CARD_MAX_COVER_BYTES) return null;
    const kind = coverFileKind(bytes);
    if (kind === null) return null;
    return `data:${COVER_MIME[kind]};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return null; // aborted, refused, or not an image after all
  } finally {
    clearTimeout(timer);
  }
}

export async function renderEventCard({ slug, locale }: CardInput): Promise<ImageResponse> {
  const result = await loadPublicEvent(slug);
  const event = result.status === "ok" ? result.page.event : null;

  const text = cardText({
    title: event?.title ?? null,
    when: event === null ? null : await eventWhenText(event, locale),
    place: event === null ? null : (event.venueName ?? event.address),
    organizer: event?.organization?.name ?? null,
  });
  const cover = event === null ? null : await coverDataUrl(event.coverImagePath);

  // One line for the details, joined the way the Open Graph description joins them, so the card and
  // the preview text say the same thing.
  const details = text.details;
  // Without an event the card IS the product name, so the footer would say it twice.
  const showProductInFooter = text.title !== null;

  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: CARD_SIZE.width,
          height: CARD_SIZE.height,
          backgroundColor: CARD_COLORS.page,
        }}
      >
        {/* The photo band. No photo: the tinted band and an icon, the placeholder the hero uses
            (a calendar for an event, the ticket of the home page when there is no event). */}
        <div
          style={{
            display: "flex",
            position: "relative",
            width: CARD_SIZE.width,
            height: BAND_HEIGHT,
            backgroundColor: CARD_COLORS.accentSoft,
          }}
        >
          {cover !== null && (
            <img
              src={cover}
              width={CARD_SIZE.width}
              height={BAND_HEIGHT}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: CARD_SIZE.width,
                height: BAND_HEIGHT,
                objectFit: "cover",
              }}
            />
          )}
          {/* A veil over the photo, then a short fade into the body. The veil is not decoration: a
              photograph is what makes the PNG large (PNG does not compress detail), and knocking its
              contrast down is what keeps the card small enough for WhatsApp to accept. It also stops
              a loud cover from competing with the text below it. Only a photo gets it: the tinted
              band is flat colour already. */}
          {cover !== null && (
            <div
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: CARD_SIZE.width,
                height: BAND_HEIGHT,
                backgroundColor: withAlpha(CARD_COLORS.page, 0.35),
              }}
            />
          )}
          {/* A short fade so the band meets the body instead of ending in a hard line. */}
          <div
            style={{
              position: "absolute",
              left: 0,
              bottom: 0,
              width: CARD_SIZE.width,
              height: 90,
              backgroundImage: `linear-gradient(180deg, ${withAlpha(CARD_COLORS.page, 0)} 0%, ${withAlpha(CARD_COLORS.page, 0.55)} 60%, ${CARD_COLORS.page} 100%)`,
            }}
          />
          {/* The icon of a band with no photo, drawn last so the fade does not wash its foot. */}
          {cover === null && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                position: "absolute",
                top: 0,
                left: 0,
                width: CARD_SIZE.width,
                height: BAND_HEIGHT,
              }}
            >
              <CardIcon
                name={event === null ? "ticket" : "calendar"}
                size={BAND_ICON_SIZE}
                color={CARD_COLORS.accentText}
              />
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: CARD_SIZE.width,
            height: BODY_HEIGHT,
            paddingLeft: 72,
            paddingRight: 72,
            paddingTop: 30,
            paddingBottom: 44,
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 58,
              lineHeight: 1.12,
              letterSpacing: -1.6,
              color: CARD_COLORS.fg,
            }}
          >
            {text.title ?? APP_NAME}
          </div>

          {details !== null && (
            <div style={{ display: "flex", marginTop: 18, fontSize: 30, color: CARD_COLORS.muted }}>
              {details}
            </div>
          )}

          <div style={{ display: "flex", flexGrow: 1 }} />

          <div style={{ display: "flex", height: 1, backgroundColor: CARD_COLORS.line }} />

          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: 16,
            }}
          >
            <div style={{ display: "flex", fontSize: 26, color: CARD_COLORS.muted }}>
              {text.organizer ?? ""}
            </div>
            {showProductInFooter && (
              <div style={{ display: "flex", flexDirection: "row", alignItems: "center" }}>
                <div
                  style={{
                    width: 12,
                    height: 12,
                    marginRight: 12,
                    borderRadius: 3,
                    backgroundColor: CARD_COLORS.accent,
                  }}
                />
                <div style={{ display: "flex", fontSize: 24, letterSpacing: 4, color: CARD_COLORS.fg }}>
                  {APP_NAME.toUpperCase()}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    ),
    { ...CARD_SIZE },
  );
}
