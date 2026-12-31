/**
 * One function for each kind of station piece: plain boxes of the right size,
 * for the station kit to replace one by one (`createStationPieces(overrides)`).
 *
 * Every piece is drawn in its own metres, Z up, floor at 0:
 * - floors and roofs lie in 0..w, 0..d;
 * - a wall face starts at the origin and runs along +X. Y = 0 is the middle of
 *   the wall and the room is at +Y, so a wall has one face from each room;
 * - an opening is centred on the origin and runs along X, the room at +Y;
 * - a fixture is centred on the origin; its front is at -Y.
 */
import type {
  StationDoorKind,
  StationLinkKind,
  StationRect,
  StationPlan,
} from "@sidereal/content/station-plan";
import type {
  StationFurnishRow,
  StationOutsideRow,
} from "@sidereal/content/station-furnish";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import type { LandingFloor } from "../station-kit/hangar-floor";
import type { StationSink } from "./geometry";
import type { StationFront } from "./facades";
import type { StationRoomStyle } from "./layout";

export const STATION_CUT_M = 1.1;
export const STATION_WALL_FACE_M = 0.125;
const FACE = STATION_WALL_FACE_M;

/** Height of the free opening of each door kind. */
export const STATION_OPENING_HEIGHT_M: Record<
  StationDoorKind | "joint" | "berth",
  number
> = {
  arch: 3.3,
  window: 3.2,
  counter: 3,
  glass: 2.6,
  sliding: 2.6,
  staff: 2.4,
  cargo: 3.4,
  blast: 3,
  airlock: 2.6,
  joint: 3.4,
  berth: 2.6,
};

/** Picks one of several looks; the plain boxes do without. */
export interface StationLookSpec {
  seed?: number;
  style?: StationRoomStyle;
  /** Who runs the room, when it is not the faction of the station. */
  factionId?: string;
}
export interface StationWallSpec extends StationLookSpec {
  length: number;
  /** So many metres of plates fill it, when they give more than usual. */
  metres?: number;
  height: number;
  /** The near side of the camera: only the lowest 1.1 m stands. */
  low: boolean;
  outer: boolean;
  /** Spans along the wall with a room code or a screen: flat plates only. */
  plain?: readonly (readonly [number, number])[];
  /** Spans with furniture that stands or hangs right before the wall. */
  behind?: readonly (readonly [number, number])[];
  /** The wall of the plan, before posts and frames took something away. */
  planned?: Pick<StationWallSpec, "length" | "plain" | "behind">;
  /** Seen only from another room or far away: use lighter kit LOD. */
  far?: boolean;
}
export interface StationOpeningSpec {
  width: number;
  height: number;
  /** Full height of the wall around it. */
  wallHeight: number;
  kind: StationDoorKind | "joint" | "berth";
  low: boolean;
  /** Its frame runs into a wider one and goes under it. */
  under?: boolean;
  /** Seen only from another room or far away: use lighter kit LOD. */
  far?: boolean;
}
export interface StationFixtureSpec {
  id: string;
  kind: string;
  /** Width, depth and height, metres. */
  size: [number, number, number];
  /** Of the plan: what a crate holds, what a cover is made of. */
  group?: string;
  material?: string;
  /** Seen from another room or from far: the simple version. */
  far?: boolean;
  /** Its lamps are drawn apart, because they show something live. */
  ownLamps?: boolean;
}
export interface StationCargoBaySpec {
  /** Metres of the wall that the bay opens in. */
  length: number;
  /** Metres from the wall line to the back wall. */
  depth: number;
  /** Metres along the wall of each tractor beam, from the plan. */
  beams: readonly number[];
  /** Where crates land: x0, y0, x1, y1 in the frame of the wall. */
  landing: readonly [number, number, number, number];
  /** `floor` is always seen; `frame` goes when the camera looks over the wall. */
  part: "floor" | "frame";
  /** The see-through field of the mouth, for the clear material. */
  clear?: boolean;
}
export type StationPiece<Spec> = (sink: StationSink, spec: Spec) => void;

