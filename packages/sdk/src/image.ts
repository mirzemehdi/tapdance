import { crc32, deflateSync, inflateSync } from "node:zlib";
import { TapdanceError } from "@tapdance/core";

/**
 * Reading, writing and scaling down PNG files, with Node's zlib and nothing else. It reads what a
 * device screenshot is: 8 bits per channel, RGB or RGBA, not interlaced. Any other PNG is refused
 * with NOT_SUPPORTED, so a caller can fall back to the file as it is.
 */

/** Pixels as RGBA bytes, row by row from the top left. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function unsupported(what: string): TapdanceError {
  return new TapdanceError("NOT_SUPPORTED", `This PNG cannot be read here: ${what}`, {
    hint: "Tapdance reads PNG files with 8 bits per channel, RGB or RGBA, not interlaced: what a device screenshot is.",
  });
}

function bufferOf(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** The size in the file's header; nothing else is read. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const png = bufferOf(bytes);
  if (png.length < 33 || !png.subarray(0, 8).equals(SIGNATURE) || png.toString("latin1", 12, 16) !== "IHDR") throw unsupported("it is not a PNG file");
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodePng(bytes: Uint8Array): RgbaImage {
  const png = bufferOf(bytes);
  const { width, height } = pngSize(png);
  const depth = png[24]!;
  const colorType = png[25]!;
  if (depth !== 8 || (colorType !== 2 && colorType !== 6)) throw unsupported(`it is ${depth}-bit with colour type ${colorType}`);
  if (png[28] !== 0) throw unsupported("it is interlaced");
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    if (type === "IEND") break;
    if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    throw unsupported("its image data is damaged or cut short");
  }
  if (raw.length < (stride + 1) * height) throw unsupported("its image data is cut short");
  const data = new Uint8Array(width * height * 4);
  let prior: Uint8Array = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    if (filter > 4) throw unsupported(`row ${y} has the unknown filter type ${filter}`);
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i += 1) {
      const a = i >= bpp ? line[i - bpp]! : 0;
      const b = prior[i]!;
      const predicted = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, i >= bpp ? prior[i - bpp]! : 0);
      line[i] = (line[i]! + predicted) & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      const to = (y * width + x) * 4;
      data[to] = line[x * bpp]!;
      data[to + 1] = line[x * bpp + 1]!;
      data[to + 2] = line[x * bpp + 2]!;
      data[to + 3] = bpp === 4 ? line[x * bpp + 3]! : 255;
    }
    prior = line;
  }
  return { width, height, data };
}

function chunk(type: string, body: Buffer): Buffer {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Writes RGB when no pixel is transparent, RGBA otherwise. Each row gets the filter that leaves the smallest values, as PNG encoders do. */
export function encodePng(image: RgbaImage): Buffer {
  const { width, height, data } = image;
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      opaque = false;
      break;
    }
  }
  const bpp = opaque ? 3 : 4;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  let line = new Uint8Array(stride);
  let prior = new Uint8Array(stride);
  const tries = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      line[x * bpp] = data[from]!;
      line[x * bpp + 1] = data[from + 1]!;
      line[x * bpp + 2] = data[from + 2]!;
      if (bpp === 4) line[x * bpp + 3] = data[from + 3]!;
    }
    let best = 0;
    let bestSum = Infinity;
    for (let filter = 0; filter < 5; filter += 1) {
      const out = tries[filter]!;
      let sum = 0;
      for (let i = 0; i < stride; i += 1) {
        const a = i >= bpp ? line[i - bpp]! : 0;
        const b = prior[i]!;
        const predicted = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, i >= bpp ? prior[i - bpp]! : 0);
        const v = (line[i]! - predicted) & 0xff;
        out[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = filter;
      }
    }
    raw[y * (stride + 1)] = best;
    raw.set(tries[best]!, y * (stride + 1) + 1);
    [line, prior] = [prior, line];
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, opaque ? 2 : 6, 0, 0, 0], 8);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Scales down so the longer side is `longSide` pixels: each new pixel is the average of the block of pixels it covers. An image that already fits comes back as it is. */
export function downscale(image: RgbaImage, longSide: number): RgbaImage {
  const scale = longSide / Math.max(image.width, image.height);
  if (scale >= 1) return image;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const data = new Uint8Array(width * height * 4);
  const edges = (count: number, full: number) =>
    Array.from({ length: count }, (_, i) => {
      const from = Math.floor((i * full) / count);
      return [from, Math.min(full, Math.max(from + 1, Math.ceil(((i + 1) * full) / count)))] as const;
    });
  const columns = edges(width, image.width);
  const rows = edges(height, image.height);
  for (let y = 0; y < height; y += 1) {
    const [y0, y1] = rows[y]!;
    for (let x = 0; x < width; x += 1) {
      const [x0, x1] = columns[x]!;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let at = (sy * image.width + x0) * 4, end = (sy * image.width + x1) * 4; at < end; at += 4) {
          r += image.data[at]!;
          g += image.data[at + 1]!;
          b += image.data[at + 2]!;
          a += image.data[at + 3]!;
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const to = (y * width + x) * 4;
      data[to] = Math.round(r / n);
      data[to + 1] = Math.round(g / n);
      data[to + 2] = Math.round(b / n);
      data[to + 3] = Math.round(a / n);
    }
  }
  return { width, height, data };
}

