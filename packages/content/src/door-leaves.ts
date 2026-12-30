/**
 * The one leaf of an inner door one tile wide (#3142): where it goes when it opens.
 * It slides into the wall beside it where that is a whole wall long enough to hold it.
 * Between panes, windows, corners and other doors there is no such wall: there it lifts.
 */
import {
  SINGLE_DOOR_JAMB_M,
  type DerivedDoor,
  type DerivedInterior,
} from "./ship-prefab";

/** Into the wall behind end `a` (-1) or end `b` (1) of the door, or up (0). */
export type DoorSlide = -1 | 0 | 1;
type Point = readonly [number, number];

/** What an open leaf takes of the wall beside its door, metres. */
export const LEAF_POCKET_M = 1 - 3 * SINGLE_DOOR_JAMB_M;

const keyOf = ([x, y]: Point) => `${Math.round(x * 64)}:${Math.round(y * 64)}`,
  lengthOf = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Only these have one leaf. Every outer door is wider. */
export const hasOneLeaf = ({
  a,
  b,
  exterior,
}: Pick<DerivedDoor, "a" | "b" | "exterior">) =>
  !exterior && lengthOf(a, b) < 1 + 1e-6;

const solved = new WeakMap<object, ReadonlyMap<string, DoorSlide>>();
/** Every door with one leaf, by its id. */
export function singleLeaves(
  interior: Pick<DerivedInterior, "partitions" | "doors">,
): ReadonlyMap<string, DoorSlide> {
  let slides = solved.get(interior);
  if (!slides) solved.set(interior, (slides = solve(interior)));
  return slides;
}
function solve({
  partitions,
  doors,
}: Pick<DerivedInterior, "partitions" | "doors">) {
  const single = doors.filter(hasOneLeaf),
    slides = new Map<string, DoorSlide>();
  if (!single.length) return slides;
  const at = new Map<string, { to: Point; wall: boolean; door?: string }[]>(),
    join = (a: Point, b: Point, what: { wall: boolean; door?: string }) => {
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        const list = at.get(keyOf(from));
        if (list) list.push({ to, ...what });
        else at.set(keyOf(from), [{ to, ...what }]);
      }
    };
  for (const { a, b, type } of partitions)
    join(a, b, { wall: type === "wall.full" });
  for (const door of doors)
    join(door.a, door.b, {
      wall: false,
      ...(hasOneLeaf(door) && { door: door.id }),
    });
  /** The whole wall that goes on from this end, and the single door it ends at. */
  const beside = (from: Point, end: Point) => {
    const l = lengthOf(from, end),
      way = [(end[0] - from[0]) / l, (end[1] - from[1]) / l] as const;
    let long = 0,
      here = end;
    for (;;) {
      const next = at.get(keyOf(here))?.find(({ to }) => {
        const n = lengthOf(here, to),
          ahead = (to[0] - here[0]) * way[0] + (to[1] - here[1]) * way[1];
        return n > 1e-6 && ahead / n > 1 - 1e-6;
      });
      if (!next?.wall) return { long, door: next?.door };
      long += lengthOf(here, next.to);
      here = next.to;
    }
  };
  const open = single
    .map(({ id, a, b }) => ({
      id,
      ways: ([-1, 1] as const)
        .map((slide) => ({
          slide,
          ...(slide < 0 ? beside(b, a) : beside(a, b)),
        }))
        .filter(({ long }) => long >= LEAF_POCKET_M)
        // The longer wall, so that a leaf ends clear of whatever comes next.
        .sort((p, q) => q.long - p.long),
    }))
    .sort((p, q) => (p.id < q.id ? -1 : 1));
  // Two doors can look at the same short wall: it holds only one of their leaves.
  const alone = (way: { long: number; door?: string | undefined }) =>
    !way.door || way.long >= 2 * LEAF_POCKET_M;
  for (const { id, pocket } of single) if (pocket) slides.set(id, pocket);
  for (const { id, ways } of open) {
    if (slides.has(id)) continue;
    const way = ways.find(alone);
    if (way) slides.set(id, way.slide);
  }
  const taken = new Set<string>();
  for (const { id, ways } of open) {
    if (slides.has(id)) continue;
    const way = ways.find(({ door }) => !taken.has(`${door}>${id}`));
    slides.set(id, way?.slide ?? 0);
    if (way) taken.add(`${id}>${way.door}`);
  }
  return slides;
}