export interface StationFloorSpec extends StationLookSpec {
  mark?: import("./floor-contact").MarkFloor;
  w: number;
  d: number;
  bay: boolean;
  /** Metres of its edges with a wall on them, or with a door. Side 0 is y = 0,
   * then x = w, y = d and x = 0; each runs with the floor to its left. */
  walls?: readonly {
    side: 0 | 1 | 2 | 3;
    from: number;
    to: number;
    door?: boolean;
  }[];
  /** A street or a hall that many rooms open to. */
  street?: boolean;
  /** The opening over a landing pad, x0, y0, x1, y1: nothing lies there. */
  hole?: readonly [number, number, number, number];
  /** Divided by channels for cables, when it is large enough. */
  hall?: boolean;
  /** Where the plate of a landing pad comes down in its hangar. */
  landing?: LandingFloor;
  /** Seen only from another room or far away: use lighter kit LOD. */
  far?: boolean;
}
const floor: StationPiece<StationFloorSpec> = (sink, { w, d, bay }) => {
  sink.plate(
    "dark",
    [
      [0, 0],
      [w, 0],
      [w, d],
      [0, d],
    ],
    -0.02,
  );
  const size = bay ? 6 : 4;
  for (let x = 0, i = 0; x < w; x += size, i++)
    for (let y = 0, j = 0; y < d; y += size, j++) {
      const x1 = Math.min(w, x + size) - 0.03,
        y1 = Math.min(d, y + size) - 0.03;
      sink.plate(
        "metal",
        [
          [x + 0.03, y + 0.03],
          [x1, y + 0.03],
          [x1, y1],
          [x + 0.03, y1],
        ],
        0,
        bay ? 0.62 : (i + j) % 2 ? 0.74 : 0.84,
      );
    }
};
/** A long grate beside a walkway. Not in the plan yet; the kit places it. */
const floorGrate: StationPiece<{ w: number; d: number }> = (sink, { w, d }) => {
  sink.box("dark", [0, 0, -0.02], [w, d, 0.004], { skip: "d" });
  for (let x = 0.08; x < w; x += 0.25)
    sink.box("metal", [x, 0.05, 0], [x + 0.08, d - 0.05, 0.012], { skip: "d" });
};
const wall: StationPiece<StationWallSpec> = (
  sink,
  { length, height, low, outer },
) => {
  const top = low ? STATION_CUT_M : height;
  sink.box("secondary", [0, 0, 0], [length, FACE, Math.min(top, 1)], {
    skip: "d",
  });
  if (!low) {
    sink.box("primary", [0, 0, 1], [length, FACE - 0.02, height - 0.5], {
      skip: "ud",
      shade: outer ? 0.86 : 1,
    });
    sink.box("accent", [0, FACE - 0.02, 1.02], [length, FACE, 1.1]);
    sink.box("secondary", [0, 0, height - 0.5], [length, FACE, height], {
      skip: "",
    });
  } else sink.box("metal", [0, 0, 1], [length, FACE, top], { skip: "d" });
};
export interface StationPostSpec {
  height: number;
  low: boolean;
  /** Between the two walls that it joins, radians; a right angle when not given. */
  angle?: number;
  far?: boolean;
}
/** Closes the corner of a room and carries its lamp bar. */
const wallPost: StationPiece<StationPostSpec> = (sink, { height, low }) => {
  const top = low ? STATION_CUT_M + 0.02 : height;
  sink.box("secondary", [-0.05, -0.05, 0], [0.3, 0.3, top], { skip: "d" });
  if (!low) sink.box("emit_b", [0.3, 0.1, 1.2], [0.32, 0.16, height - 0.7]);
};
/** Inside of an outer wall of glass: sill, ribs and header. `pane` fills it. */
const windowWall: StationPiece<StationWallSpec> = (
  sink,
  { length, height, low },
) => {
  sink.box("secondary", [0, 0, 0], [length, FACE, 0.9], { skip: "d" });
  sink.box("trim", [0, -0.02, 0.9], [length, FACE + 0.1, 0.95]);
  if (!low)
    sink.box("secondary", [0, 0, height - 0.5], [length, FACE, height], {
      skip: "",
    });
  const bays = Math.max(1, Math.round(length / 4));
  for (let i = 0; i <= bays; i++)
    windowRib(
      sink.at(Math.min(length - 0.15, Math.max(0.15, (i * length) / bays)), 0),
      { height, low },
    );
};
/** Leaning rib between two outer windows. */
const windowRib: StationPiece<{
  height: number;
  low: boolean;
  far?: boolean;
}> = (sink, { height, low }) =>
  sink.box(
    "secondary",
    [-0.15, 0, 0],
    [0.15, low ? 0.4 : 0.3, low ? STATION_CUT_M : height],
    {
      skip: "d",
    },
  );
