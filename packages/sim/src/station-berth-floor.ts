/**
 * Walking between a station and a ship at one of its berths (issue #490): the way through a collar,
 * and the hull of a ship that stands in a bay. It is one more part of `StationPassages`, so there is one walker for ships, stations and the way between them.
 */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import type { DeckColliderSegment } from "./construction-collision";
import {
  EVA,
  evaEntryThrough,
  rotate,
  worldToShip,
  type EvaShipModel,
} from "./eva";
import {
  STATION_DOCKING,
  berthFrame,
  type BerthFrame,
  type DockKind,
  type StationPose,
} from "./station-docking";
import {
  STATION_WALL_HALF_M,
  stationDockDeck,
  type StationPassages,
} from "./station-structure";

/** A held ship as far as walkers are concerned. */
export interface BerthedShip {
  shipId: string;
  berthId: string;
  kind: DockKind;
  collarM: number;
  shiftM: number;
  /** Where the ship stands, in the station frame. */
  pose: StationPose;
  model: Pick<EvaShipModel, "entries" | "hull">;
  /** The ship door the collar is on. */
  entryId: string;
  /** Ship doors that are open now. */
  openEntries: ReadonlySet<string>;
  /** The collar is all the way out and people may use it. */
  open: boolean;
}

/** Half the hatch in the station wall behind a collar, as in `station-structure` (m). */
export const BERTH_DOOR_HALF_M = 1.5;
/** The walkway reaches this far into the ship's doorway, so the two floors overlap (m). */
const OVERLAP_M = 1.2;

export const shipToStation = (
  pose: StationPose,
  p: readonly [number, number],
): StationPoint => {
  const [x, y] = rotate(p, pose.heading);
  return [pose.x + x, pose.y + y];
};
export const stationToShip = (
  pose: StationPose,
  p: readonly [number, number],
): StationPoint => worldToShip({ ...pose, vx: 0, vy: 0, omega: 0 }, p);

type Extra = ReturnType<NonNullable<StationPassages["extra"]>>;

/**
 * The hatches that are open and the collision that held ships bring to the dock deck, for
 * `StationPassages`: add `doors` to the open doors and `extra` to the other lanes' collision.
 */
export function berthPassages(
  plan: StationPlan,
  ships: readonly BerthedShip[],
) {
  const dock = stationDockDeck(plan);
  const parts = ships.flatMap((ship) => {
    const berth = plan.berths.find(({ id }) => id === ship.berthId);
    if (!berth || (ship.kind !== "bay" && !ship.open)) return [];
    return [
      {
        pose: ship.pose,
        ...(ship.kind === "bay"
          ? { floors: [], segments: hullWalls(ship) }
          : walkway(berthFrame(plan, berth), ship)),
      },
    ];
  });
  return {
    doors: ships
      .filter(({ kind, open }) => open && kind !== "bay")
      .map(({ berthId }) => berthId),
    extra(deck: number, at?: { x: number; y: number }): Extra {
      if (deck !== dock || !parts.length) return {};
      // A step near one berth never needs another.
      const near = at
        ? parts.filter(
            ({ pose }) => Math.hypot(pose.x - at.x, pose.y - at.y) < 60,
          )
        : parts;
      return {
        floors: near.flatMap(({ floors }) => floors),
        segments: near.flatMap(({ segments }) => segments),
      };
    },
  };
}

export type BerthPassages = ReturnType<typeof berthPassages>;
/** The other lanes' doors and collision with the berths added. `extra` stays the same object when it can. */
export function withBerthPassages(
  passages: StationPassages,
  berths: BerthPassages | undefined,
): StationPassages {
  if (!berths) return passages;
  const { extra } = passages;
  return {
    ...passages,
    doors: berths.doors.length
      ? new Set([...passages.doors, ...berths.doors])
      : passages.doors,
    extra: extra
      ? (deck, at) => {
          const a = extra(deck, at),
            b = berths.extra(deck, at);
          return {
            floors: [...(a.floors ?? []), ...(b.floors ?? [])],
            segments: [...(a.segments ?? []), ...(b.segments ?? [])],
            obstacles: a.obstacles,
          };
        }
      : berths.extra,
  };
}

type Segments = DeckColliderSegment[];

