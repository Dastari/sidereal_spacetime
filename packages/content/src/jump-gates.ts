/**
 * What a jump gate looks like and where ships wait at it (#248). The server runs the same sequence for
 * every gate; another look is another entry here. Proposal, not owner-approved: only testers see gates.
 *
 * The frame of a gate: its middle is (0, 0) and ships fly in along +y. A gate has one front, at -y (owner,
 * 25 December 2026): ships go in there, and come out there the other way round, so that a ship that has
 * arrived turns round and flies straight back in. Everybody keeps right, see `GATE_LANE_M`.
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
    /** `rings`: light runs from ring to ring into the last one. For a ship that comes out it runs the
     * other way, and the first one opens. */
    kind: "curtain" | "rings";
    /** Ships go into the light here, metres along the way, and come out of it as far before the middle. */
    atM: number;
    /** The gate needs this time to bring the ship from its place into the light. */
    pullS: number;
    /** Of the jump for the people aboard (`jump-look.ts`). */
    sky: "blue" | "red";
    deepM: number;
    charging: string;
    open: string;
  };
  /** Lamps beside the way in front, from the gate outwards, for x < 0; the other side is the mirror of it. */
  lamps: readonly StationPoint[];
  /** Posts, for x < 0: at the end of the way in front, and at the back, where nobody goes in. */
  posts: readonly StationPoint[];
  /** Here ships wait, and here the gate lets go of those that came out: metres before the middle. */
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
const lampRow = [0, 1, 2, 3, 4].map((i): StationPoint => [
    -26 - i,
    -(30 + i * 13),
  ]),
  ringLamps = [0, 1, 2, 3].map((i): StationPoint => [-26, -(108 + i * 14)]);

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
    lamps: lampRow,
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
    lamps: ringLamps,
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
