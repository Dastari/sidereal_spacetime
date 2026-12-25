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
/** Under every message at the top that `at` would cover; it goes back up when they are gone. */
export const below = (at: Rect, messages: readonly (Rect | undefined)[]) => {
  let y = at.y;
  for (const r of messages)
    if (r && r.x < at.x + at.w + GAP && r.x + r.w + GAP > at.x)
      y = Math.max(y, r.y + r.h + GAP);
  return { ...at, y };
};
