import type {
  StationPoint,
  StationRect,
  StationSide,
} from "@sidereal/content/station-plan";
import {
  GATE_SIZE_M,
  type StationDoorway,
  type StationGate,
  type StationShaft,
  type StationStair,
} from "@sidereal/sim/station-ways";
import type { StationGateState } from "@sidereal/sim/station-checkpoint";
import { stationLinkOpening } from "@sidereal/content/station-plan";

/** Doors, stairs, lifts and scanner gates as plain boxes of the right size. One
 * function for each kind of piece: the station kit takes them over one by one.
 * Nothing here knows Babylon, live rows or the clock. */
export type WayTone =
  | "frame" // heavy portal and shaft posts
  | "panel" // leaves, cabin walls
  | "tread"
  | "rail"
  | "stripe" // safety paint
  | "glass"
  | "lamp" // calm light
  | "go"
  | "stop"
  | "scan";
export interface WayBox {
  /** Centre: wing metres, and metres above the floor the piece stands on. */
  at: [x: number, y: number, z: number];
  /** Full size along the wing's x, the wing's y and up. */
  size: [x: number, y: number, z: number];
  tone: WayTone;
  /** Radians the x axis (`x`) or y axis (`y`) of the box climbs. */
  climb?: { axis: "x" | "y"; angle: number };
}
export type DoorLamp = "ready" | "open" | "refused" | "locked";
/** Direction from the scene to the camera, in the wing. Sides that face it stay low. */
export type TowardsCamera = StationPoint;

/** Height of a portal without its header, and of the header above it. */
export const PORTAL_M = { clear: 2.6, header: 0.5, jamb: 0.5, deep: 0.5 };
/** What stays standing of a piece between the camera and the player. */
const LOW_M = 0.5;
const LEAF_DEEP_M = 0.14;

const wide = (way: Pick<StationDoorway, "door">) =>
  way.door.kind === "cargo" || way.door.kind === "blast";
const clearHeight = (way: Pick<StationDoorway, "door">) =>
  PORTAL_M.clear + (wide(way) ? 0.6 : 0);
/** Where the wall goes on above a portal, by kind of door. */
export const stationPortalTop = (kind: string) =>
  PORTAL_M.clear +
  PORTAL_M.header +
  (kind === "cargo" || kind === "blast" ? 0.6 : 0);

/** A box given along and across a line instead of in x and y. */
function lined(
  axis: 0 | 1,
  along: number,
  across: number,
  z: number,
  length: number,
  deep: number,
  high: number,
  tone: WayTone,
): WayBox {
  return axis === 0
    ? { at: [along, across, z], size: [length, deep, high], tone }
    : { at: [across, along, z], size: [deep, length, high], tone };
}

/** Where a name goes on a portal: the signs lane writes on it. */
export function stationPortalHeader(way: StationDoorway) {
  const along = way.axis,
    z = clearHeight(way) + PORTAL_M.header / 2;
  return {
    at: [(way.a[0] + way.b[0]) / 2, (way.a[1] + way.b[1]) / 2, z] as const,
    axis: along,
    width: way.b[along] - way.a[along],
    height: PORTAL_M.header,
    /** Metres from the middle of the wall to the face of the header. */
    face: PORTAL_M.deep / 2,
  };
}

