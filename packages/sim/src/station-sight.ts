import {
  segmentBlockedByOccluders,
  type VisibilitySegment,
} from "./interior-visibility";

type Line = Pick<VisibilitySegment, "a" | "b">;
export type WallTest = (
  ax: number,
  ay: number,
  bx: number,
  by: number,
) => boolean;

/** Group fixed station walls once per deck. Skip a group only when both
 * ends of the sight line are outside the same side of its padded box.
 * Dynamic doors still get tested separately, in their original order. */
export function stationWallTest(walls: readonly Line[]): WallTest {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (const { a, b } of walls) {
    // The exact test accepts 1e-4 of a wall beyond either end. Include
    // its near-collinear tolerance too, even on the shortest sight line.
    const pad =
      0.002 + 1e-4 * Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    left = Math.min(left, a[0] - pad, b[0] - pad);
    right = Math.max(right, a[0] + pad, b[0] + pad);
    top = Math.min(top, a[1] - pad, b[1] - pad);
    bottom = Math.max(bottom, a[1] + pad, b[1] + pad);
  }
  let test: WallTest;
  if (walls.length <= 8) {
    test = (ax, ay, bx, by) => segmentBlockedByOccluders(ax, ay, bx, by, walls);
  } else {
    const axis = right - left >= bottom - top ? 0 : 1;
    const centre = ({ a, b }: Line) => a[axis] + b[axis];
    const sorted = [...walls].sort((a, b) => centre(a) - centre(b));
    const middle = Math.floor(sorted.length / 2);
    const first = stationWallTest(sorted.slice(0, middle));
    const second = stationWallTest(sorted.slice(middle));
    test = (ax, ay, bx, by) => first(ax, ay, bx, by) || second(ax, ay, bx, by);
  }
  return (ax, ay, bx, by) => {
    if (
      (ax < left && bx < left) ||
      (ax > right && bx > right) ||
      (ay < top && by < top) ||
      (ay > bottom && by > bottom)
    )
      return false;
    return test(ax, ay, bx, by);
  };
}
