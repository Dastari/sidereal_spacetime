/** Conveyor pieces on the 1 m factory grid (#469). Draft data for the local test
 * factory: nothing here is published or used by the live server.
 *
 * A piece is described in its own frame: metres, forward along +X, left along +Y,
 * Z up, origin at the centre of its entry cell on the belt surface. Turns are the
 * same counter-clockwise quarter turns used by `placedPort`. */
import type { Facility } from "./industry-core";

/** Belt surface above the deck. Equal to the solid ports of `machineLayout`. */
export const BELT_Z_M = 0.56;
/** Vertical distance between belt levels. Level 2 clears a walking crew member
 * underneath and still fits its load below the 2.8125 m ship deck ceiling. */
export const LEVEL_M = 0.9;
export const MAX_LEVEL = 3;
/** Frame depth below the belt surface and free height kept above it. */
export const BELT_UNDER_M = 0.2;
export const LOAD_CLEAR_M = 0.42;
export const BELT_HALF_WIDTH_M = 0.42;
/** Free height for people below a belt, for a 1.78 m character with a helmet. */
export const WALK_CLEAR_M = 2.1;
/** Longest run of raised belts without a support. */
export const MAX_SPAN = 4;

/** Every item sits in a slot. Straight belts have two per metre. */
export const SLOT_M = 0.5;
/** Largest item footprint: neighbouring slots never overlap. */
export const ITEM_MAX_M = 0.38;
export const TICK_MS = 50;
/** Ticks for one slot. `standard` is close to the station freight belt (1.2 m/s).
 * `fast` carries the 4 units a second assumed by `stepFactory`. */
export const BELT_SPEEDS = { standard: 8, fast: 5 } as const;
export type BeltSpeed = keyof typeof BELT_SPEEDS;

export const PIECE_KINDS = [
  "straight",
  "corner-left",
  "corner-right",
  "ramp-up",
  "ramp-down",
  "lift-up",
  "lift-down",
  "splitter",
  "merger",
  "sorter",
  "buffer",
] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];
/** Looks chosen from the surroundings of a straight piece. */
export const STRAIGHT_LOOKS = [
  "bridge",
  "feed-in",
  "feed-out",
  "end-stop",
] as const;
export type PieceLook = PieceKind | (typeof STRAIGHT_LOOKS)[number];
export const BUFFER_UNITS = 24;

export type Heading = 0 | 1 | 2 | 3;
export const HEADINGS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
export const turn = (heading: number, by: number) =>
  ((((heading + by) % 4) + 4) % 4) as Heading;

type PiecePort = {
  name: string;
  direction: "in" | "out";
  /** Cell offset along forward, level offset and outward heading. */
  cell: number;
  level: number;
  heading: Heading;
};
type Lane = { from: string; to: string; slots: readonly number[] };
export type PieceShape = {
  /** Cells along forward. */
  cells: number;
  /** Levels reserved in each cell. */
  levels: number;
  ports: readonly PiecePort[];
  slotAt: readonly number[];
  lanes: readonly Lane[];
};
const port = (
  name: string,
  direction: "in" | "out",
  heading: Heading,
  cell = 0,
  level = 0,
): PiecePort => ({ name, direction, heading, cell, level });
const IN = port("in", "in", 2);

