/**
 * Stations and jump gates of this star system for the map and the list of destinations. The server
 * names them at any distance; here they only get their place and the way there.
 */
import type { DbConnection } from "@sidereal/net";
import { planOf } from "./station-plan";
import type { ChartStation } from "@sidereal/canvas-ui";
import { gateLook, gateLookOfPlan } from "@sidereal/content/jump-gates";
import { freeStop, type SolidPlace } from "@sidereal/sim/autopilot";
import { gateKeepOut, gateWait } from "@sidereal/sim/jump-gate";
import { stationHullModel } from "@sidereal/sim/station-hull";
import {
  STATION_DOCKING,
  stationOutlineDistance,
  stationToWorld,
  worldToStation,
} from "@sidereal/sim/station-docking";
import {
  hostedStation,
  wingToStation,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";

type Point = { x: number; y: number };
type StationRow = Point & {
  routes?: ChartStation["routes"];
  stationId: string;
  systemId: string;
  planId: string;
  planRevision: number;
  name: string;
  heading: number;
};
type GateRow = Point & {
  gateId: string;
  systemId: string;
  name: string;
  look: string;
  heading: number;
};
export interface PlaceRows {
  stations: Iterable<StationRow>;
  gates: Iterable<GateRow>;
  /** Stations that players own. */
  owned?: Iterable<
    Point & { shipId: string; systemId: string; name: string; mine: boolean }
  >;
}

/** All that this player knows of. A table can be read only once, a list again and again. */
export const placeRows = (
  db: Pick<
    DbConnection["db"],
    "visibleStations" | "visibleTransitGates" | "visibleOwnStations"
  >,
) => ({
  stations: [...db.visibleStations.iter()],
  gates: [...db.visibleTransitGates.iter()],
  owned: [...db.visibleOwnStations.iter()],
});

/** Outside the lanes, and near enough to ask for a berth. */
const STOP_M = (STATION_DOCKING.requestRangeM * 2) / 3;

/** The middle of a station: one point for the map, the markers and the berth panel, so that they
 * agree about how far it is. */
export function middleOf(
  row: Point & StationPlanRef & { heading: number },
): Point & { radius: number } {
  const corners = planOf(row)?.wings.flatMap((wing) => {
    const [x0, y0, x1, y1] = wing.bounds;
    const at = (x: number, y: number) => wingToStation(wing, [x, y]);
    return [at(x0, y0), at(x1, y0), at(x0, y1), at(x1, y1)];
  });
  if (!corners?.length) return { x: row.x, y: row.y, radius: 30 };
  const mid = (i: 0 | 1) => {
    const all = corners.map((p) => p[i]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  const at = [mid(0), mid(1)] as const,
    [x, y] = stationToWorld(row, at);
  return {
    x,
    y,
    radius: Math.max(
      ...corners.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1])),
    ),
  };
}

export function placesOf(
  { stations, gates, owned = [] }: PlaceRows,
  systemId: string,
): ChartStation[] {
  return [
    ...[...stations]
      // The solid parts of a jump gate are stations too; the gate itself is one place.
      .filter((row) => row.systemId === systemId && !gateLookOfPlan(row.planId))
      .map((row) => {
        const { x, y } = middleOf(row);
        return {
          id: row.stationId,
          name: row.name,
          kind: "station" as const,
          routes: row.routes,
          x,
          y,
        };
      }),
    // The other gate of a pair may stand in another star system.
    ...[...gates]
      .filter((row) => row.systemId === systemId)
      .map(({ gateId, name, x, y }) => ({
        id: gateId,
        name,
        kind: "gate" as const,
        x,
        y,
      })),
    ...[...owned]
      .filter((row) => row.systemId === systemId)
      .map(({ shipId: id, name, mine, x, y }) => ({
        ...{ id, name, mine, x, y },
        kind: "owned" as const,
      })),
  ];
}