/** The heavy frame around a doorway, with a lamp bar in both jambs. */
export function doorPortal(
  way: StationDoorway,
  lamp: DoorLamp,
  low = false,
): WayBox[] {
  const { axis } = way,
    line = way.a[1 - axis]!,
    from = way.a[axis],
    to = way.b[axis],
    high = low ? LOW_M : clearHeight(way) + PORTAL_M.header;
  const { jamb, deep, header } = PORTAL_M;
  const light: WayTone =
    lamp === "refused" || lamp === "locked"
      ? "stop"
      : lamp === "open"
        ? "go"
        : "lamp";
  const boxes: WayBox[] = [];
  for (const [end, out] of [
    [from, -1],
    [to, 1],
  ] as const) {
    boxes.push(
      lined(
        axis,
        end + (out * jamb) / 2,
        line,
        high / 2,
        jamb,
        deep,
        high,
        "frame",
      ),
    );
    const bar = Math.min(high - 0.1, clearHeight(way) - 0.5);
    for (const side of [-1, 1])
      boxes.push(
        lined(
          axis,
          end + out * 0.14,
          line + side * (deep / 2 + 0.012),
          0.05 + bar / 2,
          0.09,
          0.03,
          bar,
          light,
        ),
      );
  }
  // Safety paint in front of the leaves, where nobody should stand.
  const mid = (from + to) / 2;
  if (wide(way))
    for (const side of [-1, 1])
      boxes.push(
        lined(
          axis,
          mid,
          line + side * 0.75,
          0.012,
          to - from,
          0.14,
          0.02,
          "stripe",
        ),
      );
  boxes.push(lined(axis, mid, line, 0.008, to - from, 0.36, 0.016, "frame"));
  if (!low)
    boxes.push(
      lined(
        axis,
        mid,
        line,
        clearHeight(way) + header / 2,
        to - from,
        deep,
        header,
        "frame",
      ),
    );
  // A blast door has a button on both sides.
  if (way.timing.mode === "button")
    for (const side of [-1, 1])
      boxes.push(
        lined(
          axis,
          to + 0.95,
          line + side * 0.42,
          0.55,
          0.26,
          0.2,
          1.1,
          "frame",
        ),
        lined(
          axis,
          to + 0.95,
          line + side * 0.42,
          1.13,
          0.16,
          0.12,
          0.06,
          light,
        ),
      );
  return boxes;
}

/** Both leaves, `open` 0 to 1. They slide into the jambs. */
export function doorLeaves(
  way: StationDoorway,
  open: number,
  glazed: boolean,
  low = false,
): WayBox[] {
  if (open >= 1) return [];
  const { axis } = way,
    line = way.a[1 - axis]!,
    from = way.a[axis],
    to = way.b[axis],
    part = ((to - from) * (1 - open)) / 2,
    high = low ? LOW_M : clearHeight(way),
    deep = way.door.kind === "blast" ? 0.32 : LEAF_DEEP_M;
  return [
    [from, 1],
    [to, -1],
  ].flatMap(([end, into]) => {
    const mid = end! + (into! * part) / 2,
      edge = end! + into! * (part - 0.05);
    const boxes = [
      lined(
        axis,
        mid,
        line,
        high / 2,
        part,
        deep,
        high,
        glazed ? "glass" : "panel",
      ),
      lined(axis, edge, line, high / 2, 0.1, deep + 0.03, high, "frame"),
    ];
    if (glazed)
      boxes.push(
        lined(axis, mid, line, 0.09, part, deep + 0.02, 0.18, "frame"),
      );
    else
      boxes.push(
        lined(
          axis,
          mid,
          line,
          Math.min(high - 0.06, 1.05),
          part,
          deep + 0.02,
          0.12,
          wide(way) ? "stripe" : "frame",
        ),
      );
    return boxes;
  });
}

/** The glass sides of an airlock between its two doors. */
export function airlockSides(way: StationDoorway): WayBox[] {
  if (!way.chamber) return [];
  const [x0, y0, x1, y1] = way.chamber,
    across = way.axis === 0 ? 1 : 0,
    [from, to] = across ? [y0, y1] : [x0, x1],
    ends = across ? [x0, x1] : [y0, y1];
  return ends.flatMap((end) => [
    lined(across, (from + to) / 2, end, 1.3, to - from, 0.1, 2.6, "glass"),
    lined(across, (from + to) / 2, end, 0.09, to - from, 0.16, 0.18, "frame"),
    lined(across, (from + to) / 2, end, 2.6, to - from, 0.16, 0.12, "frame"),
  ]);
}

