/**
 * The hatches of a station as airlocks for people (issues #490 and #772). Every hatch in the outer
 * wall, at a collar, a gate or a suit lock, has a small chamber outside the wall: at a collar the
 * porch of its tube. While no ship is held there, somebody in a space suit goes through it: the
 * inner door shuts, the air goes, the outer door opens and they float out. The same way back in.
 * Client and server ask the same rules; the server moves the phases (world station-airlock.ts).
 */
import {
  berthOpensToSpace,
  type StationBerth,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  STATION_DOCKING,
  berthFrame,
  worldToStation,
  type BerthFrame,
  type StationPose,
} from "./station-docking";
import { stationDockDeck, stationRectCorners } from "./station-structure";
import { padRect } from "./station-pad";
import { EVA } from "./eva";
import {
  canOccupyDeck,
  sweepDeckCircle,
  type DeckCollisionFrame,
} from "./construction-collision";

export const STATION_AIRLOCK = {
  /** Inside, to each side of the middle of the hatch and away from the wall: from here on the hatch
   * notices people (m). */
  sideM: 2.5,
  insideM: 3,
  /** Somebody floating is noticed this far from the outer door (m). */
  outsideM: 3.5,
  /** Somebody floating faster than this must slow down first (m/s). */
  maxSpeedMs: 3,
  /** The inner door shuts again when nobody has been near it for so long (us). */
  holdMicros: 1_500_000n,
  /** Door shut and air out, and the other way round (us). */
  airMicros: 3_000_000n,
  /** Visors shut this long after the doors (us). */
  visorMicros: 800_000n,
  /** The outer door stays open at least and at most so long (us). */
  spaceMinMicros: 2_500_000n,
  spaceMaxMicros: 12_000_000n,
  /** The last of the air carries people out at this speed until they are clear of the door (m/s, m). */
  driftMs: 1.6,
  clearM: 1,
} as const;

/**
 * open: the inner door is open, there is air. venting: both doors shut, the air goes. space: the
 * outer door is open. filling: both doors shut, the air comes back. Nothing stored: both doors shut
 * and air inside.
 */
export type StationAirlockPhase = "open" | "venting" | "space" | "filling";

/** Hatches people can go through. A hangar and a cargo bay are open to space as they are. */
export const stationHatches = (plan: StationPlan) =>
  plan.berths.filter(({ kind }) => !berthOpensToSpace(kind));
/** The hatches where no ship is ever held. */
export const stationAirlocks = (plan: StationPlan) =>
  plan.berths.filter(({ kind }) => kind === "eva");

/** The chamber behind a hatch, measured from the wall outwards (m). */
export interface StationChamber {
  /** Half its width at the wall, and how far that part reaches. */
  halfM: number;
  porchM: number;
  /** Half the width of the rest, and where the outer door stands. */
  tubeHalfM: number;
  endM: number;
}
export function stationChamber(kind: StationBerth["kind"]): StationChamber {
  const { porchHalfM, porchDepthM, tubeHalfM, collarMinM } = STATION_DOCKING;
  return kind === "eva"
    ? { halfM: 2, porchM: 3, tubeHalfM: 2, endM: 3 }
    : {
        halfM: porchHalfM,
        porchM: porchDepthM,
        tubeHalfM,
        // As far as the fixed part of the tube goes.
        endM: porchDepthM + (collarMinM - porchDepthM) / 2,
      };
}

/** Metres along the wall and out from it. */
export const hatchOffsets = (f: BerthFrame, [x, y]: StationPoint) => {
  const dx = x - f.at[0],
    dy = y - f.at[1];
  return {
    side: dx * f.along[0] + dy * f.along[1],
    out: dx * f.out[0] + dy * f.out[1],
  };
};
const point = (f: BerthFrame, side: number, out: number): StationPoint => [
  f.at[0] + f.along[0] * side + f.out[0] * out,
  f.at[1] + f.along[1] * side + f.out[1] * out,
];

/** Where somebody at a hatch is: in front of it, in the doorway, or in its chamber with the inner
 * door able to shut behind them. */
