/**
 * Walking between a station and a ship at one of its berths (issue #490): the way through a collar,
 * and the hull of a ship that stands in a bay. It is one more part of `StationPassages`, so there is one walker for ships, stations and the way between them.
 */
import type {
  StationBerth,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import type { DeckColliderSegment } from "./construction-collision";
import { channelState, type ShipOverChannel } from "./station-channel";
import {
  EVA,
  evaEntryThrough,
  rotate,
  worldToShip,
  type EvaShipModel,
} from "./eva";
import { stationChamber, stationHatches } from "./station-airlock";
import { padStairs, padStand } from "./station-pad";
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
  model: Pick<EvaShipModel, "entries" | "hull" | "small">;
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
/** The doorway of a ship that stands on a floor ends this far behind its door. The deepest body there
 * can still go aboard, and still keeps the door from closing (m). */
const POCKET_M = EVA.doorwayDepthM + 2 * EVA.bodyRadiusM - 0.05;
/** The last part of a tube leads to the ship's narrower door, open or shut: who walks along one
 * side slides through instead of stopping at the frame (m). */
const FUNNEL_M = 0.9;
/** A hatch lies at most this far inside the line of its hull (m). */
const RECESS_M = 0.55;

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

/** The chambers behind the hatches of a plan, as if no ship were there. */
const chambers = new WeakMap<
  StationPlan,
  {
    berthId: string;
    pose: { x: number; y: number };
    floors: Floors;
    segments: Segments;
  }[]
>();
function chambersOf(plan: StationPlan) {
  let found = chambers.get(plan);
  if (!found) {
    found = stationHatches(plan).map((hatch) => {
      const f = berthFrame(plan, hatch);
      return {
        berthId: hatch.id,
        pose: { x: f.at[0], y: f.at[1] },
        ...chamberFloor(f, hatch),
      };
    });
    chambers.set(plan, found);
  }
  return found;
}

/**
 * The hatches that are open and the collision that held ships bring to the dock deck, for
 * `StationPassages`: add `doors` to the open doors and `extra` to the other lanes' collision.
 * `airlocks`: hatches whose inner door is open for people while no ship is there.
 */
export function berthPassages(
  plan: StationPlan,
  ships: readonly BerthedShip[],
  airlocks: ReadonlySet<string> = NONE,
  /** Ships whose lower hull hangs in the channel of a hangar: its covers are open there. */
  over: readonly ShipOverChannel[] = [],
) {
  const dock = stationDockDeck(plan);
  // Until the collar is out, whoever is in the chamber stands in the chamber.
  const tubes = new Set(
    ships
      .filter(({ kind, open }) => open && kind !== "bay" && kind !== "pad")
      .map((s) => s.berthId),
  );
  // A ship that the clamps still move is not where its hull will stand: whoever is in between would
  // be shut in. The open covers round it keep people away from it.
  const moving = new Set(
    over.filter(({ ship }) => !ship.bridge).map(({ berthId }) => berthId),
  );
  const parts: {
    pose: { x: number; y: number };
    floors: Floors;
    segments: Segments;
    /** Its deck, when that is not the dock deck. */
    deck?: number;
  }[] = [
    ...chambersOf(plan).filter(({ berthId }) => !tubes.has(berthId)),
    ...ships.flatMap((ship) => {
      const berth = plan.berths.find(({ id }) => id === ship.berthId);
      if (berth && ship.kind === "pad") return standingOnPad(plan, berth, ship);
      if (!berth || (ship.kind !== "bay" && !ship.open)) return [];
      return [
        {
          pose: ship.pose,
          ...(ship.kind === "bay"
            ? {
                floors: [],
                segments: moving.has(ship.berthId) ? [] : hullWalls(ship),
              }
            : walkway(berthFrame(plan, berth), ship)),
        },
      ];
    }),
    ...over.flatMap((ship) => {
      const state = channelState(plan, ship);
      return state
        ? [{ pose: state.middle, floors: [], segments: [...state.segments] }]
        : [];
    }),
  ];
  const held = new Set(ships.map(({ berthId }) => berthId));
  return {
    doors: [...tubes, ...[...airlocks].filter((id) => !held.has(id))],
    extra(deck: number, at?: { x: number; y: number }): Extra {
      // A step near one berth never needs another.
      const near = parts.filter(
        ({ pose, deck: own = dock }) =>
          own === deck &&
          (!at || Math.hypot(pose.x - at.x, pose.y - at.y) < 60),
      );
      if (!near.length) return {};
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
            ...a,
            floors: [...(a.floors ?? []), ...(b.floors ?? [])],
            segments: [...(a.segments ?? []), ...(b.segments ?? [])],
          };
        }
      : berths.extra,
  };
}

type Segments = DeckColliderSegment[];
type Floors = StationPoint[][];
const NONE: ReadonlySet<string> = new Set();