/** The four edges of a rectangle, each with the way out. */
export const sidesOf = ([x0, y0, x1, y1]: StationRect) =>
  [
    ["s", 0, y0, x0, x1, [0, -1]],
    ["n", 0, y1, x0, x1, [0, 1]],
    ["w", 1, x0, y0, y1, [-1, 0]],
    ["e", 1, x1, y0, y1, [1, 0]],
  ] as [StationSide, 0 | 1, number, number, number, StationPoint][];

/** A waist-high railing along a line. */
export function railing(
  axis: 0 | 1,
  line: number,
  from: number,
  to: number,
): WayBox[] {
  const length = to - from;
  if (length < 0.05) return [];
  const posts = Math.max(1, Math.round(length / 2));
  return [
    lined(axis, (from + to) / 2, line, 1.05, length, 0.09, 0.07, "rail"),
    lined(axis, (from + to) / 2, line, 0.55, length, 0.04, 0.85, "glass"),
    ...Array.from({ length: posts + 1 }, (_, i) =>
      lined(
        axis,
        from + (length * i) / posts,
        line,
        0.52,
        0.09,
        0.09,
        1.04,
        "rail",
      ),
    ),
  ];
}

/** Steps, landing and side rails, standing on the lower deck. The tops are those of
 * `stationStairTread`: the front edge of each lies on the slope a body walks on. */
export function stairSteps(stair: StationStair): WayBox[] {
  const [x0, y0, x1, y1] = stair.link.rect,
    up = stair.link.up!,
    along = up === "n" || up === "s" ? 1 : 0,
    sign = up === "n" || up === "e" ? 1 : -1,
    foot = { n: y0, e: x0, s: y1, w: x1 }[up],
    [side0, side1] = along ? [x0, x1] : [y0, y1],
    middle = (side0 + side1) / 2,
    broad = side1 - side0;
  const count = Math.ceil(stair.rise / 0.18),
    tread = stair.run / count,
    riser = stair.rise / count;
  const boxes: WayBox[] = [];
  for (let i = 1; i < count; i++) {
    const top = i * riser,
      thick = Math.min(top, riser + 0.06);
    boxes.push(
      lined(
        along,
        foot + sign * (i + 0.5) * tread,
        middle,
        top - thick / 2,
        tread + 0.02,
        broad - 0.16,
        thick,
        "tread",
      ),
    );
    if (i % 4 === 0)
      boxes.push(
        lined(
          along,
          foot + sign * (i + 0.12) * tread,
          middle,
          top + 0.004,
          0.05,
          broad - 0.3,
          0.02,
          "stripe",
        ),
      );
  }
  const length = Math.hypot(stair.run, stair.rise),
    angle = sign * Math.atan2(stair.rise, stair.run),
    mid = foot + (sign * stair.run) / 2;
  const slope = (
    line: number,
    z: number,
    deep: number,
    high: number,
    tone: WayTone,
  ) =>
    boxes.push({
      ...lined(along, mid, line, z, length, deep, high, tone),
      climb: { axis: along ? "y" : "x", angle },
    });
  for (const line of [side0 + 0.06, side1 - 0.06]) {
    slope(line, stair.rise / 2 - 0.12, 0.12, 0.34, "frame");
    slope(line, stair.rise / 2 + 1, 0.09, 0.07, "rail");
    slope(line, stair.rise / 2 + 0.52, 0.03, 0.78, "glass");
  }
  const top = { n: y1, e: x1, s: y0, w: x0 }[up],
    flat = Math.abs(top - foot) - stair.run;
  if (flat > 0.01)
    boxes.push(
      lined(
        along,
        top - (sign * flat) / 2,
        middle,
        stair.rise - 0.1,
        flat,
        broad,
        0.2,
        "tread",
      ),
    );
  return boxes;
}

/** Where the hole a stair leaves in the deck it arrives at needs a railing. */
export function stairWellRuns(
  stair: StationStair,
): [axis: 0 | 1, line: number, from: number, to: number][] {
  const open = stationLinkOpening(stair.link, stair.upper);
  return sidesOf(stair.link.rect)
    .flatMap(([side, axis, line, from, to]) =>
      side !== open?.side
        ? [[axis, line, from, to] as [0 | 1, number, number, number]]
        : [
            [axis, line, from, open.a[axis]] as [0 | 1, number, number, number],
            [axis, line, open.b[axis], to] as [0 | 1, number, number, number],
          ],
    )
    .filter(([, , from, to]) => to - from >= 0.05);
}
export const stairWell = (stair: StationStair): WayBox[] =>
  stairWellRuns(stair).flatMap((run) => railing(...run));