export type HatchPlace = "front" | "doorway" | "chamber";
/** A body is out of the way of the inner door from here on (m). */
const DOORWAY_M = 0.65;
export function hatchPlace(
  plan: StationPlan,
  hatch: StationBerth,
  at: { deck: number; x: number; y: number },
): HatchPlace | undefined {
  if (at.deck !== stationDockDeck(plan)) return;
  const { side, out } = hatchOffsets(berthFrame(plan, hatch), [at.x, at.y]),
    { halfM, endM } = stationChamber(hatch.kind),
    aside = Math.abs(side);
  if (out >= DOORWAY_M) {
    if (aside <= halfM && out <= endM) return "chamber";
  } else if (out > -DOORWAY_M) {
    if (aside <= halfM) return "doorway";
  } else if (aside <= STATION_AIRLOCK.sideM && out >= -STATION_AIRLOCK.insideM)
    return "front";
  return;
}
/** The hatch somebody on the station is at. Position in the station frame. */
export function hatchFromInside(
  plan: StationPlan,
  at: { deck: number; x: number; y: number },
): { hatch: StationBerth; place: HatchPlace } | undefined {
  for (const hatch of stationHatches(plan)) {
    const place = hatchPlace(plan, hatch, at);
    if (place) return { hatch, place };
  }
  return;
}
/** The hatch somebody in a suit floats in front of. Position in the world. */
export function hatchFromOutside(
  plan: StationPlan,
  pose: StationPose,
  body: { x: number; y: number },
): StationBerth | undefined {
  const at = worldToStation(pose, [body.x, body.y]);
  return stationHatches(plan).find((hatch) => {
    const { side, out } = hatchOffsets(berthFrame(plan, hatch), at);
    return (
      Math.abs(side) <= STATION_AIRLOCK.sideM &&
      out >= -0.5 &&
      out <= stationChamber(hatch.kind).endM + STATION_AIRLOCK.outsideM
    );
  });
}
/** Where somebody who comes in through the outer door stands, near where they float. */
export function chamberSpot(
  plan: StationPlan,
  hatch: StationBerth,
  at: StationPoint,
) {
  const f = berthFrame(plan, hatch),
    { side, out } = hatchOffsets(f, at),
    { halfM, porchM, tubeHalfM, endM } = stationChamber(hatch.kind),
    o = Math.max(1.1, Math.min(out, endM - 0.6)),
    half = (o < porchM - 0.5 ? halfM : tubeHalfM) - 0.5,
    [x, y] = point(f, Math.max(-half, Math.min(half, side)), o);
  return { deck: stationDockDeck(plan), x, y };
}
/** How somebody in the open chamber floats: out through the middle of the outer door. Nothing once
 * they are clear of it. Position and velocity in the station frame. */
export function chamberDrift(
  plan: StationPlan,
  hatch: StationBerth,
  at: StationPoint,
): StationPoint | undefined {
  const f = berthFrame(plan, hatch),
    { side, out } = hatchOffsets(f, at),
    { halfM, endM } = stationChamber(hatch.kind);
  if (
    out < -0.5 ||
    out > endM + STATION_AIRLOCK.clearM ||
    Math.abs(side) > halfM
  )
    return;
  const v = STATION_AIRLOCK.driftMs;
  return [f.out[0] * v - f.along[0] * side, f.out[1] * v - f.along[1] * side];
}
/** The other way: somebody outside is taken in through the open door. "there" once the door can
 * shut behind them, nothing when they have gone away from the hatch. */
export function chamberPull(
  plan: StationPlan,
  hatch: StationBerth,
  at: StationPoint,
): StationPoint | "there" | undefined {
  const f = berthFrame(plan, hatch),
    { side, out } = hatchOffsets(f, at),
    { endM } = stationChamber(hatch.kind),
    { sideM, outsideM, driftMs: v } = STATION_AIRLOCK;
  if (Math.abs(side) > sideM + 1 || out < 0 || out > endM + outsideM + 1)
    return;
  if (out <= endM - DOOR_CLEAR_M) return "there";
  // First in front of the door, then in.
  const across = Math.max(-v, Math.min(v, -2 * side)),
    inward = Math.abs(side) > 0.6 && out < endM + 0.8 ? 0 : -v;
  return [
    f.out[0] * inward + f.along[0] * across,
    f.out[1] * inward + f.along[1] * across,
  ];
}
/** Somebody who waits is held in front of the door until it opens, and in the chamber until it has
 * shut, never faster than they are pulled in. Otherwise a ship that passes takes them along.
 * Nothing when they have gone away. */
