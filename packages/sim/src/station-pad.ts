/**
 * Landing pads: a ship flies in over the pad, the station takes it, and the pad sinks with it into a
 * hangar that the ship has for itself. While it is down there it is gone from space, and the bay above
 * is free for the next ship. Pure rules for server, client and drawing.
 *
 * Ships fly on one plane, so the pad lies lower than the dock deck. All heights count from that deck.
 */
import {
  stationHangars,
  type StationBerth,
  type StationPlan,
  type StationPoint,
  type StationRect,
} from "@sidereal/content/station-plan";
import { landingPadSize } from "@sidereal/content/landing-pads";
import type { EvaShipModel } from "./eva";
import type { StationPose } from "./station-docking";
import type { DeckColliderSegment } from "./construction-collision";
import { rotate } from "./eva";
import type { CompiledStation } from "./station-structure";

export const PAD = {
  /** Top of the pad under a ship that hangs over it, where the feet of its struts end
   * (`structure/landing.ts`: 38 texels) (m). */
  topM: -2.375,
  /** The pad moves for this long between the bay and the hangar floor (s). */
  moveSeconds: 10,
  /** The hatch over the hangar shuts after the pad is down and opens before it goes up (s). */
  hatchSeconds: 3,
  /** The struts come out in the last part of the way to the pad (s). */
  strutSeconds: 2.4,
  /** Stairs from a ship's door to the hangar floor: a flat step, then down (m). */
  stairTopM: 0.85,
  stairRunM: 3,
  stairHalfM: 0.75,
} as const;
/** How a ship stands, by the size of its hull (`structure/landing.ts`). The pad comes up to the feet
 * of a small one, and its stairs are short and steep. */
export interface PadStand {
  topM: number;
  stairTopM: number;
  stairRunM: number;
}
const LOW: PadStand = { topM: -1.5, stairTopM: 0.55, stairRunM: 1.5 };
export const padStand = (
  model: Pick<EvaShipModel, "small"> | undefined,
): PadStand => (model?.small ? LOW : PAD);

/** Down in its own hangar: not in space, and not on the pad. */
export const inOwnHangar = (kind: string, phase: string) =>
  kind === "pad" && (phase === "docked" || phase === "releasing");

/** How far the pad sinks with a ship: down to the floor of the hangar (m). */
export function padTravelM(
  plan: StationPlan,
  berthId: string,
  { topM }: PadStand = PAD,
) {
  const berth = plan.berths.find(({ id }) => id === berthId),
    deck = (room = "") => plan.rooms.find(({ id }) => id === room)?.deck,
    [bay, hangar] = [deck(berth?.room), deck(berth?.hangar)];
  return bay === undefined || hangar === undefined
    ? 0
    : (bay - hangar) * plan.deckPitchM + topM;
}

/** The pad, and the opening it sinks through, on the grid of the wing: in the middle of its bay. */
export function padRect(
  plan: Pick<StationPlan, "rooms">,
  berth: Pick<StationBerth, "room" | "normal" | "maxClass">,
): StationRect | undefined {
  const rect = plan.rooms.find(({ id }) => id === berth.room)?.rect;
  if (!rect) return undefined;
  const size = landingPadSize(berth.maxClass);
  if (!size) return undefined;
  const [long, wide] = size.padM.map((m) => m / 2) as [number, number],
    east = Math.abs(berth.normal[0]) > 0.5,
    [hx, hy] = east ? [long, wide] : [wide, long],
    [x, y] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
  return [x - hx, y - hy, x + hx, y + hy];
}

