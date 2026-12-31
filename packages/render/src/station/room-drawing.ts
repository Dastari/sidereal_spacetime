/**
 * A drawing of station pieces as a list of orders: which shape goes where, in
 * which paint. Writing it costs a few numbers for each piece. The points, their
 * light and their buffers are worked out later from it, by `drawOrders`, in a
 * worker or here. No Babylon.
 */
import type { StationFoot } from "./floor-feet";
import { stationFoot, stationLegs } from "./floor-feet";
import {
  createStationGeometryCore,
  placedGlow,
  placedLamp,
  STATION_SLOTS,
  stationBlockRow,
  type Point3,
  type StationGeometryCore,
  type StationGeometryOptions,
  type StationGlow,
  type StationLamp,
  type StationPlace,
  type StationSink,
  type StationSlot,
} from "./geometry-core";

type MeshPart = Parameters<StationSink["mesh"]>[0];
/** Ready-made triangles in their own metres. */
export interface StationShape extends Pick<
  MeshPart,
  "positions" | "normals" | "shades" | "tints" | "indices"
> {
  /** The same arrays have the same number, in every drawing. */
  readonly id: number;
}
/** Kit pieces hand out the same arrays each time. */
const allShapes = new WeakMap<ArrayLike<number>, StationShape[]>();
const MOST_ALIKE = 32;
let shapeCount = 0;
function shapeOf(part: MeshPart) {
  const { positions, normals, shades, tints, indices } = part;
  let alike = allShapes.get(positions);
  if (!alike) allShapes.set(positions, (alike = []));
  let shape = alike.find(
    (other) =>
      other.indices === indices &&
      other.shades === shades &&
      other.normals === normals &&
      other.tints === tints,
  );
  if (!shape) {
    shape = {
      id: ++shapeCount,
      ...{ positions, normals, shades, tints, indices },
    };
    // Those of arrays that nobody hands out any more.
    if (alike.length === MOST_ALIKE) alike.shift();
    alike.push(shape);
  }
  return shape;
}
/** What a drawing says, and all that a worker needs of it. */
export interface StationOrders {
  palette: number;
  options: StationGeometryOptions;
  orders: Float64Array;
}
export interface StationDrawing extends StationSink {
  readonly shapes: readonly StationShape[];
  readonly lamps: readonly StationLamp[];
  readonly glows: readonly StationGlow[];
  readonly empty: boolean;
  /** All since the last call stands on the floor, turned like this. `legs`: it
   * is a deck on legs, high enough to walk below it. */
  stands(turn: number, legs?: boolean): void;
  /** Once all is drawn. */
  said(): StationOrders;
}

const MESH = 0,
  BOX = 1,
  PLATE = 2,
  DRUM = 3,
  FOOT = 4,
  LEGS = 5;
const SIDES = "udfblr";
const SLOT_AT = new Map(STATION_SLOTS.map((slot, i) => [slot, i]));
/** The paint of the drawing itself. */
const OWN_ROW = -1;

