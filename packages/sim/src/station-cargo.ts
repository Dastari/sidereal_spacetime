/**
 * Pure rules of a station's large cargo bay (issue #490): where a crate goes, the way it takes in a
 * beam, and where it is at any moment. The pull itself is the one of the personal tractor beam.
 *
 * A crate in a beam still belongs to the place it left: its row changes hands once, when it comes to
 * rest. So a job only says which way it flies and how far it is, in seconds along a fixed path. That
 * needs no write per step, and server and client find the same position.
 */
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import type {
  StationCargoBay,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "./cargo-containers";
import {
  TRACTOR_BEAM_LIMITS,
  evaluateTractorEngage,
  stepTractorPull,
  type TractorBeamLimits,
} from "./tractor-beam";
import { wrapAngle } from "./eva";
import { berthFrame } from "./station-docking";

export const STATION_CARGO = {
  /** Speed of a crate in a beam (m/s). */
  speedMs: 3,
  /** The next crate starts this long after the last, so that two never meet at the door (us). */
  startGapMicros: 3_000_000n,
  /** How high a crate is lifted off the ship's deck, and how high it flies over the bay (m). */
  liftM: 0.3,
  overM: 1.9,
  /** Free floor around a landed crate, wide enough to walk (m). */
  landingGapM: 1,
  storeGapM: 0.5,
  /** A landed crate waits this long for its lift; the lift needs this long for one crate (us). */
  restMicros: 3_000_000n,
  liftMicros: 8_000_000n,
  /** Crates one owner may have released, and stored at one station. */
  releaseLimit: 64,
  storeLimit: 128,
} as const;

/** What a station's emitter can do: the ship component it is made of, at the calm speed of a dock. */
export function emitterLimits(component: string): TractorBeamLimits {
  const tool = prefabComponentDefinition(component)?.tool;
  if (tool?.kind !== "tractor")
    throw Error(`${component} is not a tractor projector`);
  return {
    ...TRACTOR_BEAM_LIMITS,
    maxRangeM: tool.rangeM,
    maxTargetMassKg: tool.maxTargetMassKg,
    pullSpeedMps: STATION_CARGO.speedMs,
  };
}

/** The cargo bay of a berth. */
export const cargoBayAt = (
  plan: StationPlan,
  berthId: string,
): StationCargoBay | undefined =>
  plan.cargoBays?.find(({ berth }) => berth === berthId);

/** Give directions by the room code printed on the door. */
export function cargoGridHint(plan: StationPlan, at: { x: number; y: number }) {
  let nearest: StationCargoBay | undefined,
    gap = Infinity;
  for (const bay of plan.cargoBays ?? []) {
    const [a, b, c, d] = bay.landing,
      distance = Math.hypot(
        Math.max(0, a - at.x, at.x - c),
        Math.max(0, b - at.y, at.y - d),
      );
    if (distance < gap) {
      nearest = bay;
      gap = distance;
    }
  }
  if (!nearest) return "Take it to a buyer or back to your ship’s cargo grid";
  const room = plan.berths.find((b) => b.id === nearest.berth)?.room,
    bay = plan.rooms.find((r) => r.id === room);
  return bay
    ? `Use the cargo grid at ${bay.code || bay.name} or a buyer’s counter`
    : "Take it to the cargo bay or a buyer";
}

// ------------------------------------------------------------------ the way of a crate

type Point3 = readonly [number, number, number];
/** Middle of the crate's underside, in the station frame, and its turn (rad, counter-clockwise). */
export interface CratePose {
  x: number;
  y: number;
  z: number;
  turn: number;
}
/** One crate on its way between a ship's hold and the landing zone. */
export interface CargoFlight {
  berthId: string;
  /** Where it stands in the hold, where it stands on the landing zone, and the middle of the ship's door. */
  hold: CratePose;
  landing: CratePose;
  doorX: number;
  doorY: number;
}

export interface CargoPath {
  /** Poses every `CARGO_STEP_S`, from the hold to the landing zone. */
  poses: readonly CratePose[];
  seconds: number;
  /** When the crate passes the ship's door, and when it starts down onto its slot (s). */
  doorSeconds: number;
  lowerSeconds: number;
}
export const CARGO_STEP_S = 0.05;
/** Near enough to a corner to go on to the next (m). */
const CORNER_M = 0.6;
const MAX_STEPS = 4000;

const cached = new Map<string, CargoPath>();
/** The way from the hold to the landing zone. A crate that goes aboard flies it backwards. */
export function cargoPath(plan: StationPlan, flight: CargoFlight): CargoPath {
  const { hold, landing, doorX, doorY } = flight;
  const key = [plan.id, plan.revision, JSON.stringify(flight)].join("|");
  const hit = cached.get(key);
  if (hit) return hit;
  const berth = plan.berths.find(({ id }) => id === flight.berthId)!;
  const f = berthFrame(plan, berth);
  const { liftM, overM, speedMs } = STATION_CARGO;
  const side = (doorX - f.at[0]) * f.along[0] + (doorY - f.at[1]) * f.along[1];
  // Level with the ship's door: outside the mouth, and inside behind the emitters.
  const level = (out: number): StationPoint => [
    f.at[0] + f.along[0] * side + f.out[0] * out,
    f.at[1] + f.along[1] * side + f.out[1] * out,
  ];
  const up = hold.z + liftM,
    corners: Point3[] = [
      [hold.x, hold.y, up],
      [doorX, doorY, up],
      [...level(1), overM],
      [...level(-4), overM],
      [landing.x, landing.y, overM],
      [landing.x, landing.y, landing.z],
    ];
  const limits = { ...TRACTOR_BEAM_LIMITS, pullSpeedMps: speedMs };
  const points: Point3[] = [[hold.x, hold.y, hold.z]];
  let pos = { x: hold.x, y: hold.y, z: hold.z },
    vel = { x: 0, y: 0, z: 0 },
    at = 0,
    doorSeconds = 0,
    lowerSeconds = 0;
  for (let n = 1; n < MAX_STEPS; n++) {
    const c = corners[at]!,
      last = at === corners.length - 1;
    const step = stepTractorPull(
      pos,
      vel,
      { x: c[0], y: c[1], z: c[2] },
      CARGO_STEP_S,
      limits,
    );
    pos = { ...step.pos };
    vel = { ...step.vel };
    points.push([pos.x, pos.y, pos.z]);
    if (last && step.settled) break;
    if (last) continue;
    // Straight up from the deck and over the slot; wider corners elsewhere.
    if (step.distanceM < (at === 0 || at === 4 ? 0.12 : CORNER_M)) {
      if (at === 1) doorSeconds = n * CARGO_STEP_S;
      if (at === 4) lowerSeconds = n * CARGO_STEP_S;
      at++;
    }
  }
  const seconds = (points.length - 1) * CARGO_STEP_S;
  // The crate turns the short way round while it is outside.
  const turnBy = wrapAngle(landing.turn - hold.turn);
  const path: CargoPath = {
    seconds,
    doorSeconds,
    lowerSeconds,
    poses: points.map(([x, y, z], i) => {
      const t = i * CARGO_STEP_S,
        s = Math.max(0, Math.min(1, (t - doorSeconds - 1) / 4));
      return {
        x,
        y,
        z,
        turn: hold.turn + turnBy * s * s * (3 - 2 * s),
      };
    }),
  };
  if (cached.size > 256) cached.clear();
  cached.set(key, path);
  return path;
}

/** Progress of a job. It is saved when something changes; in between it follows the clock. */
export interface CargoProgress {
  /** Seconds along the path from the hold at `markMicros`. */
  atSeconds: number;
  markMicros: bigint;
  /** 1 towards the landing zone, -1 towards the hold, 0 while it hangs in the air. */
  heading: number;
}
/** Seconds along the path at a time, kept to the path. */
export const cargoAt = (
  { atSeconds, markMicros, heading }: CargoProgress,
  seconds: number,
  nowMicros: bigint,
) =>
  Math.max(
    0,
    Math.min(
      seconds,
      atSeconds + (heading * Number(nowMicros - markMicros)) / 1e6,
    ),
  );
export function cratePoseAt(path: CargoPath, seconds: number): CratePose {
  const s = Math.max(0, Math.min(path.seconds, seconds)) / CARGO_STEP_S,
    i = Math.min(path.poses.length - 1, Math.floor(s)),
    a = path.poses[i]!,
    b = path.poses[Math.min(path.poses.length - 1, i + 1)]!,
    t = s - i,
    mix = (p: number, q: number) => p + (q - p) * t;
  return {
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    z: mix(a.z, b.z),
    turn: mix(a.turn, b.turn),
  };
}

/**
 * Where a job should be going now.
 *
 * A released crate goes to its new place. When the release is taken back it returns to the old one.
 * Without the ship only the landing zone is left. A shut door stops a crate in front of it, and a crate
 * does not come down on people.
 */
export function cargoHeading(input: {
  load: boolean;
  released: boolean;
  shipHere: boolean;
  powered: boolean;
  doorOpen: boolean;
  /** Nobody stands on its slot. */
  slotClear: boolean;
  atSeconds: number;
  path: Pick<CargoPath, "doorSeconds" | "lowerSeconds">;
}): number {
  const { load, released, shipHere, powered, doorOpen, atSeconds } = input;
  const { doorSeconds, lowerSeconds } = input.path;
  if (!powered) return 0;
  const out = !shipHere || released !== load;
  if (out) {
    if (shipHere && !doorOpen && atSeconds <= doorSeconds) return 0;
    const over = atSeconds >= lowerSeconds && atSeconds < lowerSeconds + 0.3;
    return over && !input.slotClear ? 0 : 1;
  }
  const before = atSeconds > doorSeconds && atSeconds <= doorSeconds + 1.5;
  return before && !doorOpen ? 0 : -1;
}

// ------------------------------------------------------------------ places on the floor

export interface FloorCrate {
  sizeClass: string;
  x: number;
  y: number;
  quarterTurns: number;
}
export interface DockTarget extends FloorCrate {
  id: string;
  deckId: string;
  source: string;
  grid: readonly [number, number, number, number];
  reason?: string;
}
const footprint = (sizeClass: string, quarterTurns: number) => {
  const spec = cargoContainerSpec(sizeClass);
  return spec && cargoFootprintForRotation(spec, quarterTurns);
};
/**
 * The first free place for a crate on a marked floor, nearest to `towards`. `x` and `y` are its lower
 * left corner, on the half metre grid. Crates stand on the floor, never on each other.
 */
export function freeFloorSpot(
  rect: readonly [number, number, number, number],
  crates: readonly FloorCrate[],
  sizeClass: string,
  gapM: number,
  towards: StationPoint,
  quarterTurns = 0,
): { x: number; y: number; quarterTurns: number } | undefined {
  const size = footprint(sizeClass, quarterTurns);
  if (!size) return;
  const taken = crates.flatMap((c) => {
    const s = footprint(c.sizeClass, c.quarterTurns);
    return s ? [[c.x, c.y, c.x + s.width, c.y + s.height] as const] : [];
  });
  let best: { x: number; y: number; quarterTurns: number } | undefined,
    nearest = Infinity;
  for (let y = rect[1]; y + size.height <= rect[3]; y += 0.5)
    for (let x = rect[0]; x + size.width <= rect[2]; x += 0.5) {
      const d = Math.hypot(
        x + size.width / 2 - towards[0],
        y + size.height / 2 - towards[1],
      );
      if (
        d >= nearest - 1e-9 ||
        taken.some(
          ([x0, y0, x1, y1]) =>
            x < x1 + gapM &&
            x + size.width > x0 - gapM &&
            y < y1 + gapM &&
            y + size.height > y0 - gapM,
        )
      )
        continue;
      nearest = d;
      best = { x, y, quarterTurns };
    }
  return best;
}
/** Middle of a crate that stands on a floor. */
export function crateCentre(crate: FloorCrate): StationPoint {
  const s = footprint(crate.sizeClass, crate.quarterTurns) ?? {
    width: 1,
    height: 1,
  };
  return [crate.x + s.width / 2, crate.y + s.height / 2];
}
/** The heaviest crate there can be: every emitter must hold it. */
export const HEAVIEST_CRATE_KG = Math.max(
  ...Object.values(CARGO_CONTAINER_SPECS).map(
    ({ maxMassKg, tareMassKg }) => maxMassKg + tareMassKg,
  ),
);

/** The free emitter for a crate: it must reach both ends of the way. Undefined with the reason. */
export function chooseEmitter(
  bay: StationCargoBay,
  busy: ReadonlySet<string>,
  flight: Pick<CargoFlight, "hold" | "landing">,
  massKg: number,
):
  | { ok: true; emitterId: string }
  | { ok: false; code: "busy" | "too-heavy" | "too-far" } {
  let code: "busy" | "too-heavy" | "too-far" = "busy";
  let best: { emitterId: string; distance: number } | undefined;
  for (const { id, at, upM, component } of bay.emitters) {
    if (busy.has(id)) continue;
    const limits = emitterLimits(component),
      from = { x: at[0], y: at[1], z: upM };
    const ends = [flight.hold, flight.landing].map((p) =>
      evaluateTractorEngage(from, p, massKg, limits),
    );
    const bad = ends.find(({ ok }) => !ok);
    if (bad) {
      code = bad.reason === "mass_exceeded" ? "too-heavy" : "too-far";
      continue;
    }
    const distance = ends[1]!.distanceM;
    if (!best || distance < best.distance) best = { emitterId: id, distance };
  }
  return best ? { ok: true, emitterId: best.emitterId } : { ok: false, code };
}

/** Why a released crate still waits, for the panel. */
export type CargoWait =
  | ""
  | "door"
  | "blocked"
  | "full"
  | "no-room"
  | "busy"
  | "too-heavy"
  | "too-far"
  | "power"
  | "broken"
  | "people"
  | "in-use"
  | "store";
export const CARGO_WAIT_TEXT: Record<CargoWait, string> = {
  "": "",
  door: "Open the cargo door",
  blocked: "Something stands in the way",
  full: "Landing zone full",
  "no-room": "No room in the hold",
  busy: "Waiting for the bay",
  broken: "Crane damaged",
  people: "Waiting for people to move",
  "too-heavy": "Too heavy for the beams",
  "too-far": "Out of reach of the beams",
  power: "The beams have no power",
  "in-use": "Someone is using this crate",
  store: "Coming up from the store",
};

export {
  dockCrane,
  dockTrip,
  parkedDockHook,
  dockApproachM,
  type DockRun,
  type DockPart,
} from "./dock-crane";