const FRAME_LAP_M = 0.25;
/** Frame, jamb lamps and the wall above an opening; windows also get a sill. */
const opening: StationPiece<StationOpeningSpec> = (
  sink,
  { width, height, wallHeight, kind, low },
) => {
  const half = width / 2,
    top = low ? STATION_CUT_M + 0.02 : height;
  const framed = kind !== "window" && kind !== "joint";
  if (kind === "window") {
    sink.box("secondary", [-half, 0, 0], [half, FACE, 1], { skip: "d" });
    sink.box("trim", [-half, -0.02, 1], [half, FACE + 0.1, 1.05]);
  }
  if (kind === "joint") {
    // A collar all round hides the seam between two wings.
    sink.box("secondary", [-half - 0.5, -0.4, 0], [-half, 0.4, top]);
    sink.box("secondary", [half, -0.4, 0], [half + 0.5, 0.4, top]);
  }
  for (const side of [-1, 1]) {
    // Its frame laps over the wall beside it, which stops there.
    const inner = side * (half + (framed ? FRAME_LAP_M : 0)),
      outer = side * (half - 0.14);
    sink.box(
      "secondary",
      [Math.min(inner, outer), 0, 0],
      [Math.max(inner, outer), FACE + 0.05, top],
      { skip: "d" },
    );
    if (!low && kind !== "window") {
      const lamp = side * (half - 0.07);
      sink.box(
        kind === "blast" || kind === "airlock" ? "emit_b" : "emit_a",
        [lamp - 0.025, FACE + 0.05, 0.3],
        [lamp + 0.025, FACE + 0.07, height - 0.1],
        { skip: "b" },
      );
    }
  }
  if (!low) {
    sink.box(
      "secondary",
      [-half, 0, height],
      [half, FACE + 0.05, height + 0.2],
    );
    sink.box(
      "primary",
      [-half, 0, height + 0.2],
      [half, FACE - 0.02, wallHeight],
    );
  }
};
/** Board for a printed name over an opening; the words belong to the signs. */
const nameHeader: StationPiece<{ width: number; height: number }> = (
  sink,
  { width, height },
) =>
  sink.box(
    "dark",
    [-width / 2, FACE + 0.05, height + 0.02],
    [width / 2, FACE + 0.13, height + 0.5],
  );
/** The serving desk in a counter front. The middle stays open to walk through. */
const counter: StationPiece<{
  width: number;
  /** A second one in the same place, a little smaller. */
  inner?: boolean;
}> = (sink, { width }) => {
  for (const side of [-1, 1]) {
    const from = side * (width / 2 - 0.14),
      to = side * 0.9;
    if (width > 2.6)
      sink.box(
        "accent",
        [Math.min(from, to), 0, 0],
        [Math.max(from, to), FACE + 0.02, 1],
      );
  }
};
/** Glass in a window, drawn with the clear material. */
const pane: StationPiece<{
  width: number;
  from: number;
  to: number;
  metres?: number;
}> = (sink, { width, from, to }) =>
  sink.box("glass", [-width / 2, 0, from], [width / 2, 0.03, to], {
    skip: "ud",
  });
