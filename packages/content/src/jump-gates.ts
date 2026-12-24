/**
 * What a jump gate looks like and where ships wait at it (#248). The server runs the same sequence for
 * every gate; another look is another entry here. Proposal, not owner-approved: only testers see gates.
 *
 * The frame of a gate: its middle is (0, 0) and ships fly through along +y. They wait at -y and come out
 * of the other gate at +y, so those who arrive never meet those who wait.
 */
import halves from "./station-gate-halves.v1.json";
import ring from "./station-gate-ring.v1.json";
import type { BlueprintSizeClassId } from "./construction-grammar";
import type { StationPlan, StationPoint } from "./station-plan";

export interface GateLook {
  /** The solid parts: this plan, once for each place. Nobody goes in, so it has no berths. */
  plan: StationPlan;
  parts: readonly { at: StationPoint; heading: number }[];
  /** Machines on the roofs, in the frame of a wing: piece of the station kit, middle, size, quarter turns. */
  roofs: readonly {
    piece: string;
    wing: string;
    room: string;
    at: StationPoint;
    size: StationPoint;
    turns?: number;
  }[];
  /** Half of the free way, metres. */
  mouthM: number;
  /** Rings round the way, open on top so that the ship is always seen: metres along the way. */
  rings?: readonly number[];
  /** Ships start before this line; behind it the gate begins. Metres before the middle. */
  startM: number;
  /** The light that opens, and how far it reaches along the way. */
  light: {
    /** `rings`: light runs from ring to ring, and the way out opens in the last one. */
    kind: "curtain" | "rings";
    /** Ships go into the light and come out of it here, metres along the way. */
    atM: number;
    /** The gate needs this time to bring the ship from its place into the light. */
    pullS: number;
    /** Of the jump for the people aboard (`jump-look.ts`). */
    sky: "blue" | "red";
    deepM: number;
    charging: string;
    open: string;
  };
  /** Lamps beside the way, from the gate outwards, for x < 0; the other side is the mirror of it. */
  lamps: { entry: readonly StationPoint[]; exit: readonly StationPoint[] };
  /** Posts at both ends of the way, for x < 0. */
  posts: readonly StationPoint[];
  /** Here ships wait, and here the gate lets go of those that came out: metres from the middle. */
  waitM: number;
  outM: number;
  /** The gate takes ships up to this distance, with the bow this near to the way (degrees). */
  reachM: number;
  bowDeg: number;
  speedMs: number;
  /** Credits for one ship by its size. */
  fares: GateFares;
}
export type GateFares = Readonly<Record<BlueprintSizeClassId, number>>;
/** Owner, 24 December 2026: 0, 100 and 300 to start with, and wild gates cost nothing. */
const WATCH_FARES: GateFares = { XS: 0, S: 0, M: 100, L: 300, XL: 300 };

const HALVES = halves as unknown as StationPlan,
  RING_LINE = ring as unknown as StationPlan;
const lampRow = (side: 1 | -1): StationPoint[] =>
  [0, 1, 2, 3, 4].map((i) => [-26 - i, side * (30 + i * 13)]);
const ringLamps = (side: 1 | -1): StationPoint[] =>
  [0, 1, 2, 3].map((i) => [-26, side * (108 + i * 14)]);

const BEACON = "roof.equip.beacon.xxl",
  PYLON = "platform.pylon.roof";

export const GATE_LOOKS: Readonly<Record<string, GateLook>> = {
  /** Two halves with light between them: the small local gate. */
  halves: {
    plan: HALVES,
    parts: [
      { at: [0, 0], heading: 0 },
      { at: [0, 0], heading: Math.PI },
    ],
    roofs: [
      {
        piece: BEACON,
        wing: "main",
        room: "field-room",
        at: [15.5, 4],
        size: [8, 8],
      },
      {
        piece: BEACON,
        wing: "main",
        room: "gate-control",
        at: [15.5, 28],
        size: [8, 8],
      },
      {
        piece: "roof.equip.radiator.xxl",
        wing: "main",
        room: "gate-control",
        at: [8, 16],
        size: [16, 16],
        turns: 1,
      },
      {
        piece: PYLON,
        wing: "north",
        room: "north-arm",
        at: [21, 6],
        size: [4, 4],
      },
      {
        piece: PYLON,
        wing: "south",
        room: "south-arm",
        at: [21, 6],
        size: [4, 4],
      },
    ],
    mouthM: 32,
    startM: 0,
    light: {
      kind: "curtain",
      atM: 0,
      pullS: 0.8,
      sky: "blue",
      deepM: 22,
      charging: "#ff9e1f",
      open: "#29a8ff",
    },
    lamps: { entry: lampRow(-1), exit: lampRow(1) },
    posts: [
      [-34, -92],
      [-34, 92],
    ],
    waitM: 62,
    outM: 74,
    reachM: 110,
    bowDeg: 30,
    speedMs: 20,
    fares: WATCH_FARES,
  },
  /** Four rings that throw the ship: the large gate between star systems. */
  ring: {
    plan: RING_LINE,
    parts: [
      { at: [0, 0], heading: 0 },
      { at: [0, 0], heading: Math.PI },
    ],
    roofs: [
      ...[20, 70, 120, 170].map((y, i) => ({
        piece: "roof.equip.radiator.xxl",
        wing: "line",
        room: `house-${i + 1}`,
        at: [8.5, y] as StationPoint,
        size: [16, 16] as StationPoint,
        turns: i % 2,
      })),
      ...[45, 95, 145].map((y, i) => ({
        piece: BEACON,
        wing: "line",
        room: `way-${i + 1}`,
        at: [8, y] as StationPoint,
        size: [8, 8] as StationPoint,
      })),
    ],
    rings: [-75, -25, 25, 75],
    mouthM: 30,
    startM: 88,
    light: {
      kind: "rings",
      sky: "blue",
      atM: 75,
      pullS: 2.4,
      deepM: 8,
      charging: "#ff9e1f",
      open: "#59bbff",
    },
    lamps: { entry: ringLamps(-1), exit: ringLamps(1) },
    posts: [
      [-34, -172],
      [-34, 172],
    ],
    waitM: 118,
    outM: 157,
    reachM: 175,
    bowDeg: 30,
    speedMs: 20,
    fares: WATCH_FARES,
  },
};
export const gateLook = (id: string | undefined): GateLook | undefined =>
  id !== undefined && Object.hasOwn(GATE_LOOKS, id)
    ? GATE_LOOKS[id]
    : undefined;
/** The look whose solid parts are this plan. */
export const gateLookOfPlan = (planId: string): GateLook | undefined =>
  Object.values(GATE_LOOKS).find(({ plan }) => plan.id === planId);
