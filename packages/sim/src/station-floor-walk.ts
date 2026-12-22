import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { linkFront, middle } from "@sidereal/content/station-wayfinding";
import { stationFloor, type StationFloor } from "./station-floor-signs";

export interface FloorWalk {
  from: string;
  /** Area the walker wants. */
  to: string;
  ok: boolean;
  /** Lines followed, in order. */
  lines: string[];
  end: { deck: number; room?: string };
  why?: string;
}

/** How far a walker looks for the start of a line or its name. */
const SEE_M = 9;

/**
 * Walks from a berth looking only at the floor: take a line in the colour and
 * letter of the area you want as soon as its name is painted near you, else
 * follow the white line to the Atrium. Lifts and stairs: step off on the deck
 * whose floor print or next line shows the area.
 */
export function walkByFloor(
  plan: StationPlan,
  berthId: string,
  district: string,
  floor: StationFloor = stationFloor(plan),
): FloorWalk {
  const berth = plan.berths.find((b) => b.id === berthId)!;
  const roomById = new Map(plan.rooms.map((r) => [r.id, r]));
  let deck = roomById.get(berth.room)!.deck,
    // Off a docking arm at its lock; in a hangar beside the ship, mid-pad.
    at: StationPoint =
      berth.kind === "bay"
        ? middle(roomById.get(berth.room)!.rect)
        : [
            berth.at[0] - berth.normal[0] * 1.5,
            berth.at[1] - berth.normal[1] * 1.5,
          ];
  const hub = plan.districts.find((d) => d.id === "atrium")?.id;
  const lines: string[] = [];
  const circled = new Set<StationFloor["rings"][number]>();
  const roomAt = () =>
    plan.rooms.find(
      ({ deck: d, kind, wing, rect: [x0, y0, x1, y1] }) =>
        d === deck &&
        wing === berth.wing &&
        kind !== "void" &&
        at[0] > x0 - 1e-6 &&
        at[0] < x1 + 1e-6 &&
        at[1] > y0 - 1e-6 &&
        at[1] < y1 + 1e-6,
    );
  const done = (ok: boolean, why?: string): FloorWalk => ({
    from: berthId,
    to: district,
    ok,
    lines,
    end: { deck, room: roomAt()?.id },
    why,
  });
  /** A line for the area whose painted name can be seen from here. */
  const named = (area: string) => {
    let best: { line: string; s: number; d: number } | undefined;
    for (const line of floor.lines) {
      if (
        line.deck !== deck ||
        line.wing !== berth.wing ||
        line.tile.district !== area ||
        lines.includes(line.id)
      )
        continue;
      const near = nearest(line.points, at);
      if (near.d > SEE_M || line.length - near.s < 1) continue;
      const label = floor.prints.some(
        (p) =>
          p.kind === "way" &&
          p.deck === deck &&
          p.tile.district === area &&
          !!p.name &&
          Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < SEE_M + 3,
      );
      if (label && (!best || near.d < best.d))
        best = { line: line.id, ...near };
    }
    return best;
  };
  for (let hop = 0; hop < 12; hop++) {
    const goal = named(district);
    if (goal) {
      const line = floor.lines.find((l) => l.id === goal.line)!;
      lines.push(line.id);
      at = line.points.at(-1)!;
      // At a stair or lift the line goes on where you step off.
      const link = plan.links.find(
        (l) =>
          l.kind !== "hoist" &&
          l.stops.some((s) => s.deck === deck) &&
          dist(linkFront(l, deck), at) < 2.5,
      );
      if (!link) return done(true);
      let stepped = false;
      for (const stop of link.stops) {
        if (stop.deck === deck) continue;
        const [oldDeck, oldAt] = [deck, at];
        deck = stop.deck;
        at = linkFront(link, deck);
        if (named(district)) {
          stepped = true;
          break;
        }
        [deck, at] = [oldDeck, oldAt];
      }
      if (!stepped) {
        const room = roomAt();
        if (room?.district === district) return done(true);
        return done(false, "the line ends at a lift and does not go on");
      }
      continue;
    }
    if (roomAt()?.district === district && lines.length) return done(true);
    // Round a ring of colours, looking for the way on.
    const ring = floor.rings.find(
      (r) =>
        r.deck === deck &&
        r.wing === berth.wing &&
        !circled.has(r) &&
        Math.abs(dist(r.at, at) - r.radius) < SEE_M,
    );
    if (ring) {
      circled.add(ring);
      const was = at;
      let on = false;
      for (let i = 0; i < 24 && !on; i++) {
        const turn = (i / 24) * Math.PI * 2;
        at = [
          ring.at[0] + Math.cos(turn) * ring.radius,
          ring.at[1] + Math.sin(turn) * ring.radius,
        ];
        on = !!named(district);
      }
      if (on) continue;
      at = was;
    }
    // No name for it here: along the white line until one comes into view.
    const white = hub && named(hub);
    if (!white) return done(false, "no line to follow");
    const line = floor.lines.find((l) => l.id === white.line)!;
    lines.push(line.id);
    let found = false;
    for (let s = white.s; s <= line.length; s += 1) {
      at = along(line.points, s);
      if (named(district) || (district === hub && roomAt()?.district === hub)) {
        found = true;
        break;
      }
    }
    if (district === hub && found) return done(true);
    if (!found) at = line.points.at(-1)!;
  }
  return done(false, "goes round in circles");
}
const dist = (a: StationPoint, b: StationPoint) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);
function nearest(points: readonly StationPoint[], [x, y]: StationPoint) {
  let best = { d: Infinity, s: 0 },
    run = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]],
      l = dist(a, b);
    if (!l) continue;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / (l * l),
      ),
    );
    const d = Math.hypot(
      a[0] + (b[0] - a[0]) * t - x,
      a[1] + (b[1] - a[1]) * t - y,
    );
    if (d < best.d) best = { d, s: run + t * l };
    run += l;
  }
  return best;
}
function along(points: readonly StationPoint[], s: number): StationPoint {
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]],
      l = dist(a, b);
    if (s <= l && l)
      return [a[0] + ((b[0] - a[0]) * s) / l, a[1] + ((b[1] - a[1]) * s) / l];
    s -= l;
  }
  return points.at(-1)!;
}