/**
 * Two images of the same size, pixel by pixel. A pixel has changed when one of its channels differs
 * by more than `tolerance` (of 255). The rows above `skipTop` and the last `skipBottom` rows are not
 * compared. The picture is the current image dimmed to grey, with the changed pixels in red.
 */
export function diffPixels(baseline: RgbaImage, current: RgbaImage, o: { skipTop: number; skipBottom?: number; tolerance: number }): { compared: number; changed: number; picture: RgbaImage } {
  const { width, height } = current;
  const end = height - (o.skipBottom ?? 0);
  const data = new Uint8Array(width * height * 4);
  let changed = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = current.data[i]!;
      const g = current.data[i + 1]!;
      const b = current.data[i + 2]!;
      const differs =
        y >= o.skipTop &&
        y < end &&
        (Math.abs(r - baseline.data[i]!) > o.tolerance ||
          Math.abs(g - baseline.data[i + 1]!) > o.tolerance ||
          Math.abs(b - baseline.data[i + 2]!) > o.tolerance ||
          Math.abs(current.data[i + 3]! - baseline.data[i + 3]!) > o.tolerance);
      if (differs) {
        changed += 1;
        data[i] = 255;
        data[i + 1] = 0;
        data[i + 2] = 64;
      } else {
        const grey = (r * 77 + g * 150 + b * 29) >> 8;
        const dim = 255 - Math.round((255 - grey) * 0.3);
        data[i] = dim;
        data[i + 1] = dim;
        data[i + 2] = dim;
      }
      data[i + 3] = 255;
    }
  }
  return { compared: width * Math.max(0, end - o.skipTop), changed, picture: { width, height, data } };
}

/**
 * A PNG file scaled down so its longer side is at most `longSide` pixels. A file that already fits
 * is returned as it is, unread. A file that does not fit and cannot be read fails with NOT_SUPPORTED.
 */
export function downscalePng(bytes: Buffer, longSide: number): { png: Buffer; width: number; height: number; fullWidth: number; fullHeight: number; scaled: boolean } {
  const full = pngSize(bytes);
  if (Math.max(full.width, full.height) <= longSide) return { png: bytes, ...full, fullWidth: full.width, fullHeight: full.height, scaled: false };
  const small = downscale(decodePng(bytes), longSide);
  return { png: encodePng(small), width: small.width, height: small.height, fullWidth: full.width, fullHeight: full.height, scaled: true };
}
