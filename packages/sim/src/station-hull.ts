/**
 * The outside of a station for ships and spacewalkers: the outline of all its
 * decks with the bays open at their mouth, and the rock it stands in. The same outline model ships use, so
 * contacts have one set of rules. Curtains let ships through; docking decides
 * who may use a berth.
 */
import {
  berthOpensToSpace,
  type StationPlan,
  type StationPoint,
  type StationRect,
} from "@sidereal/content/station-plan";
import { segmentDistance } from "./cargo-carrier-collision";
import type { RigidBody } from "./collision";
import {
  convexPieces,
  outlineOf,
  type ContactOutline,
} from "./collision-outline";
import { stationChamber, stationHatches } from "./station-airlock";
import { berthFrame } from "./station-docking";
import { rockOutlines } from "./station-rock";
import type { EvaHullPart, EvaShipModel, P2 } from "./eva";
import {
  stationDockDeck,
  wingToStation,
  type CompiledStation,
} from "./station-structure";

/** Thickness of the side walls of a bay. */
const BAY_WALL_M = 0.5;
export const STATION_ROOF_M = 10;

/** Bay space a ship can fly in: open on the side of its berth. */
export function stationBaySpace(plan: StationPlan, wing: string) {
  return plan.rooms
    .filter((room) => room.wing === wing && room.kind === "bay")
    .map((room): StationRect => {
      const [nx, ny] = plan.berths.find(
          (berth) => berthOpensToSpace(berth.kind) && berth.room === room.id,
        )?.normal ?? [0, 0],
        [x0, y0, x1, y1] = room.rect;
      return [
        nx < -0.5 ? x0 : x0 + BAY_WALL_M,
        ny < -0.5 ? y0 : y0 + BAY_WALL_M,
        nx > 0.5 ? x1 : x1 - BAY_WALL_M,
        ny > 0.5 ? y1 : y1 - BAY_WALL_M,
      ];
    });
}

/** Outlines of `solid` without `open`: outer loops counter-clockwise. */
export function rectOutlines(
  solid: readonly StationRect[],
  open: readonly StationRect[],
): { outer: P2[]; holes: P2[][] }[] {
  const cuts = (a: 0 | 1) =>
    [...new Set([...solid, ...open].flatMap((r) => [r[a], r[a + 2]!]))].sort(
      (p, q) => p - q,
    );
  const xs = cuts(0),
    ys = cuts(1);
  const covers = (r: StationRect, x: number, y: number) =>
    x > r[0] && x < r[2] && y > r[1] && y < r[3];
  const full = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1)
      return false;
    const x = (xs[i]! + xs[i + 1]!) / 2,
      y = (ys[j]! + ys[j + 1]!) / 2;
    return (
      solid.some((r) => covers(r, x, y)) && !open.some((r) => covers(r, x, y))
    );
  };
  // Every edge of the shape once, with the shape on its left.
  const from = new Map<string, [number, number][]>();
  const edge = (a: [number, number], b: [number, number]) => {
    const key = a.join();
    from.set(key, [...(from.get(key) ?? []), b]);
  };
  for (let i = 0; i < xs.length - 1; i++)
    for (let j = 0; j < ys.length - 1; j++) {
      if (!full(i, j)) continue;
      if (!full(i, j - 1)) edge([i, j], [i + 1, j]);
      if (!full(i + 1, j)) edge([i + 1, j], [i + 1, j + 1]);
      if (!full(i, j + 1)) edge([i + 1, j + 1], [i, j + 1]);
      if (!full(i - 1, j)) edge([i, j + 1], [i, j]);
    }
  const loops: P2[][] = [];
  for (;;) {
    const start = [...from].find(([, next]) => next.length)?.[0];
    if (!start) break;
    const points: [number, number][] = [];
    let at = start.split(",").map(Number) as [number, number],
      way: [number, number] = [0, 0];
    do {
      points.push(at);
      const next = from.get(at.join())!;
      // Where two corners touch, turn left: they stay two shapes.
      next.sort((p, q) => turn(way, at, q) - turn(way, at, p));
      const to = next.shift()!;
      way = [to[0] - at[0], to[1] - at[1]];
      at = to;
    } while (at.join() !== start);
    const loop = points.map(([i, j]): P2 => [xs[i]!, ys[j]!]);
    loops.push(
      loop.filter((p, i) => {
        const a = loop[(i || loop.length) - 1]!,
          b = loop[(i + 1) % loop.length]!;
        return !(
          (a[0] === p[0] && p[0] === b[0]) ||
          (a[1] === p[1] && p[1] === b[1])
        );
      }),
    );
  }
  const outers = loops
    .filter((loop) => area(loop) > 0)
    .map((outer) => ({ outer, holes: [] as P2[][] }));
  for (const hole of loops.filter((loop) => area(loop) < 0))
    outers
      .filter(({ outer }) => insideLoop(outer, hole[0]!))
      .sort((a, b) => area(a.outer) - area(b.outer))[0]
      ?.holes.push(hole);
  return outers;
}
const turn = (
  [wx, wy]: [number, number],
  at: [number, number],
  to: [number, number],
) => Math.sign(wx * (to[1] - at[1]) - wy * (to[0] - at[0]));
const area = (loop: readonly P2[]) =>
  loop.reduce((sum, [x, y], i) => {
    const [u, v] = loop[(i + 1) % loop.length]!;
    return sum + x * v - u * y;
  }, 0) / 2;