/** A stair or shaft of a storey whose room is not drawn, seen from the deck above
 * through the hole in its floor. */
export interface StationPits {
  stairs: StationStair[];
  shafts: StationShaft[];
}
const NEAR_CUT_M = 0.4;
/** Sides of a pit that the camera sees from inside, and what stands there: a wall,
 * or the way out at the foot of a stair. Under the top end of a stair are steps. */
export function pitSides(
  link: StationStair["link"],
  camera: TowardsCamera,
  stair?: StationStair,
) {
  const foot = stair && stationLinkOpening(link, stair.lower)?.side;
  return sidesOf(link.rect)
    .filter(
      ([side, , , , , normal]) =>
        !faces(normal, camera) && side !== stair?.link.up,
    )
    .map(([side, axis, line, from, to, normal]) => {
      // Next to an open near side a wall ends a little early: the floor above
      // hides that part, but past the edge of the deck one would see its end.
      const cut = (sign: number) =>
        faces(axis === 0 ? [sign, 0] : [0, sign], camera) ? NEAR_CUT_M : 0;
      return {
        axis,
        line,
        from: from + cut(-1),
        to: to - cut(1),
        normal,
        wayOut: side === foot,
      };
    });
}
/** The walls of a pit, plain. The way out at the foot of a stair stays open. */
export const pitWalls = (
  link: StationStair["link"],
  pitchM: number,
  camera: TowardsCamera,
  stair?: StationStair,
): WayBox[] =>
  pitSides(link, camera, stair).map(
    ({ axis, line, from, to, normal, wayOut }) => {
      const low = wayOut ? 3 : 0,
        high = pitchM - 0.04 - low;
      return lined(
        axis,
        (from + to) / 2,
        line + normal[axis ? 0 : 1]! * 0.05,
        low + high / 2,
        to - from,
        0.1,
        high,
        "frame",
      );
    },
  );

/** Does this side stand between the camera and what is behind it? */
export const faces = (normal: StationPoint, camera: TowardsCamera) =>
  normal[0] * camera[0] + normal[1] * camera[1] > 0.4;