const shapes = new Map<string, PieceShape>();
/** `rise` is the number of levels climbed by a lift. */
export function pieceShape(kind: PieceKind, rise = 1): PieceShape {
  const known = shapes.get(kind + rise);
  if (known) return known;
  const shape = buildShape(kind, rise);
  shapes.set(kind + rise, shape);
  return shape;
}
function buildShape(kind: PieceKind, rise: number): PieceShape {
  const two = (
    out: PiecePort,
    levels = 1,
    cells = 1,
    count = 2,
    entry = IN,
  ): PieceShape => {
    const slotAt = Array.from({ length: count }, (_, i) => (i + 0.5) / count);
    return {
      cells,
      levels,
      ports: [entry, out],
      slotAt,
      lanes: [{ from: "in", to: "out", slots: slotAt.map((_, i) => i) }],
    };
  };
  switch (kind) {
    case "straight":
    case "buffer":
      return two(port("out", "out", 0));
    case "corner-left":
      return two(port("out", "out", 1));
    case "corner-right":
      return two(port("out", "out", 3));
    case "ramp-up":
      return two(port("out", "out", 0, 1, 1), 2, 2, 4);
    case "ramp-down":
      return two(port("out", "out", 0, 1, 0), 2, 2, 4, {
        ...IN,
        level: 1,
      });
    case "lift-up":
      return two(port("out", "out", 0, 0, rise), rise + 1, 1, 2 + 2 * rise);
    case "lift-down":
      return two(port("out", "out", 0), rise + 1, 1, 2 + 2 * rise, {
        ...IN,
        level: rise,
      });
    case "merger":
      return {
        cells: 1,
        levels: 1,
        ports: [
          IN,
          port("in-left", "in", 1),
          port("in-right", "in", 3),
          port("out", "out", 0),
        ],
        slotAt: [0.25, 0.25, 0.25, 0.75],
        lanes: [
          { from: "in", to: "out", slots: [0, 3] },
          { from: "in-left", to: "out", slots: [1, 3] },
          { from: "in-right", to: "out", slots: [2, 3] },
        ],
      };
    case "splitter":
    case "sorter":
      return {
        cells: 1,
        levels: 1,
        ports: [
          IN,
          port("out", "out", 0),
          port("out-left", "out", 1),
          port("out-right", "out", 3),
        ],
        slotAt: [0.25, 0.75, 0.75, 0.75],
        lanes: [
          { from: "in", to: "out", slots: [0, 1] },
          { from: "in", to: "out-left", slots: [0, 2] },
          { from: "in", to: "out-right", slots: [0, 3] },
        ],
      };
  }
}

export type Pose = {
  x: number;
  y: number;
  z: number;
  /** Direction of travel in radians, and slope. */
  yaw: number;
  pitch: number;
};
/** Belt height over a ramp: a straight slope with short curved ends, so belts and
 * loads meet the level pieces without a kink. `t` runs 0..1 over two metres. */
export const RAMP_EASE = 0.16;
export function rampHeight(t: number): number {
  const slope = 1 / (1 - RAMP_EASE);
  const u = Math.min(Math.max(t, 0), 1);
  if (u < RAMP_EASE) return (slope * u * u) / (2 * RAMP_EASE);
  if (u > 1 - RAMP_EASE) return 1 - rampHeight(1 - u);
  return slope * (u - RAMP_EASE / 2);
}
function rampPitch(t: number) {
  const slope = 1 / (1 - RAMP_EASE);
  const edge = Math.min(t, 1 - t) / RAMP_EASE;
  return Math.atan((slope * Math.min(1, Math.max(0, edge)) * LEVEL_M) / 2);
}
/** Quarter turn joining straight ends. `radius` 0.5 fills a corner cell. */
function bend(u: number, side: number, radius: number): Pose {
  const lead = 0.5 - radius;
  // Slots stand at 0.25 and 0.75 of every lane, so travel between them is even.
  const arc = lead ? (u - 0.25) * 2 : u;
  if (lead && u < 0.25)
    return { x: -0.5 + (u / 0.25) * lead, y: 0, z: 0, yaw: 0, pitch: 0 };
  if (lead && u > 0.75)
    return {
      x: 0,
      y: side * (radius + ((u - 0.75) / 0.25) * lead),
      z: 0,
      yaw: (side * Math.PI) / 2,
      pitch: 0,
    };
  const a = (arc * Math.PI) / 2;
  return {
    x: -radius + radius * Math.sin(a),
    y: side * radius * (1 - Math.cos(a)),
    z: 0,
    yaw: side * a,
    pitch: 0,
  };
}
/** Centre of the load on a lane, `u` from 0 at the entry to 1 at the exit.
 * Below 0 and above 1 it continues straight, in metres, into the machine. */