function walkway(f: BerthFrame, ship: BerthedShip) {
  const { porchDepthM: depth, porchHalfM, tubeHalfM: h } = STATION_DOCKING;
  const { shiftM: s, collarM: end } = ship;
  const lo = Math.min(0, s) - porchHalfM,
    hi = Math.max(0, s) + porchHalfM;
  const p = (along: number, out: number): StationPoint => [
    f.at[0] + f.along[0] * along + f.out[0] * out,
    f.at[1] + f.along[1] * along + f.out[1] * out,
  ];
  const box = (a0: number, a1: number, o0: number, o1: number) => {
    const c = [p(a0, o0), p(a1, o0), p(a1, o1), p(a0, o1)];
    // Counter-clockwise, like every floor of a station.
    return f.along[0] * f.out[1] - f.along[1] * f.out[0] > 0 ? c : c.reverse();
  };
  const w = BERTH_DOOR_HALF_M,
    wall = (name: string, a: StationPoint, b: StationPoint) => ({
      id: `berth:${ship.berthId}:${name}`,
      a,
      b,
      halfWidthM: STATION_WALL_HALF_M,
    });
  const lane = ship.model.entries.find(({ id }) => id === ship.entryId);
  const door = Math.min(h, lane?.clearHalfM ?? EVA.doorwayHalfM);
  const way = ship.openEntries.has(ship.entryId);
  return {
    floors: [
      box(-w, w, -0.5, 0.5),
      box(lo, hi, 0, depth),
      box(s - h, s + h, depth - 0.5, end),
      ...(way ? [box(s - door, s + door, end - 0.5, end + OVERLAP_M)] : []),
    ],
    segments: [
      ...(lo < -w ? [wall("wall-l", p(lo, 0), p(-w, 0))] : []),
      ...(hi > w ? [wall("wall-r", p(w, 0), p(hi, 0))] : []),
      wall("side-l", p(lo, 0), p(lo, depth)),
      wall("side-r", p(hi, 0), p(hi, depth)),
      wall("front-l", p(lo, depth), p(s - h, depth)),
      wall("front-r", p(s + h, depth), p(hi, depth)),
      wall("tube-l", p(s - h, depth), p(s - h, end)),
      wall("tube-r", p(s + h, depth), p(s + h, end)),
      ...(way
        ? [
            wall("lock-l", p(s - door, end), p(s - door, end + OVERLAP_M)),
            wall("lock-r", p(s + door, end), p(s + door, end + OVERLAP_M)),
            wall("end-l", p(s - h, end), p(s - door, end)),
            wall("end-r", p(s + door, end), p(s + h, end)),
          ]
        : [wall("end", p(s - h, end), p(s + h, end))]),
    ].map((segment) =>
      // Ship doorways are as wide as their clear lane, without wall thickness.
      segment.id.includes(":lock-") || segment.id.includes(":end")
        ? { ...segment, halfWidthM: 0 }
        : segment,
    ),
  };
}

/** The hull of a ship in a bay stops people, except in the lane of its open doors. */
function hullWalls(ship: BerthedShip): Segments {
  const segments: Segments = [];
  const open = ship.model.entries.filter(({ id }) => ship.openEntries.has(id));
  const gaps = open.map((e): [StationPoint, StationPoint] => {
    const half = e.clearHalfM ?? EVA.doorwayHalfM;
    return [
      [e.hatch[0] - e.along[0] * half, e.hatch[1] - e.along[1] * half],
      [e.hatch[0] + e.along[0] * half, e.hatch[1] + e.along[1] * half],
    ];
  });
  let edges: Segments = ship.model.hull.flatMap((part) =>
    part.outline.outer.map((a, i, loop) => ({
      id: `hull:${ship.berthId}:${part.id}:${i}`,
      a,
      b: loop[(i + 1) % loop.length]!,
      halfWidthM: 0,
    })),
  );
  gaps.forEach((gap, i) => {
    const e = open[i]!;
    edges = cutSegments(edges, gap);
    for (const [k, p] of gap.entries())
      edges.push({
        id: `hull:${ship.berthId}:${e.id}:${k}`,
        a: p,
        b: [p[0] - e.normal[0] * OVERLAP_M, p[1] - e.normal[1] * OVERLAP_M],
        halfWidthM: 0,
      });
  });
  for (const edge of edges)
    segments.push({
      ...edge,
      a: shipToStation(ship.pose, edge.a),
      b: shipToStation(ship.pose, edge.b),
    });
  return segments;
}

/** Takes the opening between two points out of every wall that runs along it. */
function cutSegments(
  segments: Segments,
  [p, q]: [StationPoint, StationPoint],
): Segments {
  const l = Math.hypot(q[0] - p[0], q[1] - p[1]),
    u: StationPoint = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
  const along = (r: readonly number[]) =>
      (r[0]! - p[0]) * u[0] + (r[1]! - p[1]) * u[1],
    beside = (r: readonly number[]) =>
      Math.abs((r[0]! - p[0]) * -u[1] + (r[1]! - p[1]) * u[0]);
  return segments.flatMap((s) => {
    if (beside(s.a) > 0.05 || beside(s.b) > 0.05) return [s];
    const a = along(s.a),
      b = along(s.b),
      lo = Math.min(a, b),
      hi = Math.max(a, b);
    if (hi <= 1e-6 || lo >= l - 1e-6) return [s];
    const at = (t: number): StationPoint => [p[0] + u[0] * t, p[1] + u[1] * t];
    return [
      ...(lo < -1e-6 ? [{ ...s, a: at(lo), b: at(0) }] : []),
      ...(hi > l + 1e-6
        ? [{ ...s, id: `${s.id}:b`, a: at(l), b: at(hi) }]
        : []),
    ];
  });
}

/**
 * Station to ship: the ship and door a walker has gone in through, with the same point in the ship's
 * own frame, or none. The walker must push towards the ship.
 */
export function berthBoarding(
  ships: readonly BerthedShip[],
  at: StationPoint,
  walk: readonly [number, number],
) {
  const length = Math.hypot(walk[0], walk[1]);
  if (length < 1e-9) return;
  for (const ship of ships) {
    if (ship.kind !== "bay" && !ship.open) continue;
    const p = stationToShip(ship.pose, at);
    const open =
      ship.kind === "bay"
        ? ship.openEntries
        : new Set([ship.entryId].filter((id) => ship.openEntries.has(id)));
    const entry = evaEntryThrough(ship.model as EvaShipModel, p, open);
    if (!entry) continue;
    const push = rotate(walk, -ship.pose.heading);
    if (
      (push[0] * entry.normal[0] + push[1] * entry.normal[1]) / length >
      -EVA.exitPush
    )
      continue;
    return { ship, entry, point: p };
  }
  return;
}
