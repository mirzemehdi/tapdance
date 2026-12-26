// Pure functions on bytes: no device, no provider. The fixtures are built here with zlib, not with the code under test.
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { TapdanceError } from "@tapdance/core";
import { decodePng, diffPixels, downscalePng, encodePng, pngSize, type RgbaImage } from "./image.js";

type Pixel = [number, number, number, number];

/** A PNG written the plain way: every row with one filter type (0 none, 1 sub, 2 up). */
function fixturePng(width: number, height: number, pixel: (x: number, y: number) => Pixel, o: { alpha?: boolean; filter?: 0 | 1 | 2; depth?: number; colorType?: number; interlace?: number } = {}): Buffer {
  const bpp = o.alpha ? 4 : 3;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  let prior = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const line = new Uint8Array(stride);
    for (let x = 0; x < width; x += 1) line.set(pixel(x, y).slice(0, bpp), x * bpp);
    const at = y * (stride + 1);
    raw[at] = o.filter ?? 0;
    for (let i = 0; i < stride; i += 1) {
      const left = i >= bpp ? line[i - bpp]! : 0;
      raw[at + 1 + i] = (line[i]! - (o.filter === 1 ? left : o.filter === 2 ? prior[i]! : 0)) & 0xff;
    }
    prior = line;
  }
  const chunk = (type: string, body: Buffer) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, "latin1");
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([o.depth ?? 8, o.colorType ?? (o.alpha ? 6 : 2), 0, 0, o.interlace ?? 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const at = (image: RgbaImage, x: number, y: number) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
const noisy = (x: number, y: number): Pixel => [(x * 37 + y * 11) & 0xff, (x * x + y) & 0xff, (x ^ (y * 5)) & 0xff, (255 - x * 3 - y) & 0xff];

describe("PNG read, write and downscale", () => {
  it("reads 8-bit RGB and RGBA files, with rows filtered none, sub and up", () => {
    for (const filter of [0, 1, 2] as const) {
      const rgba = decodePng(fixturePng(7, 5, noisy, { alpha: true, filter }));
      expect([rgba.width, rgba.height]).toEqual([7, 5]);
      expect(at(rgba, 6, 4)).toEqual(noisy(6, 4));
      expect(at(rgba, 0, 0)).toEqual(noisy(0, 0));
      const rgb = decodePng(fixturePng(7, 5, noisy, { filter }));
      expect(at(rgb, 3, 2)).toEqual([...noisy(3, 2).slice(0, 3), 255]);
    }
    // A file from another encoder: the 1×1 PNG the fake provider writes.
    const other = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    expect(pngSize(other)).toEqual({ width: 1, height: 1 });
    expect(decodePng(other).data).toHaveLength(4);
  });

  it("writes a file that reads back to the same pixels; an image without transparency is written as RGB", () => {
    const source = decodePng(fixturePng(37, 23, noisy, { alpha: true }));
    const written = encodePng(source);
    expect(written[25]).toBe(6);
    expect(decodePng(written)).toEqual(source);
    const opaque = decodePng(fixturePng(37, 23, noisy));
    const rgb = encodePng(opaque);
    expect(rgb[25]).toBe(2);
    expect(decodePng(rgb)).toEqual(opaque);
  });

  it("scales a 1080 × 2400 screenshot to 450 × 1000, smaller in bytes, with the colours where they were", () => {
    // Red above the middle, blue below, and a fine pattern so the file does not shrink to nothing.
    const full = fixturePng(1080, 2400, (x, y) => (y < 1200 ? [200 + ((x * y) % 50), 0, 0, 255] : [0, 0, 200 + ((x + y) % 50), 255]));
    const small = downscalePng(full, 1000);
    expect(small).toMatchObject({ width: 450, height: 1000, fullWidth: 1080, fullHeight: 2400, scaled: true });
    expect(pngSize(small.png)).toEqual({ width: 450, height: 1000 });
    expect(small.png.length).toBeLessThan(full.length);
    const image = decodePng(small.png);
    const [r, g, b, a] = at(image, 225, 100);
    expect([r! >= 200, g, b, a]).toEqual([true, 0, 0, 255]);
    const [r2, g2, b2] = at(image, 225, 900);
    expect([r2, g2, b2! >= 200]).toEqual([0, 0, true]);
    // A landscape image: the long side is the width.
    expect(downscalePng(fixturePng(2400, 1080, () => [9, 9, 9, 255]), 1000)).toMatchObject({ width: 1000, height: 450 });
  });

  it("leaves an image that already fits untouched, whatever kind of PNG it is", () => {
    const fits = fixturePng(1000, 400, noisy);
    const same = downscalePng(fits, 1000);
    expect(same.png).toBe(fits);
    expect(same).toMatchObject({ width: 1000, height: 400, scaled: false });
    const deep = fixturePng(4, 4, noisy, { depth: 16 });
    expect(downscalePng(deep, 1000).png).toBe(deep);
  });

  it("refuses what it cannot read with a clear error", () => {
    const refused = (bytes: Buffer) => {
      try {
        downscalePng(bytes, 1000);
      } catch (error) {
        expect(error).toBeInstanceOf(TapdanceError);
        expect((error as TapdanceError).code).toBe("NOT_SUPPORTED");
        return (error as TapdanceError).message;
      }
      throw new Error("expected a refusal");
    };
    expect(refused(Buffer.from("not a png at all, just some text that is long enough"))).toMatch(/not a PNG/);
    expect(refused(fixturePng(2000, 10, noisy, { depth: 16 }))).toMatch(/16-bit/);
    expect(refused(fixturePng(2000, 10, noisy, { colorType: 3 }))).toMatch(/colour type 3/);
    expect(refused(fixturePng(2000, 10, noisy, { interlace: 1 }))).toMatch(/interlaced/);
    expect(refused(fixturePng(2000, 10, noisy).subarray(0, 60))).toMatch(/cut short|damaged/);
  });

  it("counts the pixels that differ by more than the tolerance, below the rows left out, and paints them red", () => {
    const flat = (width: number, height: number, value: number): RgbaImage => ({ width, height, data: new Uint8Array(width * height * 4).fill(value) });
    const before = flat(4, 4, 200);
    const now = flat(4, 4, 200);
    const set = (x: number, y: number, red: number) => (now.data[(y * 4 + x) * 4] = red);
    set(0, 0, 0); // in the row left out
    set(1, 2, 190); // within the tolerance
    set(2, 3, 100); // changed
    const diff = diffPixels(before, now, { skipTop: 1, tolerance: 32 });
    expect(diff).toMatchObject({ compared: 12, changed: 1 });
    expect([...diff.picture.data.subarray((3 * 4 + 2) * 4, (3 * 4 + 2) * 4 + 4)]).toEqual([255, 0, 64, 255]);
    expect([...diff.picture.data.subarray(0, 4)]).not.toEqual([255, 0, 64, 255]);
    // Rows can be left out at the bottom too: the changed pixel is in the last row.
    expect(diffPixels(before, now, { skipTop: 1, skipBottom: 1, tolerance: 32 })).toMatchObject({ compared: 8, changed: 0 });
  });
});