/** One leaf of a door, closed: 0..width along X, the frame's middle at Y = 0. */
const doorLeaf: StationPiece<{
  width: number;
  height: number;
  kind: StationDoorKind | "berth";
}> = (sink, { width, height, kind }) => {
  const heavy = kind === "cargo" || kind === "blast" || kind === "berth",
    t = heavy ? 0.08 : 0.05;
  sink.box(
    kind === "glass" ? "trim" : "primary",
    [0.01, -t, 0],
    [width - 0.01, t, height],
    {
      shade: heavy ? 0.6 : 0.85,
    },
  );
  for (const y of [-t - 0.01, t])
    sink.box("accent", [0.1, y, 1], [width - 0.1, y + 0.01, 1.12]);
  sink.box(
    "dark",
    [width - 0.07, -t - 0.012, 0],
    [width - 0.012, t + 0.012, height],
  );
};
/** `clear`: only the glass between its posts (#3338). */
const railing: StationPiece<{ length: number; clear?: boolean }> = (
  sink,
  { length, clear },
) => {
  if (clear) return;
  sink.box("secondary", [0, -0.04, 1.02], [length, 0.04, 1.1]);
  sink.box("emit_a", [0, 0.04, 0.02], [length, 0.055, 0.05]);
  const posts = Math.max(1, Math.round(length / 2));
  for (let i = 0; i <= posts; i++) {
    const x = Math.min(length - 0.04, Math.max(0.04, (i * length) / posts));
    sink.box("metal", [x - 0.03, -0.03, 0], [x + 0.03, 0.03, 1.02], {
      skip: "ud",
    });
  }
  sink.box("trim", [0, -0.015, 0.5], [length, 0.015, 0.54]);
};
/** The cut side of the deck around a void, seen from above. */
const voidEdge: StationPiece<{ length: number }> = (sink, { length }) => {
  sink.box("dark", [0, -0.3, -0.9], [length, 0.1, 0]);
  sink.box("accent", [0, 0.1, -0.3], [length, 0.12, -0.12]);
};
/** The force curtain of an open bay, drawn with the clear material. */
const curtain: StationPiece<{ length: number; height: number }> = (
  sink,
  { length, height },
) => sink.box("emit_a", [0, 0, 0.05], [length, 0.02, height], { skip: "ud" });
/** The lit threshold under a curtain. */
const bayMouth: StationPiece<{ length: number }> = (sink, { length }) => {
  sink.box("emit_b", [0, 0.02, 0], [length, 0.12, 0.02]);
  sink.box("secondary", [0, 0.2, 0], [length, 0.5, 0.03]);
};
/** The mouth of a large cargo bay: threshold, landing zone, frame and beams. */
const cargoBay: StationPiece<StationCargoBaySpec> = (
  sink,
  { length, beams, landing: [x0, y0, x1, y1], part, clear },
) => {
  if (clear) {
    if (part === "frame") curtain(sink, { length, height: 4 });
  } else if (part === "floor") {
    bayMouth(sink, { length });
    sink.box("accent", [x0, y0, 0], [x1, y1, 0.02], { skip: "d", shade: 0.4 });
  } else {
    for (const x of [0, length - 3])
      sink.box("secondary", [x, -2, 0], [x + 3, 0, 5]);
    sink.box("secondary", [0, -1.5, 5], [length, 0, 6]);
    for (const x of beams)
      sink.box("dark", [x - 0.6, -1.5, 3], [x + 0.6, 0, 5]);
  }
};

export interface StationLinkSpec {
  w: number;
  d: number;
  from: number;
  to: number;
  at: number;
  /** Which one it is, for pieces that draw its real doors and steps. */
  of: {
    plan: StationPlan;
    id: string;
    deck: number;
    /** Its walls: a shaft in a corner of a room needs no panes along them. */
    station?: CompiledStation;
  };
}
const link: Record<StationLinkKind, StationPiece<StationLinkSpec>> = {
  // `from` and `to` are the floors it joins, `at` the deck being drawn.
  stair(sink, { w, d, from, to, at }) {
    const along = d >= w,
      run = along ? d : w,
      steps = 14,
      up = to > at ? to - at : 0,
      down = from < at ? at - from : 0;
    if (up)
      for (let i = 0; i < steps; i++) {
        const a = (i * run) / steps,
          b = ((i + 1) * run) / steps,
          z = ((i + 1) * up) / steps;
        if (along) sink.box("metal", [0, a, z - 0.35], [w, b, z]);
        else sink.box("metal", [a, 0, z - 0.35], [b, d, z]);
      }
    else if (down) sink.box("dark", [0, 0, -0.01], [w, d, 0.01], { skip: "d" });
  },
  lift(sink, { w, d }) {
    sink.box("metal", [0, 0, 0], [w, d, 0.05], { shade: 0.9, skip: "d" });
    for (const [x, y] of [
      [0, 0],
      [w - 0.2, 0],
      [0, d - 0.2],
      [w - 0.2, d - 0.2],
    ] as const)
      sink.box("secondary", [x, y, 0], [x + 0.2, y + 0.2, 1.1], { skip: "d" });
    sink.box(
      "emit_a",
      [w / 2 - 0.4, d / 2 - 0.4, 0.05],
      [w / 2 + 0.4, d / 2 + 0.4, 0.06],
    );
  },
  "goods-lift": (sink, spec) => link.lift(sink, spec),
  hoist: (sink, spec) => link.lift(sink, spec),
};