/** `palette` is the row of the paint table, as for `createStationGeometry`. */
export function createStationDrawing(
  palette: number,
  options: StationGeometryOptions = {},
): StationDrawing {
  const inBlock = stationBlockRow(palette),
    orders: number[] = [],
    shapes: StationShape[] = [],
    places = new Map<ArrayLike<number>, number[]>(),
    lamps: StationLamp[] = [],
    glows: StationGlow[] = [];
  let said: StationOrders | undefined,
    stood = 0;
  const placeOf = (part: MeshPart) => {
    let same = places.get(part.positions);
    if (!same) places.set(part.positions, (same = []));
    for (const at of same) {
      const shape = shapes[at]!;
      if (
        shape.indices === part.indices &&
        shape.shades === part.shades &&
        shape.normals === part.normals &&
        shape.tints === part.tints
      )
        return at;
    }
    same.push(shapes.length);
    return shapes.push(shapeOf(part)) - 1;
  };
  function sink(ox: number, oy: number, oz: number, turn: number): StationSink {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      place: StationPlace = { x: ox, y: oy, z: oz, cos: c, sin: s };
    const order = (kind: number, slot: StationSlot, ...rest: number[]) =>
      orders.push(kind, SLOT_AT.get(slot)!, ox, oy, oz, turn, ...rest);
    return {
      box(slot, from, to, { shade = 1, skip = "" } = {}) {
        let left = 0;
        for (const side of skip) left |= 1 << SIDES.indexOf(side);
        order(BOX, slot, ...from, ...to, shade, left);
      },
      plate(slot, points, z, shade = 1) {
        order(PLATE, slot, z, shade, points.length, ...points.flat());
      },
      drum(slot, center, radius, height, options = {}) {
        const { sides = 12, shade = 1, topRadius = radius } = options;
        order(DRUM, slot, ...center, radius, height, sides, shade, topRadius);
      },
      mesh(part) {
        order(MESH, part.slot, placeOf(part), part.palette ?? OWN_ROW);
      },
      lamp(at, watts, slot, row = palette) {
        lamps.push(placedLamp(place, at, watts, slot, inBlock(row)));
      },
      glow(surface, row = palette) {
        glows.push(placedGlow(place, surface, inBlock(row)));
      },
      at: (x, y, z = 0, by = 0) =>
        sink(ox + x * c - y * s, oy + x * s + y * c, oz + z, turn + by),
    };
  }
  return {
    ...sink(0, 0, 0, 0),
    shapes,
    lamps,
    glows,
    get empty() {
      return !orders.length;
    },
    stands(turn, legs = false) {
      if (orders.length === stood) return;
      stood = orders.push(legs ? LEGS : FOOT, turn);
    },
    said: () =>
      (said ??= { palette, options, orders: Float64Array.from(orders) }),
  };
}

/** Points that one step lays out, about. */
const STEP_POINTS = 1_500;
/** The points of a drawing, not yet lit, and where things stand on the floor. */
export function* drawOrders(
  { palette, options, orders }: StationOrders,
  shapes: readonly StationShape[],
): Generator<void, { geometry: StationGeometryCore; feet: StationFoot[] }> {
  const geometry = createStationGeometryCore(palette, options),
    feet: StationFoot[] = [];
  let at = 0,
    laid = 0,
    corners: readonly number[] | undefined,
    first = 0;
  const point = (): Point3 => [orders[at++]!, orders[at++]!, orders[at++]!];
  while (at < orders.length) {
    const kind = orders[at++]!;
    if (kind === FOOT || kind === LEGS) {
      const turn = orders[at++]!;
      corners ??= geometry.raw().positions;
      if (kind === LEGS) feet.push(...stationLegs(corners, first, turn));
      else {
        const foot = stationFoot(corners, first, turn);
        if (foot) feet.push(foot);
      }
      first = corners.length;
      continue;
    }
    const slot = STATION_SLOTS[orders[at++]!]!,
      [x, y, z] = point(),
      to = geometry.at(x, y, z, orders[at++]!);
    if (kind === MESH) {
      const shape = shapes[orders[at++]!]!,
        row = orders[at++]!;
      to.mesh({ ...shape, slot, palette: row === OWN_ROW ? undefined : row });
      laid += shape.positions.length / 3;
    } else if (kind === BOX) {
      const [a, b] = [point(), point()],
        shade = orders[at++]!,
        left = orders[at++]!;
      let skip = "";
      for (let i = 0; i < SIDES.length; i++)
        if (left & (1 << i)) skip += SIDES[i];
      to.box(slot, a, b, { shade, skip });
      laid += 24;
    } else if (kind === PLATE) {
      const up = orders[at++]!,
        shade = orders[at++]!,
        count = orders[at++]!,
        points: [number, number][] = [];
      for (let i = 0; i < count; i++)
        points.push([orders[at++]!, orders[at++]!]);
      to.plate(slot, points, up, shade);
      laid += count;
    } else {
      const center = point(),
        radius = orders[at++]!,
        height = orders[at++]!,
        sides = orders[at++]!,
        shade = orders[at++]!;
      to.drum(slot, center, radius, height, {
        sides,
        shade,
        topRadius: orders[at++]!,
      });
      laid += sides * 5;
    }
    if (laid < STEP_POINTS) continue;
    laid = 0;
    yield;
  }
  return { geometry, feet };
}
