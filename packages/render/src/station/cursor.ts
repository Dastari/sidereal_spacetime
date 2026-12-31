/**
 * What the cursor points at on a station: the walls, doors and furniture that
 * stop a shot, as tall as they are drawn. The server ends a shot at the same
 * faces, so the laser, the shot and its mark meet under the cursor. Tested as
 * plain boxes, which costs far less than the triangles of the rooms in view.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  glassOfScreen,
  stationGlassLookup,
  type BreakableGlass,
} from "@sidereal/sim/breakable-glass";
import type { PageScreenPlace } from "@sidereal/sim/page-screens";
import {
  beamGlassGroupOf,
  castGlass,
  type BeamGlass,
  type BeamObject,
} from "@sidereal/sim/prefab-beam";
import {
  STATION_WALL_HALF_M,
  type CompiledStation,
  type StationPassages,
} from "@sidereal/sim/station-structure";
import { stationOpeningOpen } from "@sidereal/sim/station-walk";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { stationWallIsLow, type StationSide } from "./layout";
import { STATION_CUT_M, STATION_OPENING_HEIGHT_M } from "./pieces";

/** Station frame, metres: east, north and up from the floor of the deck. */
export type StationRayPoint = readonly [x: number, y: number, z: number];

/** Of a tree only its planter. Shots stop at the whole column, but around the
 * trunk the player sees through to what stands behind. */
const TREE_TOP_M = 0.6;

export interface CursorBody {
  /** Outward normal and offset of each side, flat: x, y, x * px + y * py. */
  sides: Float64Array;
  /** Middle and reach over the floor, to pass over what is far from the ray. */
  x: number;
  y: number;
  reach: number;
  from: number;
  to: number;
  /** A wall: it is cut while it stands between the player and the camera. */
  wall?: Pick<StationSide, "normal" | "at">;
  /** What is left of a wall that is cut. */
  cut: number;
}

function body(
  polygon: readonly StationPoint[],
  from: number,
  to: number,
): CursorBody {
  const area = polygon.reduce((sum, [x, y], i) => {
      const [u, v] = polygon[(i + 1) % polygon.length]!;
      return sum + x * v - u * y;
    }, 0),
    way = Math.sign(area),
    sides = new Float64Array(polygon.length * 3),
    x = polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length,
    y = polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length,
    reach = Math.max(...polygon.map((p) => Math.hypot(p[0] - x, p[1] - y)));
  polygon.forEach(([x, y], i) => {
    const [u, v] = polygon[(i + 1) % polygon.length]!,
      length = Math.hypot(u - x, v - y) || 1,
      nx = ((v - y) / length) * way,
      ny = ((x - u) / length) * way;
    sides.set([nx, ny, nx * x + ny * y], i * 3);
  });
  return { sides, x, y, reach, from, to, cut: to };
}
function wall(a: StationPoint, b: StationPoint, from: number, to: number) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
    normal: StationPoint = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length],
    at = ([x, y]: StationPoint, side: number): StationPoint => [
      x + normal[0] * STATION_WALL_HALF_M * side,
      y + normal[1] * STATION_WALL_HALF_M * side,
    ];
  return {
    ...body([at(a, 1), at(b, 1), at(b, -1), at(a, -1)], from, to),
    wall: { normal, at: a },
    cut: STATION_CUT_M,
  };
}

/** Everything in the rooms in view that can catch the cursor on a deck. */
export function stationCursorBodies(
  station: CompiledStation,
  deckNumber: number,
  passages: StationPassages,
  rooms: ReadonlySet<string>,
): CursorBody[] {
  const deck = station.decks.get(deckNumber);
  if (!deck) return [];
  const height = station.plan.clearHeightM,
    seen = (ids: readonly (string | undefined)[]) =>
      ids.some((id) => id && rooms.has(id));
  return [
    ...deck.walls
      .filter((w) => w.kind !== "rail" && seen(w.rooms))
      .map((w) => ({
        ...wall(w.a, w.b, 0, height),
        // A curtain is only light: nothing of it is left to point at.
        ...(w.kind === "curtain" && { cut: 0 }),
      })),
    ...deck.openings
      .filter((o) => seen(o.rooms))
      .map((o) =>
        wall(
          o.a,
          o.b,
          // The wall goes on above an open door.
          stationOpeningOpen(o, passages)
            ? STATION_OPENING_HEIGHT_M[o.kind]
            : 0,
          height,
        ),
      ),
    ...deck.blockers
      .filter((b) => b.heightM > 0 && rooms.has(b.room))
      .map((b) =>
        body(b.polygon, 0, b.kind === "tree" ? TREE_TOP_M : b.heightM),
      ),
  ];
}

/** Things that people set up, such as production lines. `floorM`: the floor in their heights. */
export const standingCursorBodies = (
  things: readonly BeamObject[] = [],
  floorM = 0,
): CursorBody[] =>
  things.map(({ polygon, z }) => body(polygon, z[0] - floorM, z[1] - floorM));

