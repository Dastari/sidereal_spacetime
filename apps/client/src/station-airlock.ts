/** What a station's hatches offer (#490, #772, #864). The server checks all of it again. */
import type { DbConnection } from "@sidereal/net";
import {
  STATION_AIRLOCK,
  stationAirlocks,
  bayPoint,
  cargoExit,
  hatchOffsets,
  suitBays,
  onApron,
  hatchFromInside,
  hatchFromOutside,
  hatchMouth,
  hatchUse,
  stationHatches,
  type HatchUse,
} from "@sidereal/sim/station-airlock";
import { rotate, worldToShip, type ShipPose } from "@sidereal/sim/eva";
import {
  berthFrame,
  stationToWorld,
  worldToStation,
} from "@sidereal/sim/station-docking";
import { planOf } from "./station-plan";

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
  stationId: string;
  hatchId: string;
  label: string;
  object?: string;
  spoken?: string;
  /** Why not now. */
  refusal?: string;
  /** From space: where its outer door is, in the world. */
  at?: readonly [number, number];
  curtain?: readonly [number, number];
}
/** The short form of `HATCH_USE_TEXT`, for the end of a line. */
const USED = {
  ship: "A ship is docked",
  expected: "A ship is coming",
  closed: "Closed",
} as const;

/** What is known of the hatches of all stations in view. */
export interface HatchesNow {
  use: (stationId: string, berthId: string) => HatchUse;
  phase: (stationId: string, berthId: string) => string | undefined;
  since: (stationId: string, berthId: string) => bigint;
  /** The berths that hold or wait for ships of the player: `<station>/<berth>`. */
  own: ReadonlySet<string>;
}
export function hatchesNow(db: DbConnection["db"]): HatchesNow {
  const key = (stationId: string, berthId: string) => `${stationId}/${berthId}`;
  return {
    use: (...at) =>
      hatchUse(db.visibleStationBerths.key.find(key(...at))?.state),
    phase: (...at) => db.visibleStationHatches.key.find(key(...at))?.phase,
    since: (...at) =>
      db.visibleStationHatches.key.find(key(...at))?.sinceMicros ?? 0n,
    own: new Set(
      [...db.ownStationBerth.iter()].map((b) => key(b.stationId, b.berthId)),
    ),
  };
}

interface Here {
  station: Pick<StationRow, "stationId" | "planId" | "planRevision">;
  deck: number;
  x: number;
  y: number;
}
type Outside = { systemId: string; x: number; y: number };

export function stationAirlockAction(input: {
  stations: Iterable<StationRow>;
  hatches: HatchesNow;
  /** Set while the character walks on a station. */
  here?: Here;
  /** Set while they float in space. */
  body?: Outside & { vx: number; vy: number; phase?: string };
  /** They wear everything a space suit needs. */
  suited: boolean;
}): StationAirlockAction | undefined {
  const { here, body, suited, hatches } = input;
  if (body) {
    if (body.phase === "curtain" || body.phase === "bay") {
      for (const row of input.stations) {
        const plan = row.systemId === body.systemId && planOf(row);
        if (!plan) continue;
        const point = worldToStation(row, [body.x, body.y]);
        for (const bay of suitBays(plan)) {
          const { out, side } = hatchOffsets(bay.frame, point);
          if (
            body.phase === "bay"
              ? !onApron(bay, { side, out })
              : out > 0.6 || out < 0 || Math.abs(side) > bay.halfM + 0.01
          )
            continue;
          const at = stationToWorld(row, bayPoint(bay, side, 0));
          const prompt = {
            stationId: row.stationId,
            hatchId: bay.berth.id,
            at,
          };
          const busy = hatches.use(row.stationId, bay.berth.id);
          return {
            ...prompt,
            label:
              body.phase === "bay"
                ? "No way in here"
                : busy === "expected" || busy === "ship"
                  ? "Bay busy"
                  : "Bay closed",
            refusal: wayOut(plan, row.stationId, hatches, point, row.heading),
          };
        }
      }
      return;
    }
    const at = hatchOutside(input.stations, body);
    if (!at) return;
    const { row, hatch, plan } = at,
      use = hatches.use(row.stationId, hatch.id),
      phase = hatches.phase(row.stationId, hatch.id);
    // A ship that is there has its own way in, by its door button.
    if (use === "ship") return;
    return {
      stationId: row.stationId,
      hatchId: hatch.id,
      label: "Enter",
      object: row.name,
      spoken: `Go into ${row.name}`,
      // The outer door: the wall behind it is under a roof.
      at: stationToWorld(row, hatchMouth(plan, hatch).at),
      refusal:
        use !== "free"
          ? USED[use]
          : phase === "venting" || phase === "filling"
            ? "In use, wait"
            : Math.hypot(body.vx, body.vy) > STATION_AIRLOCK.maxSpeedMs
              ? "Slow down first"
              : undefined,
    };
  }
  const plan = here && planOf(here.station);
  const exit = plan && cargoExit(plan, here);
  if (exit) {
    const { stationId } = here.station,
      hatchId = exit.bay.berth.id;
    const busy = hatches.use(stationId, hatchId);
    const curtain = bayPoint(exit.bay, exit.side, 0);
    if (busy !== "free")
      return {
        stationId,
        hatchId,
        curtain,
        label: busy === "closed" ? "Bay closed" : "Bay busy",
        refusal: wayOut(plan, stationId, hatches, curtain, 0),
      };
    return {
      stationId,
      hatchId,
      label: "Go out into space",
      curtain,
      refusal: !suited ? "Put on a space suit first" : undefined,
    };
  }
  const found = plan && hatchFromInside(plan, here);
  if (!found) return;
  const { station } = here,
    { hatch, place } = found,
    use = hatches.use(station.stationId, hatch.id),
    phase = hatches.phase(station.stationId, hatch.id);
  // Through the own ship's hatch one walks.
  if (use !== "free" && hatches.own.has(`${station.stationId}/${hatch.id}`))
    return;
  return {
    stationId: station.stationId,
    hatchId: hatch.id,
    label: "Go out into space",
    refusal:
      use !== "free"
        ? USED[use]
        : phase && phase !== "open"
          ? place !== "chamber"
            ? "In use, wait"
            : phase === "filling"
              ? "The air comes back"
              : "The air goes out"
          : !suited
            ? "Put on a space suit: see the suit locker"
            : place !== "chamber"
              ? "Walk in first"
              : undefined,
  };
}

