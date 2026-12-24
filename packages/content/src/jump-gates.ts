/**
 * What a jump gate looks like and where ships wait at it (#248). The server runs the same sequence for
 * every gate; another look is another entry here. Proposal, not owner-approved: only testers see gates.
 *
 * The frame of a gate: its middle is (0, 0) and ships fly through along +y. They wait at -y and come out
 * of the other gate at +y, so those who arrive never meet those who wait.
 */
import halves from "./station-gate-halves.v1.json";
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
  /** The light that opens, and how far it reaches along the way. */
  light: {
    kind: "curtain";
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
}

const HALVES = halves as unknown as StationPlan;
const lampRow = (side: 1 | -1): StationPoint[] =>
  [0, 1, 2, 3, 4].map((i) => [-26 - i, side * (30 + i * 13)]);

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
    light: {
      kind: "curtain",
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
  },
};
export const gateLook = (id: string | undefined): GateLook | undefined =>
  id !== undefined && Object.hasOwn(GATE_LOOKS, id)
    ? GATE_LOOKS[id]
    : undefined;
/** The look whose solid parts are this plan. */
export const gateLookOfPlan = (planId: string): GateLook | undefined =>
  Object.values(GATE_LOOKS).find(({ plan }) => plan.id === planId);