export function chamberHold(
  plan: StationPlan,
  hatch: StationBerth,
  at: StationPoint,
  where: "outside" | "inside",
): StationPoint | undefined {
  const f = berthFrame(plan, hatch),
    { side, out } = hatchOffsets(f, at),
    { endM } = stationChamber(hatch.kind),
    { sideM, outsideM, driftMs } = STATION_AIRLOCK;
  if (Math.abs(side) > sideM + 1 || out < 0 || out > endM + outsideM + 1)
    return;
  const across = -2 * side,
    outward = 2 * (endM + (where === "inside" ? -1 : 1) - out),
    slower = Math.min(1, driftMs / (Math.hypot(across, outward) || 1));
  return [
    (f.out[0] * outward + f.along[0] * across) * slower,
    (f.out[1] * outward + f.along[1] * across) * slower,
  ];
}
/** A body this far from the outer door does not stop it (m). */
const DOOR_CLEAR_M = 0.6;
/** Nobody floats in the outer door, or in the chamber on their way out. */
export function outerDoorClear(
  plan: StationPlan,
  hatch: StationBerth,
  at: StationPoint,
) {
  const { side, out } = hatchOffsets(berthFrame(plan, hatch), at),
    { halfM, endM } = stationChamber(hatch.kind);
  return Math.abs(side) > halfM || Math.abs(out - endM) >= DOOR_CLEAR_M;
}
/** Inside of the shut outer door. */
export function inChamber(
  plan: StationPlan,
  hatch: StationBerth,
  at: StationPoint,
) {
  const { side, out } = hatchOffsets(berthFrame(plan, hatch), at),
    { halfM, endM } = stationChamber(hatch.kind);
  return Math.abs(side) <= halfM && out > 0 && out < endM;
}
/** The way out of a hatch and its outer door. Station frame. */
export function hatchMouth(plan: StationPlan, hatch: StationBerth) {
  const f = berthFrame(plan, hatch);
  return { out: f.out, at: point(f, 0, stationChamber(hatch.kind).endM) };
}
/** A place inside, a step away from the wall. Station frame. */
export function hatchFront(plan: StationPlan, hatch: StationBerth, inM = 1.4) {
  return point(berthFrame(plan, hatch), 0, -inM);
}

/** Free: people may use it. Otherwise why not. */
export type HatchUse = "free" | "ship" | "expected" | "closed";
/** `state`: closed, or the phase of the ship that has the berth; nothing for a free one. */
export const hatchUse = (state: string | undefined): HatchUse =>
  !state
    ? "free"
    : state === "closed" || state === "assigned"
      ? state === "closed"
        ? "closed"
        : "expected"
      : "ship";
export const HATCH_USE_TEXT: Record<Exclude<HatchUse, "free">, string> = {
  ship: "Another ship is docked here. Use another hatch",
  expected: "A ship is coming to this hatch. Use another one",
  closed: "Traffic control has closed this hatch",
};
/** How long a phase takes; the longest time for `space`. */
export const airlockSeconds = (phase: StationAirlockPhase) =>
  phase === "venting" || phase === "filling"
    ? Number(STATION_AIRLOCK.airMicros) / 1e6
    : Infinity;

/** Further out than this there is no berth's walkway (m). */
const WALKWAY_M = 20;
/**
 * The hatch behind which somebody on their feet is, in its chamber or further on in a ship's
 * walkway. They are in no room, so whoever asks what they see asks here.
 */
export function hatchBehind(
  plan: StationPlan,
  at: { deck: number; x: number; y: number },
): StationBerth | undefined {
  if (at.deck !== stationDockDeck(plan)) return;
  return stationHatches(plan).find((hatch) => {
    const { side, out } = hatchOffsets(berthFrame(plan, hatch), [at.x, at.y]);
    // A liner avoiding a gun arm can use the full slide of its gate.
    const reach = hatch.kind === "gate" ? STATION_DOCKING.collarShiftM : 4;
    return Math.abs(side) <= reach && out > -0.3 && out <= WALKWAY_M;
  });
}
/** Stands for the chamber in lists of rooms: people behind the same hatch see each other. */
export const hatchRoomId = (berthId: string) => `hatch:${berthId}`;

/** The public side of a force curtain. Heights below the dock deck (including
 * private hangars) are never candidates, even where their plans coincide. */