/** One storey of a lift shaft: posts, glass, the landing door's frame and its button. */
export function liftLanding(
  shaft: StationShaft,
  deck: number,
  pitchM: number,
  camera: TowardsCamera,
  called: boolean,
): WayBox[] {
  const [x0, y0, x1, y1] = shaft.link.rect,
    goods = shaft.link.kind === "goods-lift",
    door = shaft.doors.get(deck),
    last = deck === shaft.spec.decks.at(-1),
    high = last ? 3.2 : pitchM - 0.02;
  if (shaft.link.kind === "hoist") return hoistPost(shaft, deck);
  const boxes: WayBox[] = [];
  for (const x of [x0 + 0.1, x1 - 0.1])
    for (const y of [y0 + 0.1, y1 - 0.1]) {
      const near =
        faces([x < (x0 + x1) / 2 ? -1 : 1, 0], camera) ||
        faces([0, y < (y0 + y1) / 2 ? -1 : 1], camera);
      const h = near ? LOW_M : high;
      boxes.push({ at: [x, y, h / 2], size: [0.26, 0.26, h], tone: "frame" });
    }
  for (const [side, axis, line, from, to, normal] of sidesOf(shaft.link.rect)) {
    const near = faces(normal, camera),
      wall = near ? 0.9 : high,
      tone: WayTone = goods ? "rail" : "glass";
    const pane = (a: number, b: number) => {
      if (b - a < 0.05) return;
      if (tone === "glass")
        boxes.push(
          lined(axis, (a + b) / 2, line, wall / 2, b - a, 0.06, wall, tone),
        );
      else
        for (let t = a + 0.2; t < b; t += 0.5)
          boxes.push(lined(axis, t, line, wall / 2, 0.07, 0.07, wall, tone));
      boxes.push(
        lined(axis, (a + b) / 2, line, 0.08, b - a, 0.14, 0.16, "frame"),
      );
    };
    if (door?.side !== side) {
      pane(from, to);
      continue;
    }
    pane(from, door.a[axis]);
    pane(door.b[axis], to);
    const head = near ? LOW_M : 2.5;
    for (const end of [door.a[axis] - 0.09, door.b[axis] + 0.09]) {
      boxes.push(lined(axis, end, line, head / 2, 0.18, 0.3, head, "frame"));
      boxes.push(
        lined(
          axis,
          end,
          line + 0.16 * (normal[axis ? 0 : 1] || 1),
          head / 2,
          0.06,
          0.03,
          head - 0.2,
          "lamp",
        ),
      );
    }
    if (!near)
      boxes.push(
        lined(
          axis,
          (door.a[axis] + door.b[axis]) / 2,
          line,
          2.62,
          door.b[axis] - door.a[axis] + 0.36,
          0.3,
          0.24,
          "frame",
        ),
      );
    // The call button stands beside the door, on the landing.
    const out = normal[axis ? 0 : 1]!,
      at = Math.min(to - 0.2, door.b[axis] + 0.4);
    boxes.push(
      lined(axis, at, line + out * 0.24, 0.55, 0.24, 0.2, 1.1, "frame"),
      lined(
        axis,
        at,
        line + out * 0.24,
        1.13,
        0.16,
        0.12,
        0.06,
        called ? "stripe" : "go",
      ),
    );
  }
  return boxes;
}

/** The landing doors at one deck, `open` 0 to 1. */
export function liftLandingDoors(
  shaft: StationShaft,
  deck: number,
  open: number,
  camera: TowardsCamera,
): WayBox[] {
  const door = shaft.doors.get(deck);
  if (!door || shaft.link.kind === "hoist" || open >= 1) return [];
  const axis = door.side === "n" || door.side === "s" ? 0 : 1,
    line = door.a[1 - axis]!,
    from = door.a[axis],
    to = door.b[axis],
    part = ((to - from) * (1 - open)) / 2,
    normal = sidesOf(shaft.link.rect).find(([s]) => s === door.side)![5],
    high = faces(normal, camera) ? 0.9 : 2.4;
  return [
    [from, 1],
    [to, -1],
  ].flatMap(([end, into]) => [
    lined(
      axis,
      end! + (into! * part) / 2,
      line,
      high / 2,
      part,
      0.08,
      high,
      "glass",
    ),
    lined(
      axis,
      end! + into! * (part - 0.04),
      line,
      high / 2,
      0.08,
      0.12,
      high,
      "frame",
    ),
  ]);
}

/** The cabin, standing on its own floor. */
export function liftCabin(
  shaft: StationShaft,
  deck: number,
  moving: boolean,
  camera: TowardsCamera,
): WayBox[] {
  const pad = shaft.link.kind === "hoist" ? 0.2 : 0.16,
    [x0, y0, x1, y1] = shaft.link.rect,
    rect: StationRect = [x0 + pad, y0 + pad, x1 - pad, y1 - pad],
    w = rect[2] - rect[0],
    d = rect[3] - rect[1],
    cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2,
    goods = shaft.link.kind === "goods-lift";
  const boxes: WayBox[] = [
    { at: [cx, cy, -0.09], size: [w, d, 0.2], tone: "frame" },
    { at: [cx, cy, 0.012], size: [w - 0.3, d - 0.3, 0.02], tone: "tread" },
  ];
  if (shaft.link.kind === "hoist") {
    boxes.push({
      at: [cx, cy, 0.03],
      size: [w - 0.5, 0.1, 0.02],
      tone: "stripe",
    });
    return boxes;
  }
  const side = shaft.doors.get(deck)?.side;
  for (const [name, axis, line, from, to, normal] of sidesOf(rect)) {
    if (name === side && !moving) continue;
    const high = faces(normal, camera) ? 0.25 : 1.1;
    boxes.push(
      lined(
        axis,
        (from + to) / 2,
        line,
        high / 2,
        to - from,
        0.08,
        high,
        "panel",
      ),
    );
    if (high > 1)
      boxes.push(
        lined(axis, (from + to) / 2, line, 1.13, to - from, 0.1, 0.06, "lamp"),
      );
  }
  if (goods)
    for (const x of [-w / 2 + 0.2, w / 2 - 0.2])
      boxes.push({
        at: [cx + x, cy, 0.03],
        size: [0.12, d - 0.4, 0.02],
        tone: "stripe",
      });
  return boxes;
}