/** A corner of a hole is strictly inside its outer loop, or on it. */
const insideLoop = (loop: readonly P2[], [px, py]: P2) => {
  let hit = false;
  loop.forEach(([x, y], i) => {
    const [u, v] = loop[(i + 1) % loop.length]!;
    if (y > py !== v > py && px < x + ((py - y) * (u - x)) / (v - y))
      hit = !hit;
  });
  return hit;
};

const roofs = new WeakMap<StationPlan, EvaHullPart[]>();
/** Every room under its own roof, station frame. Heights are over the deck that
 * ships dock at, as a ship's are over its own. */
export function stationRoofs(plan: StationPlan): readonly EvaHullPart[] {
  let parts = roofs.get(plan);
  if (parts) return parts;
  const wings = new Map(plan.wings.map((wing) => [wing.id, wing])),
    dock =
      plan.rooms.find(({ id }) => id === plan.berths[0]?.room)?.deck ??
      plan.wings[0]!.decks[0]!;
  parts = plan.rooms
    .filter(({ kind, within }) => kind !== "void" && !within)
    .map(({ id, wing, rect: [x0, y0, x1, y1], deck, storeys = 1 }) => ({
      id,
      outline: {
        outer: (
          [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
          ] as StationPoint[]
        ).map((p): P2 => wingToStation(wings.get(wing)!, p)),
        holes: [],
      },
      roofM: (deck - dock + storeys) * plan.deckPitchM,
    }));
  roofs.set(plan, parts);
  return parts;
}

const models = new WeakMap<CompiledStation, EvaShipModel>();
/** The solid rooms of a wing without the bays that ships fly into, in the frame of the wing. */
const wingOutlines = (plan: StationPlan, wing: string) =>
  rectOutlines(
    plan.rooms
      .filter(
        (room) =>
          room.wing === wing &&
          room.kind !== "void" &&
          !room.within &&
          // What ends a deck below the bays lies under ships and people out there.
          room.deck + (room.storeys ?? 1) >= stationDockDeck(plan),
      )
      .map(({ rect }) => rect),
    stationBaySpace(plan, wing),
  );
/** Station frame, metres. Without entries: nobody walks in from space here. */
export function stationHullModel(station: CompiledStation): EvaShipModel {
  let model = models.get(station);
  if (model) return model;
  const { plan } = station;
  const hull = plan.wings.flatMap((wing): EvaHullPart[] =>
    wingOutlines(plan, wing.id).map(({ outer, holes }, i) => {
      const place = (loop: P2[]) => loop.map((p) => wingToStation(wing, p));
      return {
        id: `${wing.id}/${i}`,
        outline: { outer: place(outer), holes: holes.map(place) },
        roofM: STATION_ROOF_M,
      };
    }),
  );
  hull.push(
    ...rockOutlines(plan).map(({ id, outer }) => ({
      id,
      outline: { outer, holes: [] },
      roofM: STATION_ROOF_M,
    })),
  );
  model = {
    entries: [],
    airlocks: [],
    hull,
    radiusM: Math.max(
      ...hull.flatMap(({ outline }) =>
        outline.outer.map(([x, y]) => Math.hypot(x, y)),
      ),
    ),
  };
  models.set(station, model);
  return model;
}

