// Pure functions on pixels: no device, no provider, no file.
import { describe, expect, it } from "vitest";
import type { RgbaImage } from "./image.js";
import { rowsSheet } from "./image-sheet.js";

type Rgb = [number, number, number];
const RED: Rgb = [200, 0, 0];
const GREEN: Rgb = [0, 200, 0];
const BLUE: Rgb = [0, 0, 200];
const BACK: Rgb = [240, 240, 240];

function solid(width: number, height: number, [r, g, b]: Rgb): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
  return { width, height, data };
}

const at = (image: RgbaImage, x: number, y: number) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
/** The four corner pixels of a picture placed at x, y have its colour, and the pixels just outside them the background's. */
function expectPlaced(sheet: RgbaImage, x: number, y: number, width: number, height: number, colour: Rgb): void {
  for (const [cx, cy] of [[x, y], [x + width - 1, y], [x, y + height - 1], [x + width - 1, y + height - 1]] as const) expect(at(sheet, cx, cy), `${cx},${cy}`).toEqual([...colour, 255]);
  for (const [ox, oy] of [[x - 1, y], [x, y - 1], [x + width, y + height - 1], [x + width - 1, y + height]] as const) expect(at(sheet, ox, oy), `outside ${ox},${oy}`).toEqual([...BACK, 255]);
}

describe("rowsSheet", () => {
  const o = { gap: 4, background: BACK };

  it("one row: the pictures side by side, the gap around and between them", () => {
    const sheet = rowsSheet([[solid(10, 20, RED), solid(10, 20, GREEN), solid(10, 20, BLUE)]], o);
    expect([sheet.width, sheet.height]).toEqual([4 + 14 * 3, 4 + 20 + 4]);
    expectPlaced(sheet, 4, 4, 10, 20, RED);
    expectPlaced(sheet, 18, 4, 10, 20, GREEN);
    expectPlaced(sheet, 32, 4, 10, 20, BLUE);
  });

  it("two rows: a column is as wide as its widest picture, a row as high as its highest, and a missing picture leaves its place empty", () => {
    const sheet = rowsSheet(
      [
        [solid(10, 20, RED), solid(16, 8, GREEN), solid(6, 6, BLUE)],
        [solid(12, 30, BLUE), undefined, solid(6, 10, RED)],
      ],
      o,
    );
    // Columns 12, 16 and 6 wide; rows 20 and 30 high.
    expect([sheet.width, sheet.height]).toEqual([4 + 16 + 20 + 10, 4 + 24 + 34]);
    expectPlaced(sheet, 4, 4, 10, 20, RED);
    expectPlaced(sheet, 20, 4, 16, 8, GREEN);
    expectPlaced(sheet, 40, 4, 6, 6, BLUE);
    expectPlaced(sheet, 4, 28, 12, 30, BLUE);
    expectPlaced(sheet, 40, 28, 6, 10, RED);
    expect(at(sheet, 20, 28)).toEqual([...BACK, 255]);
  });

  it("five rows: each under the one before; a column no row fills takes no room", () => {
    const colours = [RED, GREEN, BLUE, RED, GREEN];
    const sheet = rowsSheet(colours.map((c, i) => [solid(8, 5 + i, c), undefined, solid(3, 2, c)]), o);
    // Heights 5, 6, 7, 8, 9; columns 8 and 3 wide, the middle one gone.
    expect([sheet.width, sheet.height]).toEqual([4 + 12 + 7, 4 + 9 + 10 + 11 + 12 + 13]);
    let y = 4;
    colours.forEach((c, i) => {
      expectPlaced(sheet, 4, y, 8, 5 + i, c);
      expectPlaced(sheet, 16, y, 3, 2, c);
      y += 5 + i + 4;
    });
  });

  it("nothing to show is a sheet of the gap alone", () => {
    const sheet = rowsSheet([], o);
    expect([sheet.width, sheet.height]).toEqual([4, 4]);
  });
});