const box: StationPiece<StationFixtureSpec> = (sink, { size: [w, d, h] }) =>
  sink.box("trim", [-w / 2, -d / 2, 0], [w / 2, d / 2, h], { skip: "d" });
const fixture: Record<string, StationPiece<StationFixtureSpec>> = {
  "kiosk-shop"(sink, { size: [w, d, h] }) {
    sink.box("secondary", [-w / 2, -d / 2, 0], [w / 2, d / 2, 1], {
      skip: "d",
    });
    sink.box("accent", [-w / 2, -d / 2 - 0.02, 0.8], [w / 2, -d / 2, 0.95]);
    for (const x of [-w / 2, w / 2 - 0.12])
      // Up to the roof, not through it: faces in one plane flicker.
      sink.box("metal", [x, d / 2 - 0.12, 1], [x + 0.12, d / 2, h - 0.2], {
        skip: "du",
      });
    sink.box(
      "primary",
      [-w / 2 - 0.1, -d / 2 - 0.3, h - 0.2],
      [w / 2 + 0.1, d / 2, h],
    );
    sink.box(
      "emit_a",
      [-w / 2, -d / 2 - 0.31, h - 0.16],
      [w / 2, -d / 2 - 0.3, h - 0.04],
    );
  },
  "map-kiosk"(sink, { size: [w, d, h] }) {
    sink.box("secondary", [-w / 2, -d / 2, 0], [w / 2, d / 2, h], {
      skip: "d",
    });
    sink.box(
      "emit_a",
      [-w / 2 + 0.08, -d / 2 - 0.02, 1],
      [w / 2 - 0.08, -d / 2, h - 0.15],
    );
  },
  /** Its round planter. The furniture brings the tree itself. */
  tree(sink, { size: [w] }) {
    sink.drum("secondary", [0, 0, 0], w / 2, 0.45, { sides: 48 });
    sink.drum("dark", [0, 0, 0.45], w / 2 - 0.35, 0.02, { sides: 48 });
  },
  // Drawn whole by station-signs: the frame, the board and the tubes.
  "sign-hanging"() {},
  neon() {},
  "berth-board"() {},
  "supply-board"() {},
  "drill-panel"() {},
  "damage-board"() {},
  "route-map"() {},
  "drone-pad"(sink, { size: [w, d] }) {
    const r = Math.max(w, d, 2) / 2;
    sink.drum("secondary", [0, 0, 0], r, 0.03, { sides: 24 });
    sink.drum("emit_a", [0, 0, 0.03], r * 0.85, 0.01, { sides: 24 });
    sink.drum("metal", [0, 0, 0.04], r * 0.8, 0.01, { sides: 24 });
  },
  "drone-dock"(sink, { size: [w, d, h] }) {
    sink.box("secondary", [-w / 2, -d / 2, 0], [w / 2, d / 2, 0.3], {
      skip: "d",
    });
    sink.box("primary", [-w / 2, d / 2 - 0.3, 0.3], [w / 2, d / 2, h]);
    sink.box(
      "emit_a",
      [-w / 2, d / 2 - 0.31, h - 0.2],
      [w / 2, d / 2 - 0.3, h - 0.1],
    );
  },
  platform(sink, { size: [w, d, h] }) {
    sink.box("metal", [-w / 2, -d / 2, 0], [w / 2, d / 2, h], { skip: "d" });
    // Grey, like the covers: in the arena red only ever means danger.
    sink.box("trim", [-w / 2, -d / 2, h], [w / 2, d / 2, h + 0.02], {
      shade: 0.7,
    });
  },
  cover(sink, { size: [w, d, h] }) {
    sink.box("primary", [-w / 2, -d / 2, 0], [w / 2, d / 2, h - 0.12], {
      skip: "ud",
      shade: 0.8,
    });
    sink.box("trim", [-w / 2, -d / 2, h - 0.12], [w / 2, d / 2, h]);
  },
  "armoury-crate"(sink, { size: [w, d, h] }) {
    sink.box("secondary", [-w / 2, -d / 2, 0], [w / 2, d / 2, h - 0.2], {
      skip: "ud",
    });
    sink.box("primary", [-w / 2, -d / 2, h - 0.2], [w / 2, d / 2, h]);
    sink.box(
      "emit_b",
      [-0.15, -d / 2 - 0.01, h - 0.35],
      [0.15, -d / 2, h - 0.25],
    );
  },
  "tree-planter"(sink, { size: [w, , h] }) {
    sink.drum("secondary", [0, 0, 0], w / 2, 0.6, { sides: 20 });
    sink.drum("dark", [0, 0, 0.6], w / 2 - 0.25, 0.01, { sides: 20 });
    sink.drum("trim", [0, 0, 0.6], 0.14, h * 0.5, { sides: 8 });
    sink.drum("accent", [0, 0, h * 0.5], w * 0.32, h * 0.5, {
      sides: 10,
      topRadius: 0.2,
    });
  },
  // Two pillars to walk between.
  "scanner-gate"(sink, { size: [w, d, h] }) {
    for (const x of [-w / 2, w / 2 - 0.25])
      sink.box("primary", [x, -d / 2, 0], [x + 0.25, d / 2, h], { skip: "d" });
    sink.box("secondary", [-w / 2, -d / 2, h - 0.25], [w / 2, d / 2, h]);
    sink.box(
      "emit_a",
      [-w / 2 + 0.25, -d / 2 - 0.01, h - 0.2],
      [w / 2 - 0.25, -d / 2, h - 0.08],
    );
  },
  "queue-post"(sink) {
    sink.drum("dark", [0, 0, 0], 0.18, 0.04);
    sink.drum("trim", [0, 0, 0.04], 0.04, 0.96, { sides: 8 });
  },
};