/** Way along the ray to where it enters a body, or Infinity. */
function entry(
  { sides, from }: CursorBody,
  to: number,
  [x, y, z]: StationRayPoint,
  [dx, dy, dz]: StationRayPoint,
) {
  let enter = 0,
    leave = Infinity;
  const plane = (off: number, rate: number) => {
    if (rate === 0) {
      if (off > 0) leave = -1;
    } else if (rate < 0) enter = Math.max(enter, -off / rate);
    else leave = Math.min(leave, -off / rate);
  };
  plane(z - to, dz);
  plane(from - z, -dz);
  for (let i = 0; i < sides.length && enter < leave; i += 3) {
    const nx = sides[i]!,
      ny = sides[i + 1]!;
    plane(nx * x + ny * y - sides[i + 2]!, nx * dx + ny * dy);
  }
  return enter > 0 && enter < leave ? enter : Infinity;
}

/** Way along the ray to the nearest thing in view, in lengths of `along`. */
export function castStationCursor(
  bodies: readonly CursorBody[],
  from: StationRayPoint,
  along: StationRayPoint,
  player: StationPoint,
  toCamera: StationPoint,
): number | undefined {
  const [x, y] = from,
    [dx, dy] = along,
    flat = Math.hypot(dx, dy);
  let best = Infinity;
  for (const item of bodies) {
    if (
      Math.abs((item.x - x) * dy - (item.y - y) * dx) >
      (item.reach + 1e-6) * flat
    )
      continue;
    let at = entry(item, item.to, from, along);
    if (at >= best) continue;
    if (item.wall && stationWallIsLow(item.wall, player, toCamera)) {
      if (item.cut <= item.from) continue;
      at = entry(item, Math.min(item.to, item.cut), from, along);
    }
    best = Math.min(best, at);
  }
  return best === Infinity ? undefined : best;
}

/** Glass that breaks and stands free on a deck (#3338). `solid` hides what is behind it, like a
 * screen on a desk or the front of a case. Through `clear` glass the player sees and aims at what
 * is behind it, and only means the glass itself where there is nothing but floor or a drop. */
export interface CursorGlass {
  solid: BeamGlass[];
  clear: BeamGlass[];
}
export function stationCursorGlass(
  station: CompiledStation,
  deckNumber: number,
  rooms: ReadonlySet<string>,
): CursorGlass {
  const { byDeck } = stationGlassLookup(station),
    glass: CursorGlass = { solid: [], clear: [] },
    add = (p: BreakableGlass, down = 0) =>
      (p.use === "screen" || p.use === "case" ? glass.solid : glass.clear).push(
        {
          ...p,
          low: p.low - down,
          high: p.high - down,
          oneSided: p.use === "screen",
        },
      );
  // Windows and doors are walls to the cursor already.
  for (const p of byDeck.get(deckNumber) ?? [])
    if (p.use !== "window" && p.use !== "door" && rooms.has(p.room)) add(p);
  // The sides of a stair that comes up here reach over this floor.
  for (const { upper, lower, rise, link } of stationWaysOf(
    station,
  ).stairs.values())
    if (upper === deckNumber && link.stops.some((s) => rooms.has(s.room)))
      for (const p of byDeck.get(lower) ?? [])
        if (p.use === "stair" && p.id.startsWith(`stair:${link.id}:`))
          add(p, rise);
  return glass;
}

/** The displays of the machines on the deck, in render-world. They are drawn up to so far inside of the looser box that
 * a beam meets, and whoever points at one means the display (#3345). */
const IN_ITS_BOX_M = 0.3;
export function createDisplayCursor(root: TransformNode) {
  let of: readonly PageScreenPlace[] | undefined,
    panes: readonly BeamGlass[] = [];
  const inverse = new Matrix(),
    from = Vector3.Zero(),
    along = Vector3.Zero();
  return (
    [origin, direction]: readonly [Vector3, Vector3],
    /** Way to whatever else is there. */
    first: number,
    floorM: number,
    screens?: readonly PageScreenPlace[],
    broken?: ReadonlySet<string>,
  ) => {
    if (screens !== of) {
      of = screens;
      panes =
        beamGlassGroupOf(
          (screens ?? []).map((s) => glassOfScreen(s)),
          true,
        )?.panes ?? [];
    }
    if (!panes.length) return first;
    root.computeWorldMatrix(true).invertToRef(inverse);
    Vector3.TransformCoordinatesToRef(origin, inverse, from);
    Vector3.TransformNormalToRef(direction, inverse, along);
    const display = castGlass(
      panes,
      [from.x, -from.z, from.y - floorM],
      [along.x, -along.z, along.y],
      broken,
    );
    return display !== undefined && display < first + IN_ITS_BOX_M
      ? display
      : first;
  };
}