const chambers = new WeakMap<CompiledStation, Map<string, EvaShipModel>>();
/** The airlock chamber outside the wall at each hatch, by berth: solid while its outer door is shut. */
export function stationChamberModels(
  station: CompiledStation,
): ReadonlyMap<string, EvaShipModel> {
  let found = chambers.get(station);
  if (found) return found;
  const { plan } = station;
  found = new Map(
    stationHatches(plan).map((hatch) => {
      const { at, out, along } = berthFrame(plan, hatch),
        { halfM, porchM, tubeHalfM, endM } = stationChamber(hatch.kind),
        p = (side: number, o: number): P2 => [
          at[0] + along[0] * side + out[0] * o,
          at[1] + along[1] * side + out[1] * o,
        ],
        corners = [
          p(-halfM, 0),
          p(halfM, 0),
          p(halfM, porchM),
          ...(endM > porchM
            ? [
                p(tubeHalfM, porchM),
                p(tubeHalfM, endM),
                p(-tubeHalfM, endM),
                p(-tubeHalfM, porchM),
              ]
            : []),
          p(-halfM, porchM),
        ];
      const outer = area(corners) > 0 ? corners : corners.reverse();
      return [
        hatch.id,
        {
          entries: [],
          airlocks: [],
          hull: [
            {
              id: `hatch/${hatch.id}`,
              outline: { outer, holes: [] },
              roofM: STATION_ROOF_M,
            },
          ],
          radiusM: Math.max(...outer.map(([x, y]) => Math.hypot(x, y))),
        },
      ];
    }),
  );
  chambers.set(station, found);
  return found;
}

const contacts = new WeakMap<CompiledStation, ContactOutline>();
/** The same outline in convex parts for the contact step. Each wing is cut in its own frame, where
 * its walls are straight: cut after it is turned, a few wings are more parts than a body may have. */
export function stationContactOutline(
  station: CompiledStation,
): ContactOutline {
  let outline = contacts.get(station);
  if (outline) return outline;
  const { plan } = station;
  outline = outlineOf([
    ...plan.wings.flatMap((wing) =>
      wingOutlines(plan, wing.id)
        .flatMap(convexPieces)
        .map((part) => part.map((p): P2 => wingToStation(wing, p))),
    ),
    ...rockOutlines(plan).map(({ outer }) => outer),
  ]);
  if (!outline)
    throw new Error(`Station plan ${plan.id}: outline too detailed`);
  contacts.set(station, outline);
  return outline;
}

/** Directions that a ship tries on its way out, and the room beside its own radius (m). */
const WAY_TURNS = Array.from(
    { length: 24 },
    (_, i) => (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 12),
  ),
  WAY_ROOM_M = 3;
/**
 * From a place between the wings of a station to `outM` from its middle, in the station frame, with as
 * small a turn from the way to `goal` as the walls allow. A ship that already is closer to a wall than
 * it should be may not come any closer. Undefined when the way to the goal is open, or every way ends
 * at a wall.
 */
export function stationWayOut(
  station: CompiledStation,
  from: StationPoint,
  goal: StationPoint,
  shipRadiusM: number,
  outM: number,
): StationPoint | undefined {
  const walls = stationContactOutline(station).parts.flatMap((part) =>
      part.map((a, i) => [a, part[(i + 1) % part.length]!] as const),
    ),
    room = Math.min(
      shipRadiusM + WAY_ROOM_M,
      ...walls.map(([a, b]) => segmentDistance(from, from, a, b) - 0.01),
    ),
    open = (to: StationPoint) =>
      walls.every(([a, b]) => segmentDistance(from, to, a, b) >= room),
    straight = Math.atan2(goal[1] - from[1], goal[0] - from[0]);
  if (open(goal)) return undefined;
  for (const turn of WAY_TURNS) {
    const ux = Math.cos(straight + turn),
      uy = Math.sin(straight + turn),
      along = from[0] * ux + from[1] * uy,
      far =
        Math.sqrt(
          Math.max(0, along ** 2 + outM ** 2 - from[0] ** 2 - from[1] ** 2),
        ) - along,
      to: StationPoint = [from[0] + ux * far, from[1] + uy * far];
    if (open(to)) return to;
  }
  return undefined;
}

/** Anything a ship meets is a feather to it; it never moves by itself. */
const MASS_KG = 1e12;
/** The station as one body of the contact step. */
export function stationRigidBody(
  station: CompiledStation,
  pose: { id: string; x: number; y: number; heading: number },
  /** Only these ships meet it; nothing passes when left out. */
  solidFor?: ReadonlySet<string>,
): RigidBody {
  const outline = stationContactOutline(station);
  const c = Math.cos(pose.heading),
    s = Math.sin(pose.heading),
    radius = Math.hypot(outline.halfX, outline.halfY);
  return {
    id: pose.id,
    // Its centre, so that everything far away can treat it as a circle.
    x: pose.x + outline.x * c - outline.y * s,
    y: pose.y + outline.x * s + outline.y * c,
    vx: 0,
    vy: 0,
    heading: pose.heading,
    omega: 0,
    massKg: MASS_KG,
    inertia: MASS_KG * radius ** 2,
    radius,
    halfLength: 0,
    lateralOffset: -outline.x,
    longitudinalOffset: -outline.y,
    outline,
    ...(solidFor ? { solidFor } : {}),
  };
}
