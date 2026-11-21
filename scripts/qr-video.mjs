// QR → Y4M fake-camera video (3.3 Part 3; written for the hand test, kept for 3.7's Playwright
// offline tests). Chromium's `--use-file-for-fake-video-capture=<file>` plays a Y4M file as the
// device camera, so a scripted browser can "show" a real ticket QR to the scanner's decode loop
// with no hardware: jsqr reads the frame's luminance, and a clean synthetic QR is the easiest
// frame it will ever decode.
//
//   node scripts/qr-video.mjs <text> <out.y4m> [--size=1280x720] [--frames=300] [--fps=30]
//
// The image is pure grayscale (Y plane only; U/V neutral 128), QR error correction M, a quiet
// zone of at least four modules, and the module scale is the largest that fits — the token
// never chooses its own size. C420 planar, one FRAME header per frame, no colorspace surprises.

import { writeFileSync } from "node:fs";
import QRCode from "qrcode";

function argValue(name, fallback) {
  const match = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  if (match === undefined) return fallback;
  const value = match.split("=", 2)[1];
  return value === undefined ? fallback : value;
}

const text = process.argv[2];
const outPath = process.argv[3];
if (text === undefined || outPath === undefined) {
  console.error("usage: node scripts/qr-video.mjs <text> <out.y4m> [--size=WxH] [--frames=N] [--fps=N]");
  process.exit(1);
}

const [width, height] = argValue("size", "1280x720")
  .split("x")
  .map((part) => Number.parseInt(part, 10));
const frames = Number.parseInt(argValue("frames", "300"), 10);
const fps = Number.parseInt(argValue("fps", "30"), 10);
if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
  console.error("bad --size; expected WxH");
  process.exit(1);
}

const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
const modules = qr.modules.size;
const qrData = qr.modules.data;

// Quiet zone ≥ 4 modules, the largest module scale that fits both planes.
const scale = Math.floor(Math.min(width, height) / (modules + 8));
if (scale < 1) {
  console.error(`QR of ${modules} modules does not fit ${width}x${height}`);
  process.exit(1);
}
const qrPixels = modules * scale;
const originX = Math.floor((width - qrPixels) / 2);
const originY = Math.floor((height - qrPixels) / 2);

// Luma: white 235, black 16 — the Rec.709 studio swing, what a camera would deliver.
const WHITE = 235;
const BLACK = 16;
const yPlane = new Uint8Array(width * height).fill(WHITE);
for (let row = 0; row < modules; row++) {
  for (let column = 0; column < modules; column++) {
    if (qrData[row * modules + column] !== 1) continue;
    const startY = originY + row * scale;
    const startX = originX + column * scale;
    for (let dy = 0; dy < scale; dy++) {
      const line = (startY + dy) * width;
      for (let dx = 0; dx < scale; dx++) {
        yPlane[line + startX + dx] = BLACK;
      }
    }
  }
}

const chromaWidth = width >> 1;
const chromaHeight = height >> 1;
const neutralChroma = new Uint8Array(chromaWidth * chromaHeight).fill(128);
const frameBytes = yPlane.length + neutralChroma.length * 2;

const header = `YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420\n`;
const video = Buffer.alloc(Buffer.byteLength(header) + frames * (Buffer.byteLength("FRAME\n") + frameBytes));
let offset = video.write(header, 0, "ascii");
for (let index = 0; index < frames; index++) {
  offset += video.write("FRAME\n", offset, "ascii");
  offset += Buffer.from(yPlane.buffer, yPlane.byteOffset, yPlane.length).copy(video, offset);
  offset += Buffer.from(neutralChroma.buffer, neutralChroma.byteOffset, neutralChroma.length).copy(video, offset);
  offset += Buffer.from(neutralChroma.buffer, neutralChroma.byteOffset, neutralChroma.length).copy(video, offset);
}
writeFileSync(outPath, video);

console.log(`${outPath}: QR version ${qr.version} (${modules} modules, scale ${scale}), ${width}x${height}, ${frames} frames at ${fps} fps`);
