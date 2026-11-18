// QR decoding for the scanner. Native BarcodeDetector where it exists (Chrome on Android),
// otherwise jsQR (pure JavaScript, bundled, no WASM file that could fail to load offline).
// Whether jsQR is fast enough on the slowest phone is what Spike B measures.

import jsQR from "jsqr";

export type DecoderChoice = "auto" | "native" | "jsqr";
export type DecoderName = "BarcodeDetector" | "jsQR";

export type Decoder = {
  name: DecoderName;
  /** Returns the text of one QR code in the current video frame, or null. */
  decode: (video: HTMLVideoElement) => Promise<string | null>;
};

type DetectorLike = { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
type DetectorConstructor = new (options?: { formats: string[] }) => DetectorLike;

function nativeConstructor(): DetectorConstructor | undefined {
  if (typeof window === "undefined") {
    return undefined; // server-side prerender
  }
  return (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
}

export function nativeDecoderAvailable(): boolean {
  return nativeConstructor() !== undefined;
}

function jsQrDecoder(): Decoder {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return {
    name: "jsQR",
    decode: async (video) => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (context === null || width === 0 || height === 0) {
        return null;
      }
      // Centre square (what the viewfinder shows), scaled down to at most 640 px.
      const side = Math.min(width, height);
      const size = Math.min(side, 640);
      if (canvas.width !== size) {
        canvas.width = size;
        canvas.height = size;
      }
      context.drawImage(video, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
      const image = context.getImageData(0, 0, size, size);
      const code = jsQR(image.data, size, size, { inversionAttempts: "dontInvert" });
      return code === null ? null : code.data;
    },
  };
}

export function createDecoder(choice: DecoderChoice): Decoder {
  const fallback = jsQrDecoder();
  const Native = nativeConstructor();
  if (choice === "jsqr" || Native === undefined) {
    return fallback;
  }

  let detector: DetectorLike;
  try {
    detector = new Native({ formats: ["qr_code"] });
  } catch {
    return fallback;
  }

  const decoder: Decoder = {
    name: "BarcodeDetector",
    decode: async (video) => {
      if (decoder.name === "jsQR") {
        return fallback.decode(video);
      }
      try {
        const codes = await detector.detect(video);
        return codes[0]?.rawValue ?? null;
      } catch (error) {
        if (choice === "native") {
          throw error;
        }
        // Auto mode: the native service failed (for example missing offline), switch for good.
        decoder.name = "jsQR";
        return fallback.decode(video);
      }
    },
  };
  return decoder;
}