/** What a pad does with its ship. `seconds` since the phase began. */
export interface PadMotion {
  /** 0: up in the bay, 1: on the hangar floor. */
  down: number;
  /** Hatch over the hangar: 0 shut, 1 open. It opens for a ship on its way in. */
  hatch: number;
  /** Struts of the ship, 0 in to 1 out. */
  struts: number;
}
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
/** Starts and stops without a jerk. */
const eased = (t: number) => t * t * (3 - 2 * t);
export function padMotion(
  phase: string,
  seconds: number,
  /** How long the station takes to bring the ship over the pad. */
  clampSeconds = 0,
): PadMotion {
  const { moveSeconds, hatchSeconds, strutSeconds } = PAD;
  switch (phase) {
    case "assigned":
      return { down: 0, hatch: 1, struts: 0 };
    case "clamping":
      return {
        down: 0,
        hatch: 1,
        struts: clamp01(
          (seconds - clampSeconds) / Math.min(strutSeconds, clampSeconds || 1) +
            1,
        ),
      };
    case "sinking":
      return {
        down: eased(clamp01(seconds / moveSeconds)),
        hatch: 1 - eased(clamp01((seconds - moveSeconds) / hatchSeconds)),
        struts: 1,
      };
    case "docked":
    case "releasing":
      return { down: 1, hatch: 0, struts: 1 };
    case "rising":
      return {
        down: 1 - eased(clamp01((seconds - hatchSeconds) / moveSeconds)),
        hatch: eased(clamp01(seconds / hatchSeconds)),
        struts: 1,
      };
    case "departing":
      return { down: 0, hatch: 1, struts: 1 - clamp01(seconds / strutSeconds) };
    default:
      return { down: 0, hatch: 0, struts: 0 };
  }
}
export const PAD_SECONDS = PAD.moveSeconds + PAD.hatchSeconds;

const hangars = new WeakMap<StationPlan, ReturnType<typeof stationHangars>>();
/** The pad above a room, if ships have that room for themselves. */
export function padAbove(plan: StationPlan, roomId: string | undefined) {
  let found = hangars.get(plan);
  if (!found) hangars.set(plan, (found = stationHangars(plan)));
  return roomId === undefined ? undefined : found.get(roomId);
}
/** This point is in a room that each ship has for itself. */
export const inHangarRoom = (
  station: CompiledStation,
  at: { deck: number; x: number; y: number },
) => !!padAbove(station.plan, station.roomAt(at.deck, at.x, at.y)?.id);

// ------------------------------------------------------------------ stairs

type Door = EvaShipModel["entries"][number];
interface Stairs {
  /** Counter-clockwise, station frame. */
  sides: DeckColliderSegment[];
  /** Height over the hangar floor at a point, 0 beside the stairs. */
  heightM(at: readonly [number, number]): number;
  /** Where people step onto the stairs from the ship. */
  top: StationPoint;
  /** The first step clear of the stairs on the hangar floor. */
  foot: StationPoint;
}
/** The stairs from the ship's door down to the hangar floor. */
export function padStairs(
  pose: StationPose,
  door: Door,
  { topM, stairTopM, stairRunM }: PadStand,
): Stairs {
  const { stairHalfM } = PAD,
    out = rotate(door.normal, pose.heading),
    along = rotate(door.along, pose.heading),
    [hx, hy] = rotate(door.hatch, pose.heading),
    foot = [pose.x + hx, pose.y + hy],
    p = (side: number, far: number): StationPoint => [
      foot[0]! + along[0] * side + out[0] * far,
      foot[1]! + along[1] * side + out[1] * far,
    ],
    lane = Math.min(stairHalfM, door.clearHalfM ?? stairHalfM),
    side = (sign: 1 | -1): DeckColliderSegment[] => [
      // The door is narrower than the stairs: who walks along one side slides in.
      {
        id: `stairs:${door.id}:${sign}:door`,
        a: p(sign * lane, 0),
        b: p(sign * stairHalfM, stairTopM),
        halfWidthM: 0,
      },
      {
        id: `stairs:${door.id}:${sign}`,
        a: p(sign * stairHalfM, stairTopM),
        b: p(sign * stairHalfM, stairRunM),
        halfWidthM: 0,
      },
    ];
  return {
    sides: [...side(1), ...side(-1)],
    top: p(0, stairTopM / 2),
    foot: p(0, stairRunM + 0.6),
    heightM([x, y]) {
      const d = [x - foot[0]!, y - foot[1]!],
        far = d[0]! * out[0] + d[1]! * out[1],
        beside = Math.abs(d[0]! * along[0] + d[1]! * along[1]);
      if (far < -1 || far > stairRunM || beside > stairHalfM + 0.01) return 0;
      return -topM * (1 - clamp01((far - stairTopM) / (stairRunM - stairTopM)));
    },
  };
}