export function lanePose(
  kind: PieceKind,
  lane: number,
  u: number,
  rise = 1,
): Pose {
  const shape = pieceShape(kind, rise);
  const flat = { y: 0, yaw: 0, pitch: 0 };
  if (u < 0 || u > 1) {
    const end = lanePose(kind, lane, u < 0 ? 0 : 1, rise);
    const over = u < 0 ? u : u - 1;
    return {
      ...end,
      x: end.x + Math.cos(end.yaw) * over,
      y: end.y + Math.sin(end.yaw) * over,
    };
  }
  switch (kind) {
    case "corner-left":
      return bend(u, 1, 0.5);
    case "corner-right":
      return bend(u, -1, 0.5);
    case "ramp-up":
      return {
        ...flat,
        x: -0.5 + 2 * u,
        z: LEVEL_M * rampHeight(u),
        pitch: rampPitch(u),
      };
    case "ramp-down":
      return {
        ...flat,
        x: -0.5 + 2 * u,
        z: LEVEL_M * rampHeight(1 - u),
        pitch: -rampPitch(u),
      };
    case "lift-up":
    case "lift-down": {
      const height = rise * LEVEL_M;
      const s = u * (1 + height);
      const climbed = Math.min(Math.max(s - 0.5, 0), height);
      return {
        ...flat,
        x: s < 0.5 ? s - 0.5 : s > 0.5 + height ? s - height - 0.5 : 0,
        z: kind === "lift-up" ? climbed : height - climbed,
      };
    }
    case "merger":
    case "splitter":
    case "sorter": {
      if (!lane) return { ...flat, x: u - 0.5, z: 0 };
      const side = lane === 1 ? 1 : -1;
      if (kind !== "merger") return bend(u, side, 0.25);
      // Reverse of a splitter lane: enter from the side, leave forward.
      const back = bend(1 - u, side, 0.25);
      return {
        ...flat,
        x: -back.x,
        y: back.y,
        z: 0,
        yaw: -back.yaw,
      };
    }
    default:
      if (!shape.lanes[lane]) throw Error("Unknown conveyor lane");
      return { ...flat, x: u - 0.5, z: 0 };
  }
}

/** Overall model height per facility, all sizes and themes, rounded up. Belts
 * may cross a machine only above this. Checked against the exports. */
export const MACHINE_HEIGHT_M: Record<Facility, number> = {
  extractor: 2.1,
  smelter: 1.8,
  chemical_refinery: 2.6,
  polymer_plant: 1.9,
  composite_fabricator: 1.5,
  advanced_alloy_forge: 2.5,
  biotech_vat: 1.8,
  capital_forge: 2.8,
  drydock: 3,
  fabricator_sm: 1.7,
  fabricator_md: 2.2,
  fabricator_lg: 2.6,
  recycler: 1.5,
};

/** Stock bin: 2 × 2 m, two lanes, feeds on the left and delivers on the right. */
export const STORE = { widthM: 2, depthM: 2, heightM: 1.6, lanes: 2 } as const;
/** Liquid tank: one cell, piped straight into the machine it stands behind. */
export const TANK = { heightM: 1.7, units: 4000 } as const;
/** Continuous electrical load of the drives, for later metering. */
export const PIECE_POWER_KW: Record<PieceKind, number> = {
  straight: 0.2,
  "corner-left": 0.25,
  "corner-right": 0.25,
  "ramp-up": 0.6,
  "ramp-down": 0.4,
  "lift-up": 1.2,
  "lift-down": 0.8,
  splitter: 0.4,
  merger: 0.4,
  sorter: 0.6,
  buffer: 0.5,
};