/** Bearing to a dedicated suit lock, or to a free collar on older plans. */
function wayOut(
  plan: NonNullable<ReturnType<typeof planOf>>,
  stationId: string,
  hatches: HatchesNow,
  point: readonly [number, number],
  heading: number,
) {
  const locks = stationAirlocks(plan);
  const lock = (locks.length ? locks : stationHatches(plan))
    .filter((b) => hatches.use(stationId, b.id) === "free")
    .map((b) => {
      const [x, y] = berthFrame(plan, b).at,
        dx = x - point[0],
        dy = y - point[1];
      return {
        m: Math.round(Math.hypot(dx, dy)),
        angle: Math.atan2(dy, dx) + heading,
      };
    })
    .sort((a, b) => a.m - b.m)[0];
  if (!lock) return "No airlock";
  const direction = ["E", "NE", "N", "NW", "W", "SW", "S", "SE"][
    ((Math.round((lock.angle * 4) / Math.PI) % 8) + 8) % 8
  ];
  return "EVA " + lock.m + " m " + direction;
}

function hatchOutside(stations: Iterable<StationRow>, body: Outside) {
  for (const row of stations) {
    const plan = row.systemId === body.systemId && planOf(row),
      hatch = plan && hatchFromOutside(plan, row, body);
    if (hatch) return { row, hatch, plan };
  }
  return;
}
/** The air of the chamber the player is in, for its sound. */
export function airlockCycleNow(input: {
  stations: Iterable<StationRow>;
  hatches: HatchesNow;
  here?: Here;
  body?: Outside;
}) {
  const { here, body, hatches } = input;
  let at: { stationId: string; hatch: { id: string } } | undefined;
  if (body) {
    const found = hatchOutside(input.stations, body);
    at = found && { stationId: found.row.stationId, hatch: found.hatch };
  } else if (here) {
    const plan = planOf(here.station),
      found = plan && hatchFromInside(plan, here);
    at =
      found?.place === "chamber"
        ? { stationId: here.station.stationId, hatch: found.hatch }
        : undefined;
  }
  const phase = at && hatches.phase(at.stationId, at.hatch.id);
  if (!at || (phase !== "venting" && phase !== "filling")) return null;
  const startedMicros = hatches.since(at.stationId, at.hatch.id);
  return {
    airlockId: at.hatch.id,
    direction: phase === "filling" ? ("in" as const) : ("out" as const),
    startedMicros,
    endsMicros: startedMicros + STATION_AIRLOCK.airMicros,
  };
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
/** Every hatch of the stations in this system that is free, in world metres from the person. */
function airlocksFrom(
  stations: Iterable<StationRow>,
  body: Floating,
  hatches: HatchesNow,
) {
  return [...stations].flatMap((row) => {
    const plan = row.systemId === body.systemId && planOf(row);
    if (!plan) return [];
    const free = stationHatches(plan).filter(
      ({ id }) => hatches.use(row.stationId, id) === "free",
    );
    return free.map((lock) => {
      const { at, out } = berthFrame(plan, lock),
        [x, y] = stationToWorld(row, at),
        dx = x - body.x,
        dy = y - body.y;
      return {
        row,
        id: lock.id,
        x,
        y,
        out,
        dx,
        dy,
        distance: Math.hypot(dx, dy),
      };
    });
  });
}

/** Where somebody in space can go inside: the nearest airlock of each station and their own ship. */
export function airlockBearings(input: {
  stations: Iterable<StationRow>;
  hatches: HatchesNow;
  body?: Floating;
  home?: { name: string; x: number; y: number };
}) {
  const { body, home } = input;
  if (!body) return [];
  const nearest = new Map<string, ReturnType<typeof airlocksFrom>[number]>();
  for (const lock of airlocksFrom(input.stations, body, input.hatches)) {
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
  stations: readonly StationRow[],
  body: Floating | undefined,
  reference: ShipPose,
  hatches: HatchesNow,
) {
  if (!body) return [];
  const near = hatchOutside(stations, body);
  return (
    airlocksFrom(stations, body, hatches)
      // In reach its own hint with the key stands there: a second sign "Open" looked like a button.
      .filter(
        ({ distance, row, id }) =>
          distance <= 45 && !(near?.row === row && near.hatch.id === id),
      )
      .map(({ row, x, y, out }) => {
        const at = worldToShip(reference, [x, y]),
          n = rotate(out, row.heading - reference.heading);
        return { x: at[0], y: at[1], nx: n[0], ny: n[1], status: "Open" };
      })
  );
}