/** So near its waiting point a goal belongs to a gate. Beside a gate the ship is on its way elsewhere. */
const GATE_GOAL_M = 100;
/** The small station of a player: its own stop and no more, or it would name goals of its neighbours. */
const OWNED_GOAL_M = 400;
/** The places that give the goal of the autopilot its name. */
export const goalPlaces = (rows: PlaceRows, systemId: string) => {
  const gates = [...rows.gates];
  return placesOf({ ...rows, gates }, systemId).map((place) => {
    if (place.kind === "owned") return { ...place, reachM: OWNED_GOAL_M };
    const gate =
        place.kind === "gate"
          ? gates.find((row) => row.gateId === place.id)
          : undefined,
      look = gateLook(gate?.look);
    return gate && look
      ? { name: place.name, ...gateWait(gate, look), reachM: GATE_GOAL_M }
      : place;
  });
};

/** Half the size of a ship, and the free space that the autopilot likes to leave. More than the server
 * asks for, so that it takes the point as it is. */
const SHIP_ROOM_M = 180;
/** Beside a small station of a player, from where it can take the ship to its lock. */
const OWNED_STOP_M = 250;
/** The free point to stop at on the way to something at `to`. The server has the same rule, but it only
 * knows the goal: beside a gate it could choose the wrong side. */
export function stopBeside(
  { stations, gates }: PlaceRows,
  systemId: string,
  ship: Point,
  goal: Point,
  to: Point = goal,
): Point {
  const solid: SolidPlace[] = [];
  for (const row of stations) {
    const station = row.systemId === systemId && hostedStation(row);
    if (station)
      solid.push({
        ...{ x: row.x, y: row.y },
        hullM: stationHullModel(station).radiusM,
      });
  }
  for (const row of gates)
    if (row.systemId === systemId)
      solid.push(...gateKeepOut(row, gateLook(row.look)));
  return freeStop(ship, goal, solid, SHIP_ROOM_M, to);
}

/** The station or gate whose mark stands at this point. A mark is in the middle of it, and no ship goes
 * there. */
export const placeAt = (
  { stations, gates }: PlaceRows,
  at: Point,
): string | undefined =>
  [...stations].find((row) => near(middleOf(row), at))?.stationId ??
  [...gates].find((row) => near(row, at))?.gateId;
const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1;

/** Where a ship stops that flies to this place. Undefined when it is there already. */
export function courseTo(
  rows: PlaceRows,
  id: string,
  ship: Point,
): Point | undefined {
  // A table can be read only once.
  const stations = [...rows.stations],
    gates = [...rows.gates],
    gate = gates.find((row) => row.gateId === id),
    look = gateLook(gate?.look);
  if (gate && look) {
    // The server flies round the gate and up its middle.
    const wait = gateWait(gate, look);
    return Math.hypot(ship.x - wait.x, ship.y - wait.y) < 12 ? undefined : wait;
  }
  const own = [...(rows.owned ?? [])].find((row) => row.shipId === id);
  if (own) {
    const away = Math.hypot(ship.x - own.x, ship.y - own.y),
      share = OWNED_STOP_M / away;
    return away <= OWNED_STOP_M + 50
      ? undefined
      : {
          x: own.x + (ship.x - own.x) * share,
          y: own.y + (ship.y - own.y) * share,
        };
  }
  const station = stations.find((row) => row.stationId === id),
    plan = station && planOf(station);
  if (!station) return;
  const from = middleOf(station),
    away = Math.hypot(ship.x - from.x, ship.y - from.y),
    out = (p: Point) =>
      plan
        ? stationOutlineDistance(plan, worldToStation(station, [p.x, p.y]))
        : Math.hypot(p.x - from.x, p.y - from.y);
  // The autopilot does not stop to the metre.
  if (out(ship) <= STOP_M + 50) return;
  const at = (m: number) => ({
    x: from.x + ((ship.x - from.x) / away) * m,
    y: from.y + ((ship.y - from.y) / away) * m,
  });
  let m = STOP_M;
  while (m < away && out(at(m)) < STOP_M) m += 10;
  return stopBeside(
    { stations, gates },
    station.systemId,
    ship,
    at(Math.min(m, away)),
    from,
  );
}
