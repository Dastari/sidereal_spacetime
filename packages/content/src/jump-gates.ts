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
import wild from "./station-gate-wild.v1.json";
import type { BlueprintSizeClassId } from "./construction-grammar";
import { sumNow } from "./economy-factors";
import type { StationPlan, StationPoint } from "./station-plan";

/** A loose generator of a wild gate, in the upright circle round the way: its place on the circle (0 right,
 * 90 on top), metres from the middle and along the way, and how far it hangs askew, all angles in degrees. */
export interface GatePod {
  on: number;
  r: number;
  dy: number;
  roll: number;
  lean: number;
}
export interface GateLook {
  label: string;
  /** The solid parts: this plan, once for each place. Nobody goes in, so it has no berths. */
  plan: StationPlan;
  parts: readonly { at: StationPoint; heading: number }[];
  /** Drawn instead of the walls and roofs of the plan, which then only keeps ships and people out. */
  pods?: readonly GatePod[];
  /** The circle of the pods leans back by so many degrees, so that a pilot, who looks straight down, sees it
   * open. 0: it stands upright. Ships fly through its middle either way. */
  leanDeg?: number;
  /** Whose colours a new gate of this look wears. */
  factionId?: string;
  /** Piece of the station kit under each lamp. */
  lampPiece?: string;
  /** Ships come out of the middle of the light, and are in their half of the way after so many metres. */
  middleM?: number;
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
     * other way, and the first one opens. `storm`: lightning from the generators into the middle. */
    kind: "curtain" | "rings" | "storm";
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
  /** It lets go of a ship askew: metres a second aside, and radians a second of spin. */
  rough?: { asideMs: number; spin: number };
  /** Credits for one ship by its size. */
  fares: GateFares;
}
export type GateFares = Readonly<Record<BlueprintSizeClassId, number>>;
/** Owner, 24 December 2026: 0, 100 and 300 to start with, and wild gates cost nothing. */
export const WATCH_FARES: GateFares = { XS: 0, S: 0, M: 100, L: 300, XL: 300 };
/** What a ship of this size pays now. */
export const gateFareNow = (fares: GateFares, size: keyof GateFares) =>
  sumNow("sum:gate-fare", fares[size]);

const HALVES = halves as unknown as StationPlan,
  RING_LINE = ring as unknown as StationPlan,
  WILD_SIDE = wild as unknown as StationPlan;
/** One of the two generators beside the way of a wild gate, 23 m wide. Leaning, it is this much deeper. */
function wildSide(deeperM: number): StationPlan {
  const depth = 10 + deeperM,
    rect: [number, number, number, number] = [0, 0, 23, depth];
  return {
    ...WILD_SIDE,
    // Another shape is another revision: a gate that stands somewhere keeps to what it was built from.
    revision: WILD_SIDE.revision + deeperM,
    wings: WILD_SIDE.wings.map((w) => ({
      ...w,
      origin: [w.origin[0], -depth / 2] as StationPoint,
      bounds: rect,
    })),
    rooms: WILD_SIDE.rooms.map((room) => ({ ...room, rect })),
  };
}
const lampRow = [0, 1, 2, 3, 4].map((i): StationPoint => [
    -26 - i,
    -(30 + i * 13),
  ]),
  ringLamps = [0, 1, 2, 3].map((i): StationPoint => [-26, -(108 + i * 14)]);

const BEACON = "roof.equip.beacon.xxl",
  PYLON = "platform.pylon.roof";

/** How far the circle of a wild gate leans back. The owner chose between 45 and 0, which is upright. This is
 * the one number to change; gates that stand already must then be taken away and placed again. */
const WILD_LEAN_DEG = 45;
/** Five loose generators in a circle, made of scrap by raiders. The ship flies through the middle.
 * Look approved by the owner on 25 December 2026. */
export function wildGate(leanDeg: number): GateLook {
  // 1 at 45 degrees.
  const lean = Math.sin((leanDeg * Math.PI) / 180) * Math.SQRT2;
  return {
    label: "Wild gate",
    plan: wildSide(Math.round(10 * lean)),
    // Round the two generators that hang beside the way; the others are far above and below the ships.
    parts: [
      { at: [0, -4 + 3 * lean], heading: 0 },
      { at: [-0.2, -0.6 + 3.6 * lean], heading: Math.PI },
    ],
    pods: [
      { on: 94, r: 37, dy: 2, roll: 8, lean: 5 },
      { on: 9, r: 37, dy: -2, roll: -10, lean: -6 },
      { on: 170, r: 38, dy: 1.5, roll: 12, lean: 7 },
      { on: -60, r: 35, dy: -1.5, roll: -7, lean: 8 },
      { on: -128, r: 37.5, dy: 2.5, roll: 14, lean: -7 },
    ],
    leanDeg,
    factionId: "riftjack",
    roofs: [],
    lampPiece: "dock.buoy",
    mouthM: 24,
    middleM: 36,
    startM: 12,
    light: {
      kind: "storm",
      sky: "red",
      atM: 0,
      pullS: 1,
      deepM: 8,
      charging: "#ff7c3f",
      open: "#ff7c3f",
    },
    lamps: [
      [-27, -46],
      [-28, -62],
      [-29, -78],
    ],
    posts: [
      [-31, -94],
      [-31, 60],
    ],
    waitM: 62,
    outM: 74,
    reachM: 110,
    bowDeg: 30,
    speedMs: 20,
    rough: { asideMs: 6, spin: 0.6 },
    fares: { XS: 0, S: 0, M: 0, L: 0, XL: 0 },
  };
}

export const GATE_LOOKS: Readonly<Record<string, GateLook>> = {
  /** Two halves with light between them: the small local gate. */
  halves: {
    label: "Two halves",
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
    label: "Ring accelerator",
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
        // Keep the long cooling fins parallel to the side of the ring.
        turns: 0,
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
  wild: wildGate(WILD_LEAN_DEG),
};
export const gateLook = (id: string | undefined): GateLook | undefined =>
  id !== undefined && Object.hasOwn(GATE_LOOKS, id)
    ? GATE_LOOKS[id]
    : undefined;
/** The look whose solid parts are this plan. */
export const gateLookOfPlan = (planId: string): GateLook | undefined =>
  Object.values(GATE_LOOKS).find(({ plan }) => plan.id === planId);
/** Plans that only keep ships and people out: something else is drawn there. */
export const UNDRAWN_PLANS: ReadonlySet<string> = new Set(
  Object.values(GATE_LOOKS).flatMap(({ plan, pods }) =>
    pods ? [plan.id] : [],
  ),
);