/** Outside only: gone as soon as the player is in the station. */
const roof: StationPiece<{
  w: number;
  d: number;
  room: string;
  bay: boolean;
  /** Where a name is painted, x0, y0, x1, y1: low and flat, no machines. */
  clear?: readonly StationRect[];
  /** Where something stands on the roof: bare deck. */
  taken?: readonly StationRect[];
  /** Where something lies on the plates of a hangar: no small parts there. */
  plain?: readonly StationRect[];
  /** Small parts on the plates too (`StationPlan.detailedOutside`). */
  busy?: boolean;
}> = (sink, { w, d, bay }) => {
  sink.box("metal", [0, 0, -0.6], [w, d, 0], { skip: "d", shade: 0.55 });
  const inset = Math.min(1, w / 8, d / 8);
  if (w > 5 && d > 5)
    sink.box("primary", [inset, inset, 0], [w - inset, d - inset, 0.3], {
      skip: "d",
      shade: bay ? 0.6 : 0.82,
    });
  if (bay)
    sink.box(
      "accent",
      [inset * 2, d / 2 - 0.6, 0.3],
      [w - inset * 2, d / 2 + 0.6, 0.34],
    );
};
/** Along each outer edge of a roof, the outside at -Y. */
const roofEdge: StationPiece<{ length: number }> = (sink, { length }) => {
  sink.box("secondary", [0, -0.3, -0.5], [length, 0.7, 0.45]);
  for (let x = 4; x < length - 2; x += 12)
    sink.box("emit_b", [x, -0.32, 0.1], [x + 1.2, -0.3, 0.25]);
};
/** Outer wall of one deck, the outside at -Y, floor at 0. */
const hull: StationPiece<
  {
    length: number;
    height: number;
    /** Two digits painted large on long walls. */
    /** Painted large on one panel; without it no panel is kept for it. */
    section?: string;
    /** Rooms open to the public behind it: lit windows. */
    glass?: boolean;
    /** Carries the long stripe that runs round the station. */
    stripe?: boolean;
  } & StationLookSpec
