/** The chart of the star systems from what the server sent (#3145), and the course to another system,
 * which leads from gate to gate. Which systems and lanes there are is for the server to say. */
import type { DbConnection } from "@sidereal/net";
import {
  wayTo,
  type ChartedLane,
  type StarChart,
  type StarLaw,
} from "@sidereal/canvas-ui/star-chart";
import { gateLook } from "@sidereal/content/jump-gates";
import type { ChartedBody } from "@sidereal/content/star-chart";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { gateFare, gateSizeAdvice } from "@sidereal/sim/jump-gate";
import { bodyDestinations } from "./shared-body-presentation";
import { shipSizeClass } from "./station-docking";

type Db = Pick<
  DbConnection["db"],
  "ownStarSystems" | "ownStarLanes" | "ownShips" | "visibleOwnStations"
> &
  Parameters<typeof shipSizeClass>[0];
export interface KnownLane extends ChartedLane {
  readonly fromGateId: string;
  /** "" when the gate at that end is not known. */
  readonly toGateId: string;
}
export interface KnownStars extends StarChart {
  readonly lanes: readonly KnownLane[];
}
type Point = { x: number; y: number };

const lawOf = (law: string): StarLaw => (law === "watch" ? "watch" : "wild");
/** The gate through which this lane is entered in the system `at`. */
export const gateAt = (lane: KnownLane, at: string) =>
  lane.from === at ? lane.fromGateId : lane.toGateId;

/** Keeps the same object for as long as nothing on the chart changes, so that nothing is painted again. */
export function createStarChart() {
  const bodies = new Map<
    string,
    { json: string; of: ReturnType<typeof bodyDestinations> }
  >();
  let last: { from: readonly unknown[]; chart: KnownStars } | undefined;
  return (
    db: Db,
    here: string,
    shipId?: string,
    goal?: string,
  ): KnownStars | undefined => {
    const systems = [...db.ownStarSystems.iter()];
    // Somebody who knows only the own system has the map of that system, and no hint of a wider one.
    if (systems.length < 2 || !systems.some(({ id }) => id === here)) return;
    const lanes = [...db.ownStarLanes.iter()],
      size = shipId ? shipSizeClass(db, shipId) : undefined,
      stations = [...db.visibleOwnStations.iter()].filter((s) => s.mine),
      /** Every ship flies in one of the systems, and they lie far apart. */
      systemAt = (p: Point) =>
        systems.find((s) => Math.hypot(p.x - s.x, p.y - s.y) <= s.radiusM)?.id,
      ships = [...db.ownShips.iter()]
        .filter(({ id }) => !stations.some((s) => s.shipId === id))
        .map((s) => ({ name: s.name, systemId: systemAt(s) })),
      // A row is another object once it has changed.
      from = [
        ...[here, goal, size, systems.length, ...systems, ...lanes],
        ...ships.flatMap((s) => ["ship", s.name, s.systemId]),
        ...stations.flatMap((s) => ["station", s.name, s.systemId]),
      ];
    if (
      last?.from.length === from.length &&
      last.from.every((one, i) => one === from[i])
    )
      return last.chart;
    const namesIn = (
      of: readonly { name: string; systemId?: string }[],
      id: string,
    ) => of.filter((one) => one.systemId === id).map((one) => one.name);
    const chart: KnownStars = {
      here,
      goal: systems.some(({ id }) => id === goal) ? goal : undefined,
      systems: systems
        .map(({ id, name, x, y, radiusM, law, star, visited, bodiesJson }) => {
          let kept = bodies.get(id);
          if (kept?.json !== bodiesJson) {
            const read = JSON.parse(bodiesJson) as ChartedBody[];
            kept = {
              json: bodiesJson,
              of: bodyDestinations(read.map((b) => ({ ...b, key: b.id }))),
            };
            bodies.set(id, kept);
          }
          return {
            ...{ id, name, x, y, radiusM },
            law: lawOf(law),
            bodies: visited ? kept.of : undefined,
            star: star || undefined,
            ships: namesIn(ships, id),
            stations: namesIn(stations, id),
          };
        })
        .sort((a, b) => a.id.localeCompare(b.id)),
      lanes: lanes
        .map((lane): KnownLane => {
          const look = gateLook(lane.look);
          return {
            ...{ id: lane.id, from: lane.fromSystemId, to: lane.toSystemId },
            ...{ fromGateId: lane.fromGateId, toGateId: lane.toGateId },
            oneWay: !lane.toGateId,
            law: look?.light.kind === "storm" ? "wild" : "watch",
            seconds: lane.seconds,
            fare:
              look && size
                ? gateFare(look.fares, size, HOME_SYSTEM, Infinity).fare
                : undefined,
            shut: lane.open
              ? look && size && gateSizeAdvice(look, size)
              : "The gate does not work now",
          };
        })
        .sort((a, b) => a.id.localeCompare(b.id)),
    };
    last = { from, chart };
    return chart;
  };
}

/** A course to another star system. It leads to the next gate, and after the jump to the one behind it.
 * The pilot opens every gate. */
export function createStarCourse() {
  let course: { goal: string; characterId: string } | undefined,
    /** The system whose gate was shown already. */
    shown = "";
  return {
    goalOf: (characterId: string | undefined) =>
      course?.characterId === characterId ? course?.goal : undefined,
    set(characterId: string, goal: string) {
      course = { goal, characterId };
      shown = "";
    },
    clear() {
      course = undefined;
    },
    /** Every new state from the server. `go` marks the gate; it says no while the gate is not there yet. */
    follow(chart: KnownStars | undefined, go: (gateId: string) => boolean) {
      if (!chart?.goal) return;
      if (chart.here === chart.goal) return void (course = undefined);
      if (shown === chart.here) return;
      const lane = wayTo(chart, chart.goal)?.lanes[0];
      if (lane && go(gateAt(lane, chart.here))) shown = chart.here;
    },
  };
}