/** Goods hoist: four posts and a counter-high hatch. Nobody rides it. */
function hoistPost(shaft: StationShaft, deck: number): WayBox[] {
  const [x0, y0, x1, y1] = shaft.link.rect,
    open = shaft.doors.get(deck)?.side;
  const boxes: WayBox[] = [];
  for (const x of [x0 + 0.08, x1 - 0.08])
    for (const y of [y0 + 0.08, y1 - 0.08])
      boxes.push({ at: [x, y, 1.1], size: [0.16, 0.16, 2.2], tone: "frame" });
  for (const [side, axis, line, from, to] of sidesOf(shaft.link.rect))
    boxes.push(
      lined(
        axis,
        (from + to) / 2,
        line,
        side === open ? 0.4 : 0.6,
        to - from,
        0.08,
        side === open ? 0.8 : 1.2,
        side === open ? "stripe" : "panel",
      ),
    );
  return boxes;
}

/** A walk-through scanner: two thick posts, an arrow over the way and one on the floor. */
export function scannerGate(
  gate: StationGate,
  state: StationGateState | undefined,
): WayBox[] {
  const { clear, post, deep } = GATE_SIZE_M,
    axis = gate.axis,
    mid = (gate.a[axis] + gate.b[axis]) / 2,
    line = gate.a[1 - axis]!,
    red = !!state && (state.closed || state.shows === "refused"),
    light: WayTone = red ? "stop" : "go",
    high = 2.3;
  const boxes: WayBox[] = [
    lined(axis, mid, line, high + 0.14, clear + 2 * post, 0.4, 0.28, "frame"),
    lined(axis, mid, line, 0.008, clear, deep, 0.016, "frame"),
  ];
  for (const side of [-1, 1]) {
    const at = mid + (side * (clear + post)) / 2;
    boxes.push(
      lined(axis, at, line, high / 2, post, deep, high, "panel"),
      lined(
        axis,
        at - side * (post / 2 + 0.01),
        line,
        1.1,
        0.03,
        0.12,
        1.9,
        state?.shows === "scan" ? "scan" : light,
      ),
    );
    for (const face of [-1, 1])
      boxes.push(
        lined(
          axis,
          at,
          line + face * (deep / 2 + 0.012),
          1.2,
          0.08,
          0.03,
          1.7,
          light,
        ),
      );
  }
  // The arrow points the way through; three shrinking bars read as one from above.
  for (const [i, width] of [0.7, 0.44, 0.18].entries())
    boxes.push(
      lined(
        axis,
        mid,
        line + (0.75 + i * 0.16) * 1,
        0.02,
        width,
        0.13,
        0.02,
        light,
      ),
      lined(
        axis,
        mid,
        line - (0.75 + (2 - i) * 0.16),
        0.02,
        width,
        0.13,
        0.02,
        light,
      ),
      lined(
        axis,
        mid,
        line - 0.212,
        high + 0.06 + i * 0.08,
        width * 0.6,
        0.03,
        0.07,
        light,
      ),
    );
  if (red) boxes.push(lined(axis, mid, line, 1.02, clear, 0.08, 0.1, "stop"));
  if (state?.shows === "scan")
    boxes.push(lined(axis, mid, line, 1.1, clear, 0.03, 2.1, "scan"));
  return boxes;
}