> = (sink, { length, height }) => {
  sink.box("primary", [0, -0.25, -0.6], [length, 0, height], {
    skip: "ud",
    shade: 0.75,
  });
  sink.box("secondary", [0, -0.35, 1.2], [length, -0.25, 1.9]);
  for (let x = 1; x + 1.4 < length; x += 4)
    sink.box("emit_b", [x, -0.37, 1.4], [x + 1.4, -0.35, 1.7], { skip: "b" });
};
/** Which part of a glass outer wall or roof is asked for. `glow` is the lit,
 * blurred pane most glass shows; `clear` is drawn see-through in its place when
 * the real room behind it is shown. */
export type StationGlassPart = "frame" | "glow" | "clear";
/** Outer wall of glass on one deck, the outside at -Y, floor at 0. */
const hullGlass: StationPiece<{
  length: number;
  height: number;
  /** Picks the look; the parts of one wall need the same. */
  seed?: number;
  part: StationGlassPart;
}> = (sink, { length, height, part }) => {
  if (part === "clear")
    return sink.box("glass", [0, -0.2, 0.9], [length, -0.17, height], {
      skip: "ud",
    });
  const bays = Math.max(1, Math.round(length / 4));
  if (part === "glow") {
    // A cheap picture of a room: bright low down, darker towards the ceiling.
    sink.box("emit_b_mid", [0, -0.2, 0.9], [length, -0.12, 2.2], {
      skip: "udb",
    });
    sink.box("emit_b_low", [0, -0.2, 2.2], [length, -0.12, height], {
      skip: "udb",
    });
    return;
  }
  sink.box("primary", [0, -0.25, -0.6], [length, 0, 0.9], {
    skip: "d",
    shade: 0.75,
  });
  sink.box("secondary", [0, -0.35, height], [length, 0, height + 0.02]);
  for (let i = 0; i <= bays; i++) {
    const x = Math.min(length - 0.12, Math.max(0.12, (i * length) / bays));
    sink.box("secondary", [x - 0.12, -0.42, 0], [x + 0.12, -0.17, height], {
      skip: "d",
    });
  }
};
/** Dome or skylight over 0..w, 0..d, its foot at the top of the roof. */
const roofGlass: StationPiece<{
  w: number;
  d: number;
  part: StationGlassPart;
}> = (sink, { w, d, part }) => {
  const rise = Math.min(w, d) * 0.12,
    inset = Math.min(w, d) * 0.22;
  if (part !== "frame") {
    const slot = part === "glow" ? "emit_b_low" : "glass";
    sink.plate(
      slot,
      [
        [inset, inset],
        [w - inset, inset],
        [w - inset, d - inset],
        [inset, d - inset],
      ],
      rise,
    );
    // Four sloped sides.
    const low = [
        [0, 0],
        [w, 0],
        [w, d],
        [0, d],
      ] as const,
      high = [
        [inset, inset],
        [w - inset, inset],
        [w - inset, d - inset],
        [inset, d - inset],
      ] as const;
    low.forEach(([ax, ay], i) => {
      const j = (i + 1) % 4,
        [bx, by] = low[j]!,
        [cx, cy] = high[j]!,
        [ex, ey] = high[i]!,
        along = Math.hypot(bx - ax, by - ay),
        out = [(by - ay) / along, -(bx - ax) / along] as const,
        n = Math.hypot(rise, inset),
        normal = [(out[0] * rise) / n, (out[1] * rise) / n, inset / n] as const;
      sink.mesh({
        slot,
        positions: [ax, ay, 0, bx, by, 0, cx, cy, rise, ex, ey, rise],
        normals: [...normal, ...normal, ...normal, ...normal],
        indices: [0, 1, 2, 0, 2, 3],
      });
    });
    return;
  }
  for (const [from, to] of [
    [
      [-0.5, -0.5],
      [w + 0.5, 0.1],
    ],
    [
      [-0.5, d - 0.1],
      [w + 0.5, d + 0.5],
    ],
    [
      [-0.5, 0.1],
      [0.1, d - 0.1],
    ],
    [
      [w - 0.1, 0.1],
      [w + 0.5, d - 0.1],
    ],
  ] as const)
    sink.box("secondary", [...from, -0.2], [...to, 0.5], { skip: "d" });
  // Ring around the flat top.
  for (const y of [inset, d - inset])
    sink.box(
      "metal",
      [inset, y - 0.2, rise - 0.1],
      [w - inset, y + 0.2, rise + 0.15],
    );
  for (const x of [inset, w - inset])
    sink.box(
      "metal",
      [x - 0.2, inset, rise - 0.1],
      [x + 0.2, d - inset, rise + 0.15],
    );
};

