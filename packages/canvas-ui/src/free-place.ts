import type { Rect } from "./layout";

const GAP = 8;
const share = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w + GAP) - Math.max(a.x, b.x - GAP)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h + GAP) - Math.max(a.y, b.y - GAP));
/** A place for something that comes unasked, clear of what is on the screen: the highest free one,
 * and of those the first column. With no free place, the one that covers least. */
export function freePlace(
  { w, h }: Pick<Rect, "w" | "h">,
  columns: readonly number[],
  [top, bottom]: readonly [number, number],
  taken: readonly (Rect | undefined)[],
): Rect {
  let best: Rect | undefined,
    least = Infinity;
  for (let y = top; !best || y + h <= bottom; y += GAP)
    for (const x of columns) {
      const at = { x, y, w, h },
        covers = taken.reduce(
          (sum, r) => sum + (r && r.w > 0 && r.h > 0 ? share(at, r) : 0),
          0,
        );
      if (covers < least) [best, least] = [at, covers];
      if (!covers) return at;
    }
  return best!;
}

/** A performance tip can wait when the upper part of the display is busy. */
export function hintPlace(
  width: number,
  height: number,
  w: number,
  top: number,
  taken: readonly (Rect | undefined)[],
) {
  if (w > width - 32) return;
  const bottom = height * 0.55;
  const box = freePlace(
    { w, h: 18 },
    [16, (width - w) / 2, width - w - 16],
    [top, bottom],
    taken,
  );
  if (box.y + box.h <= bottom && !taken.some((r) => r && share(box, r) > 0))
    return box;
}
