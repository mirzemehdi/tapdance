import type { RgbaImage } from "./image.js";

/**
 * One picture made of others, placed in rows: each row's pictures side by side from the left, the
 * rows under each other, `gap` pixels of `background` around and between them. A column is as wide as
 * its widest picture and a row as high as its highest; a picture sits at the top left of its place. A
 * missing picture leaves its place empty; a column no row fills takes no room.
 */
export function rowsSheet(rows: ReadonlyArray<ReadonlyArray<RgbaImage | undefined>>, o: { gap: number; background: readonly [number, number, number] }): RgbaImage {
  const columns = Math.max(0, ...rows.map((r) => r.length));
  const widths = Array.from({ length: columns }, (_, c) => Math.max(0, ...rows.map((r) => r[c]?.width ?? 0)));
  const heights = rows.map((r) => Math.max(0, ...r.map((p) => p?.height ?? 0)));
  const starts = (sizes: number[]) => {
    let at = o.gap;
    const list = sizes.map((size) => {
      const start = at;
      if (size) at += size + o.gap;
      return start;
    });
    return { list, end: at };
  };
  const xs = starts(widths);
  const ys = starts(heights);
  const width = xs.end;
  const height = ys.end;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([o.background[0], o.background[1], o.background[2], 255], i);
  rows.forEach((row, r) =>
    row.forEach((picture, c) => {
      if (!picture) return;
      for (let y = 0; y < picture.height; y += 1) {
        const from = y * picture.width * 4;
        data.set(picture.data.subarray(from, from + picture.width * 4), ((ys.list[r]! + y) * width + xs.list[c]!) * 4);
      }
    }),
  );
  return { width, height, data };
}