const plain = {
  floor,
  floorGrate,
  wall,
  wallPost,
  windowRib,
  windowWall,
  opening,
  nameHeader,
  counter,
  pane,
  doorLeaf,
  railing,
  voidEdge,
  curtain,
  bayMouth,
  cargoBay,
  roof,
  roofEdge,
  hull,
  hullGlass,
  roofGlass,
};
export type StationPieceSet = typeof plain & {
  link: typeof link;
  /** By fixture kind of the plan; `box` stands in for a kind without one. */
  fixture: typeof fixture;
  box: typeof box;
  /** All loose furniture of a room at once. Both sinks stand at the origin of
   * the room's wing, not of the room. */
  dress?: (
    solid: StationSink,
    clear: StationSink,
    /** `free`: nothing stands on it yet, so its lamps are out. */
    spec: {
      row: StationFurnishRow;
      far?: boolean;
      free?: boolean;
      underGuide?: boolean;
    },
  ) => void;
  /** What stands round a station outside, in the frame of the station. */
  scenery?: (sink: StationSink, row: StationOutsideRow, far?: boolean) => void;
  /** The place where the plate with a ship comes down, by itself: rooms with a worn floor have it too. */
  landing?: (
    sink: StationSink,
    spec: {
      landing: NonNullable<StationFloorSpec["landing"]>;
      far?: boolean;
    },
  ) => Generator<void, void>;
  /** Walls and floors of rooms that nobody looks after (`StationRoom.mood`). */
  worn?: {
    /** Its pieces have come; until then such a room has clean walls. */
    ready: () => boolean;
    wall: StationPiece<{
      length: number;
      metres?: number;
      low: boolean;
      rock: boolean;
      /** Where the plan stands its ribs, metres from the start; without it they are spaced evenly. */
      ribs?: readonly number[];
      seed: number;
      far?: boolean;
    }>;
    floor: StationPiece<{
      w: number;
      d: number;
      /** Only gratings: one looks through them. */
      grate: boolean;
      /** Left free for `landing`. */
      landing?: StationFloorSpec["landing"];
      seed: number;
      far?: boolean;
    }>;
  };
  /** The same floor in runs small enough to pause between frames. */
  floorSteps?: (
    sink: StationSink,
    spec: StationFloorSpec,
  ) => Generator<void, void>;
  /** The same wall in runs small enough to pause between frames. */
  wallSteps?: (
    sink: StationSink,
    spec: StationWallSpec,
  ) => Generator<void, void>;
  /** A whole outside front with the corner at its end. Without it every wall is
   * drawn by itself with `hull` and `hullGlass`. */
  frontSteps?: (
    ...args: Parameters<NonNullable<StationPieceSet["front"]>>
  ) => Generator<void, void>;
  front?: (
    sink: StationSink,
    spec: {
      front: StationFront;
      /** `beam`: only what crosses the mouth of a bay, over the ships. */
      part: StationGlassPart | "beam";
      /** Draws only what lies behind the glass of these rooms, and the beams over
       * their mouths. */
      room?: (id: string | undefined) => boolean;
    },
  ) => void;
  /** A shield pylon on a platform of its own: its deck at the origin, the hull
   * that far away at +Y. */
  pylon?: (sink: StationSink, spec: { armM: number }) => void;
  /** The same platform, larger and bare: guns stand on it. */
  gunPlatform?: (sink: StationSink, spec: { armM: number }) => void;
  /** Installed on the roof, its middle at the origin. */
  roofItem?: (
    sink: StationSink,
    spec: { /** Ship component catalogue id. */ component: string },
  ) => void;
};
export const createStationPieces = (
  kit: Partial<StationPieceSet> = {},
): StationPieceSet => ({
  ...plain,
  box,
  ...kit,
  link: { ...link, ...kit.link },
  fixture: { ...fixture, ...kit.fixture },
});
