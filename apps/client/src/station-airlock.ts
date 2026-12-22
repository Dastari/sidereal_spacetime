/** The E prompt at a station's outside airlocks (#490). The server checks all of it again. */
import {
  STATION_AIRLOCK,
  airlockFromInside,
  airlockFromOutside,
  stationAirlocks,
} from "@sidereal/sim/station-airlock";
import { rotate, worldToShip, type ShipPose } from "@sidereal/sim/eva";
import { berthFrame, stationToWorld } from "@sidereal/sim/station-docking";
import { hostedStation } from "@sidereal/sim/station-structure";

interface StationRow {
  stationId: string;
  planId: string;
  planRevision: number;
  systemId: string;
  name: string;
  x: number;
  y: number;
  heading: number;
}
export interface StationAirlockAction {
  kind: "airlock";
  stationId: string;
  label: string;
}
export function stationAirlockAction(input: {
  stations: Iterable<StationRow>;
  /** Set while the character walks on a station. */
  here?: { station: StationRow; deck: number; x: number; y: number };
  /** Set while they float in space. */
  body?: { systemId: string; x: number; y: number; vx: number; vy: number };
  /** They wear everything a space suit needs. */
  suited: boolean;
}): StationAirlockAction | undefined {
  const { here, body, suited } = input;
  const action = (row: StationRow, label: string): StationAirlockAction => ({
    kind: "airlock",
    stationId: row.stationId,
    label,
  });
  if (body) {
    for (const row of input.stations) {
      const plan = row.systemId === body.systemId && hostedStation(row)?.plan;
      if (!plan || !airlockFromOutside(plan, row, body)) continue;
      return action(
        row,
        Math.hypot(body.vx, body.vy) > STATION_AIRLOCK.maxSpeedMs
          ? "Slow down to use the airlock"
          : `Go into ${row.name}`,
      );
    }
    return;
  }
  const plan = here && hostedStation(here.station)?.plan;
  if (!plan || !airlockFromInside(plan, here)) return;
  return action(
    here.station,
    suited ? "Go out into space" : "Airlock: put on a sealed space suit first",
  );
}

/** Nearer than this the hatch itself is in view, or the ship is (m). */
const HATCH_IN_VIEW_M = 12,
  SHIP_IN_VIEW_M = 25,
  /** A station further away than this is a flight, not a walk (m). */
  WALK_M = 400;

interface Floating {
  systemId: string;
  x: number;
  y: number;
}
/** Every outside airlock of the stations in this system, in world metres from the person. */
function airlocksFrom(stations: Iterable<StationRow>, body: Floating) {
  return [...stations].flatMap((row) => {
    const plan = row.systemId === body.systemId && hostedStation(row)?.plan;
    if (!plan) return [];
    return stationAirlocks(plan).map((lock) => {
      const { at, out } = berthFrame(plan, lock),
        [x, y] = stationToWorld(row, at),
        dx = x - body.x,
        dy = y - body.y;
      return { row, x, y, out, dx, dy, distance: Math.hypot(dx, dy) };
    });
  });
}

/** Where somebody in space can go inside: the nearest airlock of each station and their own ship. */
export function airlockBearings(input: {
  stations: Iterable<StationRow>;
  body?: Floating;
  home?: { name: string; x: number; y: number };
}) {
  const { body, home } = input;
  if (!body) return [];
  const nearest = new Map<string, ReturnType<typeof airlocksFrom>[number]>();
  for (const lock of airlocksFrom(input.stations, body)) {
    const before = nearest.get(lock.row.stationId);
    if (!before || lock.distance < before.distance)
      nearest.set(lock.row.stationId, lock);
  }
  const ways = [...nearest.values()]
    .filter(({ distance }) => distance > HATCH_IN_VIEW_M && distance <= WALK_M)
    .map(({ dx, dy, row }) => ({ dx, dy, label: row.name }));
  if (home) {
    const dx = home.x - body.x,
      dy = home.y - body.y;
    if (Math.hypot(dx, dy) > SHIP_IN_VIEW_M)
      ways.push({ dx, dy, label: home.name });
  }
  return ways;
}

/** The arrows in front of a station's hatch, in the frame of the ship the view is drawn from. */
export function stationHatchCues(
  stations: Iterable<StationRow>,
  body: Floating | undefined,
  reference: ShipPose,
) {
  if (!body) return [];
  return airlocksFrom(stations, body)
    .filter(({ distance }) => distance <= 45)
    .map(({ row, x, y, out }) => {
      const at = worldToShip(reference, [x, y]),
        n = rotate(out, row.heading - reference.heading);
      return { x: at[0], y: at[1], nx: n[0], ny: n[1], status: "Open" };
    });
}