/** Porch and tube up to the outer door, which people on their feet never pass. */
function chamberFloor(f: BerthFrame, hatch: StationBerth) {
  const { halfM, porchM, tubeHalfM: h, endM } = stationChamber(hatch.kind),
    w = BERTH_DOOR_HALF_M,
    { p, box } = berthPoints(f),
    wall = (name: string, a: StationPoint, b: StationPoint) => ({
      id: `berth:${hatch.id}:${name}`,
      a,
      b,
      halfWidthM: STATION_WALL_HALF_M,
    });
  const tube = endM > porchM;
  return {
    floors: [
      box(-w, w, -0.5, 0.5),
      box(-halfM, halfM, 0, porchM),
      ...(tube ? [box(-h, h, porchM - 0.5, endM)] : []),
    ],
    segments: [
      ...(halfM > w
        ? [
            wall("wall-l", p(-halfM, 0), p(-w, 0)),
            wall("wall-r", p(w, 0), p(halfM, 0)),
          ]
        : []),
      wall("side-l", p(-halfM, 0), p(-halfM, porchM)),
      wall("side-r", p(halfM, 0), p(halfM, porchM)),
      ...(tube
        ? [
            wall("front-l", p(-halfM, porchM), p(-h, porchM)),
            wall("front-r", p(h, porchM), p(halfM, porchM)),
            wall("tube-l", p(-h, porchM), p(-h, endM)),
            wall("tube-r", p(h, porchM), p(h, endM)),
          ]
        : []),
      wall("end", p(-h, endM), p(h, endM)),
    ],
  };
}
/** Points and boxes measured along the wall and out from it. */
function berthPoints(f: BerthFrame) {
  const p = (along: number, out: number): StationPoint => [
    f.at[0] + f.along[0] * along + f.out[0] * out,
    f.at[1] + f.along[1] * along + f.out[1] * out,
  ];
  const box = (a0: number, a1: number, o0: number, o1: number) => {
    const c = [p(a0, o0), p(a1, o0), p(a1, o1), p(a0, o1)];
    // Counter-clockwise, like every floor of a station.
    return f.along[0] * f.out[1] - f.along[1] * f.out[0] > 0 ? c : c.reverse();
  };
  return { p, box };
}

function walkway(f: BerthFrame, ship: BerthedShip) {
  const { porchDepthM: depth, porchHalfM, tubeHalfM: h } = STATION_DOCKING;
  const { shiftM: s, collarM: end } = ship;
  const lo = Math.min(0, s) - porchHalfM,
    hi = Math.max(0, s) + porchHalfM;
  const { p, box } = berthPoints(f);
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
          ]
        : [wall("end", p(s - door, end), p(s + door, end))]),
      wall("end-l", p(s - h, end - FUNNEL_M), p(s - door, end)),
      wall("end-r", p(s + door, end), p(s + h, end - FUNNEL_M)),
    ].map((segment) =>
      // Ship doorways are as wide as their clear lane, without wall thickness.
      segment.id.includes(":lock-") || segment.id.includes(":end")
        ? { ...segment, halfWidthM: 0 }
        : segment,
    ),
  };
}

/** A ship on its struts in its own hangar: nobody walks under it, and stairs lead to one door. */
function standingOnPad(
  plan: StationPlan,
  berth: StationBerth,
  ship: BerthedShip,
) {
  const deck = plan.rooms.find(({ id }) => id === berth.hangar)?.deck,
    door = ship.model.entries.find(({ id }) => id === ship.entryId);
  if (deck === undefined) return [];
  const way = ship.open && door,
    openEntries = new Set(
      way && ship.openEntries.has(ship.entryId) ? [ship.entryId] : [],
    );
  return [
    {
      pose: ship.pose,
      deck,
      floors: [],
      segments: [
        ...hullWalls({ ...ship, openEntries }),
        ...(way ? padStairs(ship.pose, door, padStand(ship.model)).sides : []),
      ],
    },
  ];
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
    const cut = cutSegments(edges, gap),
      kept = new Set(cut),
      out = (p: StationPoint) =>
        (p[0] - e.hatch[0]) * e.normal[0] + (p[1] - e.hatch[1]) * e.normal[1],
      recess = Math.max(
        0,
        ...edges.filter((s) => !kept.has(s)).map((s) => out(s.a)),
      );
    edges = cut;
    const back = gap.map((p): StationPoint => [
      p[0] - e.normal[0] * POCKET_M,
      p[1] - e.normal[1] * POCKET_M,
    ]);
    for (const [k, p] of gap.entries())
      edges.push({
        id: `hull:${ship.berthId}:${e.id}:${k}`,
        // Some hatches lie a little inside the line of the hull.
        a: [p[0] + e.normal[0] * recess, p[1] + e.normal[1] * recess],
        b: back[k]!,
        halfWidthM: 0,
      });
    // Who pushes at a slant is not taken aboard, and must not get round the end into the hull.
    edges.push({
      id: `hull:${ship.berthId}:${e.id}:back`,
      a: back[0]!,
      b: back[1]!,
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
    if (beside(s.a) > RECESS_M || beside(s.b) > RECESS_M) return [s];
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