export interface SuitBay {
  berth: StationBerth;
  frame: BerthFrame;
  deck: number;
  halfM: number;
  /** Distance from the curtain to the near edge of the lift. */
  apronM: number;
  /** In metres along and out from the curtain. Cargo uses the station deck. */
  apron?: DeckCollisionFrame;
  depthM: number;
}
const curtains = new WeakMap<StationPlan, SuitBay[]>();
export function suitBays(plan: StationPlan) {
  const known = curtains.get(plan);
  if (known) return known;
  const bays: SuitBay[] = [];
  for (const berth of plan.berths) {
    if (!berthOpensToSpace(berth.kind)) continue;
    const room = plan.rooms.find((r) => r.id === berth.room);
    if (!room || room.kind !== "bay" || room.deck !== stationDockDeck(plan))
      continue;
    const [x, y, x1, y1] = room.rect,
      east = Math.abs(berth.normal[0]) > 0.5;
    const depthM = east ? x1 - x : y1 - y;
    const pad = berth.kind === "pad" && padRect(plan, berth);
    const apronM = pad
      ? (depthM - (east ? pad[2] - pad[0] : pad[3] - pad[1])) / 2
      : 0;
    const halfWidth = (east ? y1 - y : x1 - x) / 2 - BAY_WALL_M;
    const frame = berthFrame(plan, berth);
    // Berth axes are rounded for docking. Keep the inverse exact on repeated
    // world round trips, especially at contact on a rotated wing.
    const length = Math.hypot(...frame.out);
    const nx = frame.out[0] / length,
      ny = frame.out[1] / length;
    bays.push({
      berth,
      frame: { at: frame.at, out: [nx, ny], along: [ny, -nx] },
      deck: room.deck,
      halfM: halfWidth - EVA.bodyRadiusM,
      apronM,
      apron:
        pad && apronM >= 1
          ? apronFrame(
              berth,
              halfWidth,
              depthM,
              apronM,
              (east ? pad[3] - pad[1] : pad[2] - pad[0]) / 2,
            )
          : undefined,
      depthM,
    });
  }
  curtains.set(plan, bays);
  return bays;
}
export const BAY_WALL_M = 0.5;
export const bayPoint = (bay: SuitBay, side: number, out: number) =>
  point(bay.frame, side, out);

/** The same centred cutout as padRect, at every lift height. Extend the
 * floor past the open mouth for the last step out. If neither side fits
 * a suit, end the floor at the near lip so the far pocket is unreachable. */
function apronFrame(
  berth: StationBerth,
  half: number,
  depth: number,
  front: number,
  padHalf: number,
): DeckCollisionFrame {
  const back = -depth + BAY_WALL_M;
  const end = half - padHalf < 2 * EVA.bodyRadiusM ? -front : back;
  const walls = stationRectCorners([-half, back, half, 1]);
  const pit = stationRectCorners([-padHalf, front - depth, padHalf, -front]);
  const edges = (points: StationPoint[], id: string) =>
    points.map((a, i) => ({
      id: id + i,
      a,
      b: points[(i + 1) % points.length]!,
      halfWidthM: 0,
    }));
  return {
    shipId: berth.id,
    deckId: berth.room,
    elevationM: 0,
    fingerprint: berth.room,
    floors: [stationRectCorners([-half, end, half, 1])],
    obstacles: [{ id: "pad", definitionId: "pad", vertices: pit }],
    // Edge 2 runs across the curtain.
    segments: [
      ...edges(walls, "wall").filter((_, i) => i !== 2),
      ...edges(pit, "pad"),
    ],
  };
}

type BayOffsets = ReturnType<typeof hatchOffsets>;
function apronLocation(bay: SuitBay, { side, out }: BayOffsets) {
  const frame = bay.apron;
  if (!frame || out > 0) return;
  const { shipId, deckId } = frame;
  const position: StationPoint = [side, out];
  const at = { shipId, deckId, position };
  if (canOccupyDeck(frame, at, EVA.bodyRadiusM)) return at;

  // Older saves at the front stop used rounded docking axes and a 1 mm
  // jamb tolerance. Restore contact there without moving across a corner.
  const stop = -bay.apronM + EVA.bodyRadiusM;
  if (out < stop - 0.0001 || Math.abs(side) > bay.halfM + 0.0011) return;
  position[0] = Math.max(-bay.halfM, Math.min(bay.halfM, side));
  position[1] = Math.max(stop, out);
  if (canOccupyDeck(frame, at, EVA.bodyRadiusM)) return at;
}

export function onApron(bay: SuitBay, at: BayOffsets) {
  return !!apronLocation(bay, at);
}

/** Sweep even when both ends are clear: the chord at a corner can cross
 * the opening. Contact slides along the lip or wall. */
export function stepApron(bay: SuitBay, start: BayOffsets, next: BayOffsets) {
  const at = apronLocation(bay, start);
  if (!bay.apron || !at) return;
  const [side, out] = sweepDeckCircle(
    bay.apron,
    at,
    [next.side - start.side, next.out - start.out],
    EVA.bodyRadiusM,
  ).position;
  return { side, out };
}

/** The E action at an air curtain is on the floor side of a public cargo bay. */
export function cargoExit(
  plan: StationPlan,
  at: { deck: number; x: number; y: number },
) {
  for (const bay of suitBays(plan)) {
    if (bay.berth.kind !== "cargo" || bay.deck !== at.deck) continue;
    const { side, out } = hatchOffsets(bay.frame, [at.x, at.y]);
    if (Math.abs(side) <= bay.halfM && out <= 0 && out >= -1.6)
      return { bay, side };
  }
}
