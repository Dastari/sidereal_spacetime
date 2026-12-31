import { finishSteps } from "./steps";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import { isMedicalLetter } from "@sidereal/content/station-medical-mark";
import {
  berthOpensToSpace,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
} from "@sidereal/content/station-plan";
import {
  isOverheadSign,
  shortCode,
  stationSignSteps,
  type StationFacing,
  type StationSign,
} from "@sidereal/content/station-wayfinding";
import { signTextWidth } from "@sidereal/content/station-sign-text";
import { FACING_DIR } from "./station-floor-signs";
import { printCovered, printCovers, printEyes } from "./station-print-cover";
import { BERTH_HATCH_M, stationFixtureSize } from "./station-structure";

/** Large print on a wall: a room's code and name, or the station's own mark. */
export interface WallPrint {
  id: string;
  kind: "room" | "station";
  wing: string;
  deck: number;
  room: string;
  /** Middle of the print on the wall line, and the way the reader looks. */
  at: StationPoint;
  facing: StationFacing;
  width: number;
  code?: string;
  name: string;
  /** The medical mark stands before the code. */
  medical?: boolean;
  /** Smaller and higher up: shelves or cases stand against the wall below. */
  high?: boolean;
  /** Only the code: the things below would hide the small name under it. */
  bare?: boolean;
}
export const WALL_PRINT = {
  code: 1.15,
  name: 0.4,
  badge: 1.3,
  /** Width of the medical mark, and of the clear wall after it. */
  mark: 1.05,
  gap: 0.35,
  /** Size of a print that stands high on the wall. */
  high: 0.62,
} as const;
/** Lower edge of a print, of one high on the wall, and of the code alone there. */
const PRINT_FOOT_M = 1.4,
  HIGH_FOOT_M = 2.05,
  BARE_FOOT_M = 2.55;
/** Clear wall under a code that stands alone, or it seems to stand on the shelf. */
const BARE_AIR_M = 0.1,
  /** What may hide of the only code of a room. */
  BARE_LAST_M = 0.06;
/** How much higher a thing hides for each metre it stands nearer to the camera. */
const VIEW_RISE = Math.SQRT1_2;
/** The large screens that hang at eye height cover all of the wall where something
 * could be printed. Half their width and depth, and their upper edge. */
const SCREENS: Readonly<
  Record<string, readonly [halfWidth: number, halfDepth: number, top: number]>
> = {
  "chart.orbit": [2, 0.17, 3.17],
  "screen.wall.4": [2, 0.17, 3.17],
  "screen.wall.2": [1.2, 0.17, 2.77],
};
/** Middle of a print above the floor: the plain part of a wall panel, 1.4 to 3.2 m. A high one
 * stands above a checker band, which ends at 2.12 m, or above shelves; the plate ends at 3.35 m. */
export const PRINT_MIDDLE_M = { low: 2.37, high: 2.77 } as const;
/** Heights of what one reads of a print: its code and the small name, or one row. */
export const printRows = (p: Pick<WallPrint, "kind" | "high" | "bare">) => {
  const k = p.high ? WALL_PRINT.high : 1,
    z = PRINT_MIDDLE_M[p.high ? "high" : "low"];
  return p.kind === "station"
    ? [z]
    : p.bare
      ? [z + 0.26 * k]
      : [z + 0.26 * k, z - 0.72 * k];
};
/** This much of a print may be covered on average before it looks for another
 * place, and at the most if the room says its name on another wall. */
const COVERED = { fine: 0.05, most: 0.12 } as const;
/** Clear wall kept beside doors for their headers and lamps. */
const DOOR_SIDE_M = 1.4;

export const wallPrintWidth = (
  p: Pick<WallPrint, "kind" | "code" | "name" | "medical" | "bare">,
) =>
  p.kind === "station"
    ? WALL_PRINT.badge +
      0.3 +
      signTextWidth(p.name.toUpperCase(), 0.62, "label")
    : Math.max(
        signTextWidth(p.code!, WALL_PRINT.code, "label") +
          1.9 +
          (p.medical ? WALL_PRINT.mark + WALL_PRINT.gap : 0),
        p.bare
          ? 0
          : signTextWidth(p.name.toUpperCase(), WALL_PRINT.name, "label"),
      );

/** Free lengths of the wall on one side of a room, longest first. */
export function freeWall(
  plan: StationPlan,
  room: StationRoom,
  facing: StationFacing,
  /** Lower edge of the print: also without what hides it from above. */
  foot?: number,
  furnish?: StationFurnish,
) {
  const [x0, y0, x1, y1] = room.rect;
  const axis = facing % 2 ? 1 : 0;
  const line = [y1, x1, y0, x0][facing];
  let spans: [number, number][] = [
    [room.rect[axis] + 0.6, room.rect[axis + 2] - 0.6],
  ];
  const cut = (lo: number, hi: number) => {
    spans = spans.flatMap(([a, b]): [number, number][] =>
      hi <= a || lo >= b
        ? [[a, b]]
        : ([
            [a, lo],
            [hi, b],
          ].filter(([p, q]) => q > p) as [number, number][]),
    );
  };
  for (const d of plan.doors)
    if (
      (d.a === room.id || d.b === room.id) &&
      (d.axis === "x") === (axis === 0) &&
      Math.abs(d.at[1 - axis] - line) < 0.01
    )
      cut(
        d.at[axis] - d.width / 2 - DOOR_SIDE_M,
        d.at[axis] + d.width / 2 + DOOR_SIDE_M,
      );
  // The ways to the ships and to the next wing are no doors of the plan.
  for (const { at, width } of [
    ...plan.berths
      .filter((b) => b.room === room.id && !berthOpensToSpace(b.kind))
      .map((b) => ({ at: b.at, width: BERTH_HATCH_M })),
    ...plan.joints.flatMap((j) =>
      [j.a, j.b]
        .filter((end) => end.room === room.id)
        .map((end) => ({ at: end.at, width: j.width })),
    ),
  ])
    if (Math.abs(at[1 - axis]! - line) < 0.01)
      cut(
        at[axis]! - width / 2 - DOOR_SIDE_M,
        at[axis]! + width / 2 + DOOR_SIDE_M,
      );
  const side = (["n", "e", "s", "w"] as const)[facing];
  for (const glass of room.outer ?? [])
    if (glass.side === side) cut(glass.from ?? -Infinity, glass.to ?? Infinity);
  /** Anything high that stands against this wall hides what is printed there. */
  const block = (rect: StationRect, height: number) => {
    const near =
      facing === 0
        ? y1 - rect[3]
        : facing === 1
          ? x1 - rect[2]
          : facing === 2
            ? rect[1] - y0
            : rect[0] - x0;
    const reach = foot ? (height - foot) / VIEW_RISE : 0;
    if (near > -0.5 && near < Math.max(1.5, reach))
      cut(rect[axis] - 0.2, rect[axis + 2] + 0.2);
  };
  // A walkway, its handrail and the wall brackets below it hide the
  // lettering even though the floor under the walkway is clear.
  for (const gantry of plan.gantries ?? [])
    if (gantry.room === room.id)
      for (const rect of gantry.floors) block(rect, gantry.heightM + 1);
  for (const l of plan.links)
    if (
      l.wing === room.wing &&
      l.stops.some((s) => s.room === room.id) &&
      l.rect[0] >= x0 - 0.01 &&
      l.rect[2] <= x1 + 0.01
    )
      block(l.rect, room.storeys * plan.deckPitchM);
  for (const f of plan.fixtures) {
    const size = f.room === room.id ? stationFixtureSize(f) : undefined;
    if (size && size[2] > 2 && f.kind !== "tree") {
      const [w, d] =
        Math.round(f.rotationDeg / 90) % 2 ? [size[1], size[0]] : size;
      block(
        [f.at[0] - w / 2, f.at[1] - d / 2, f.at[0] + w / 2, f.at[1] + d / 2],
        size[2],
      );
    }
  }
  for (const [a, b, c, d, height] of (foot && furnish?.high[room.id]) || [])
    if (height > foot! + (foot! < HIGH_FOOT_M ? 0.2 : 0))
      block([a, b, c, d], height);
  // The list above has no flat panels.
  if (foot)
    for (const [piece, x, y, , turnDeg] of furnish?.rooms[room.id] ?? [])
      if (Object.hasOwn(SCREENS, piece)) {
        const [wide, deep, top] = SCREENS[piece]!;
        const [hw, hd] =
          Math.round(turnDeg / 90) % 2 ? [deep, wide] : [wide, deep];
        block([x - hw, y - hd, x + hw, y + hd], top);
      }
  // The top board of an open rack hides next to nothing, but the small name high
  // on the wall stands just behind it.
  if (foot && foot >= HIGH_FOOT_M)
    for (const [x, y, w, d, top, turnDeg = 0] of furnish?.blockers[room.id] ??
      []) {
      const [hw, hd] =
        Math.round(turnDeg / 90) % 2 ? [d / 2, w / 2] : [w / 2, d / 2];
      if (top > foot) block([x - hw, y - hd, x + hw, y + hd], top);
    }
  return { line, axis, spans: spans.sort((a, b) => b[1] - b[0] - a[1] + a[0]) };
}

/** Codes and names keep clear of the furniture, if it is given. */
export const stationWallPrints = (
  plan: StationPlan,
  furnish?: StationFurnish,
) => finishSteps(printSteps(plan, furnish));

interface PrintLayout {
  rooms: Map<string, WallPrint[]>;
  signs?: StationSign[];
  all?: WallPrint[];
}
function* printSteps(
  plan: StationPlan,
  furnish?: StationFurnish,
  onlyRoom?: string,
  layout: PrintLayout = { rooms: new Map() },
): Generator<void, WallPrint[]> {
  const out: WallPrint[] = [];
  for (const room of plan.rooms) {
    if (onlyRoom !== undefined && room.id !== onlyRoom) continue;
    if (room.kind === "void") continue;
    const ready = layout.rooms.get(room.id);
    if (ready) {
      out.push(...ready);
      continue;
    }
    yield;
    // Only a board in the same room can hide its lettering. Keep the full
    // routing graph when there is one, as its height depends on the directions.
    const signs = plan.fixtures.some(
      (f) => f.room === room.id && isOverheadSign(f),
    )
      ? (layout.signs ??= yield* stationSignSteps(plan))
      : [];
    const own = {
      kind: "room",
      code: shortCode(room),
      // The hangar of a home says whose it is.
      name:
        plan.home && room.id.startsWith("own-hangar") ? plan.name : room.name,
      medical: isMedicalLetter(
        plan.districts.find(({ id }) => id === room.district)!.letter,
      ),
    } as const;
    const covers = printCovers(plan, signs, room, furnish),
      eyes = printEyes(plan, room),
      covered = (p: WallPrint) => printCovered(p, printRows(p), covers, eyes),
      first = out.length;
    yield;
    const seen = ([0, 1, 2, 3] as const).some((facing) =>
      freeWall(plan, room, facing, PRINT_FOOT_M, furnish).spans.some(
        ([a, b]) => b - a >= wallPrintWidth(own) + 0.4,
      ),
    );
    for (const facing of [0, 1, 2, 3] as const) {
      yield;
      // A pad or a cargo bay is open to space on the side its ships come in.
      const [fx, fy] = FACING_DIR[facing];
      if (
        plan.berths.some(
          (b) =>
            b.room === room.id &&
            berthOpensToSpace(b.kind) &&
            b.normal[0] === fx &&
            b.normal[1] === fy,
        )
      )
        continue;
      const { line, axis, spans } = freeWall(plan, room, facing),
        open = freeWall(plan, room, facing, PRINT_FOOT_M, furnish).spans,
        above = freeWall(plan, room, facing, HIGH_FOOT_M, furnish).spans,
        bare = (foot: number) =>
          freeWall(plan, room, facing, foot, furnish).spans.find((s) =>
            place({ ...own, high: true, bare: true }, s),
          );
      type Print = Pick<
        WallPrint,
        "kind" | "code" | "name" | "medical" | "high" | "bare"
      >;
      const wide = (print: Print) =>
          wallPrintWidth(print) * (print.high ? WALL_PRINT.high : 1),
        at = (print: Print, m: number): WallPrint => ({
          ...print,
          id: `${print.kind}/${room.id}/${facing}`,
          wing: room.wing,
          deck: room.deck,
          room: room.id,
          at: axis === 0 ? [m, line] : [line, m],
          facing,
          width: wide(print),
        });
      const place = (print: Print, [a, b]: [number, number]) => {
        if (b - a < wide(print) + 0.4) return false;
        out.push(at(print, (a + b) / 2));
        return true;
      };
      // Where nothing hides it, if there is such a place.
      const span =
        open.find((s) => place(own, s)) ??
        above.find((s) => place({ ...own, high: true }, s)) ??
        bare(BARE_FOOT_M - BARE_AIR_M) ??
        // Behind furniture only in a room without any clear wall.
        (seen && furnish
          ? undefined
          : (bare(BARE_FOOT_M + BARE_LAST_M) ??
            spans.find((s) => place(own, s))));
      if (!span) continue;
      // Not behind a sign over the way, a tank or a tree in the room either:
      // along the wall to where most of it is seen, or smaller and higher up.
      const mine = out.at(-1)!;
      let least = covered(mine);
      if (least > COVERED.fine)
        for (const [print, free, worse] of [
          [own, open, 0],
          [{ ...own, high: true }, above, 0.03],
        ] as const)
          for (const [a, b] of free) {
            const half = wide(print) / 2 + 0.2;
            for (let m = a + half; m <= b - half; m += 0.5) {
              // A crowded wall can have dozens of sight lines to check at
              // each position. A clear view cannot be improved on.
              if (worse >= least - 0.01) break;
              yield;
              const next = at(print, m),
                hidden = covered(next) + worse;
              if (hidden < least - 0.01) {
                least = hidden;
                delete mine.high;
                delete mine.bare;
                Object.assign(mine, next);
              }
            }
          }
      // The station's name only in public rooms with wall to spare.
      const [from, to] = [-1, 1].map(
        (side) => mine.at[axis] + side * (mine.width / 2),
      ) as [number, number];
      if (room.access === "public" && !plan.home)
        open
          .filter(([a, b]) => b <= from || a >= to)
          .some((s) =>
            place({ kind: "station", name: `${plan.name} Station` }, s),
          );
    }
    // What is still covered goes, if the room says its name on another wall.
    const shown: { print: WallPrint; clear: boolean }[] = [];
    for (const print of out.splice(first)) {
      yield;
      shown.push({ print, clear: covered(print) <= COVERED.most });
    }
    const enough = shown.some((p) => p.clear && p.print.kind === "room");
    const prints = shown
      .filter((p) => p.clear || (p.print.kind === "room" && !enough))
      .map(({ print }) => print);
    layout.rooms.set(room.id, prints);
    out.push(...prints);
  }
  return out;
}

const known = new WeakMap<StationPlan | StationFurnish, PrintLayout>();
/** The same, worked out once for each plan and its furniture. */
export const wallPrintsOf = (plan: StationPlan, furnish?: StationFurnish) =>
  finishSteps(wallPrintSteps(plan, furnish));
/** The same in small steps, for a station that comes near while the game goes on. */
export function* wallPrintSteps(
  plan: StationPlan,
  furnish?: StationFurnish,
  /** An exterior needs just the walls of the room open to space. */
  onlyRoom?: string,
  signs?: PrintLayout["signs"],
): Generator<void, WallPrint[]> {
  const key = furnish ?? plan;
  let layout = known.get(key);
  if (!layout) known.set(key, (layout = { rooms: new Map() }));
  if (signs) layout.signs ??= signs;
  if (onlyRoom !== undefined)
    return (
      layout.rooms.get(onlyRoom) ??
      (yield* printSteps(plan, furnish, onlyRoom, layout))
    );
  return (layout.all ??= yield* printSteps(plan, furnish, undefined, layout));
}

/* ------------------------------------------------------------------ roof */

/** Print on the outside of the roof, read from the flight camera. */
export interface RoofPrint {
  id: string;
  kind: "berth" | "name" | "code";
  wing: string;
  /** Deck whose roof it lies on, and how many decks high the room is. */
  deck: number;
  storeys: number;
  room: string;
  at: StationPoint;
  /** Height of the letters and size of the print, in metres. */
  cap: number;
  width: number;
  depth: number;
  text: string;
  /** Without the badge of the station: a home has none. */
  bare?: boolean;
}
/** Letters on a roof keep this far from its edge. */
const ROOF_EDGE_M = 2;
/** Half the depth that a line on the roof of a home may take, its edges included. */
const HOME_LINE_M = 6;
/** Owners give long names too: smaller letters are better than none. */
const HOME_CAP_M = 0.5;
/** A long name on two lines, broken at the space nearest to its middle. */
function nameLines(name: string): string[] {
  const middle = name.length / 2,
    [at] = [...name.matchAll(/ /g)]
      .map(({ index }) => index)
      .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
  return name.length > 12 && at !== undefined
    ? [name.slice(0, at), name.slice(at + 1)]
    : [name];
}
/** Letter height that reads from normal flight distance. */
export const ROOF_CAP_M = { least: 3, most: 15 } as const;

/** Parts of the top of each room that no other deck covers. */
function openRoofs(plan: StationPlan) {
  return plan.rooms
    .filter((r) => r.kind !== "void")
    .map((room) => {
      const top = room.deck + room.storeys - 1;
      let free: StationRect[] = [room.rect];
      for (const over of plan.rooms) {
        if (
          over.wing !== room.wing ||
          over.kind === "void" ||
          over.deck + over.storeys - 1 <= top
        )
          continue;
        const [a0, b0, a1, b1] = over.rect;
        free = free.flatMap((f): StationRect[] => {
          const [x0, y0, x1, y1] = f;
          if (a0 >= x1 || a1 <= x0 || b0 >= y1 || b1 <= y0) return [f];
          return (
            [
              [x0, y0, a0, y1],
              [a1, y0, x1, y1],
              [x0, y0, x1, b0],
              [x0, b1, x1, y1],
            ] as StationRect[]
          ).filter(([p, q, r, s]) => r - p > 1 && s - q > 1);
        });
      }
      return { room, free };
    });
}

/** Every rectangle that reaches as far as it can without touching a hole. */
function largestWithout(
  rect: StationRect,
  holes: readonly StationRect[],
): StationRect[] {
  const hole = holes.find(
    ([a, b, c, d]) => a < rect[2] && c > rect[0] && b < rect[3] && d > rect[1],
  );
  if (!hole) return [rect];
  const [x0, y0, x1, y1] = rect,
    [a, b, c, d] = hole;
  return (
    [
      [x0, y0, a, y1],
      [c, y0, x1, y1],
      [x0, y0, x1, b],
      [x0, d, x1, y1],
    ] as StationRect[]
  )
    .filter(([p, q, r, s]) => r - p > 1 && s - q > 1)
    .flatMap((part) => largestWithout(part, holes));
}

/** Huge hangar numbers, and the station's name with its badge. The name keeps
 * off what is `taken` on a roof: codes, wing frame. */
export function stationRoofPrints(
  plan: StationPlan,
  taken: readonly { room: string; rect: StationRect }[] = [],
): RoofPrint[] {
  const roofs = openRoofs(plan);
  const out: RoofPrint[] = [];
  const fit = (
    text: string,
    [x0, y0, x1, y1]: StationRect,
    extra: number,
  ): { cap: number; width: number; depth: number; at: StationPoint } => {
    const [w, d] = [x1 - x0 - 2 * ROOF_EDGE_M, y1 - y0 - 2 * ROOF_EDGE_M];
    const unit = signTextWidth(text, 1, "label") + extra;
    // Letters are set wide; the slashes under them need room as well.
    const cap = Math.min(ROOF_CAP_M.most, d / 1.56, w / unit / 1.12);
    return {
      cap,
      width: unit * cap,
      depth: cap,
      at: [(x0 + x1) / 2, (y0 + y1) / 2],
    };
  };
  const add = (
    kind: RoofPrint["kind"],
    id: string,
    text: string,
    room: StationRoom,
    free: readonly StationRect[],
    extra: number,
    least: number = ROOF_CAP_M.least,
  ) => {
    const best = free
      .map((f) => fit(text, f, extra))
      .sort((a, b) => b.cap - a.cap)[0];
    if (!best || best.cap < least) return false;
    out.push({
      id,
      kind,
      wing: room.wing,
      deck: room.deck,
      storeys: room.storeys,
      room: room.id,
      text,
      ...(plan.home && { bare: true }),
      ...best,
    });
    return true;
  };
  const numbered = new Set<string>();
  for (const berth of plan.berths) {
    if (berth.kind !== "pad") continue;
    const roof = roofs.find((r) => r.room.id === berth.room)!;
    if (plan.home) {
      // A home is read by its name; the number of its only pad stands small beside the mouth. Every
      // line has two whole rows of roof plates, counted from the middle of the roof.
      const [x0, y0, x1, y1] = roof.room.rect,
        middle = (y0 + y1) / 2,
        row = (at: number, to: number): StationRect[] => [
          [x0, middle + at - HOME_LINE_M, to, middle + at + HOME_LINE_M],
        ],
        lines = nameLines(plan.name.toUpperCase());
      lines.forEach((line, i) =>
        add(
          "name",
          i ? `roof/name-${i}` : "roof/name",
          line,
          roof.room,
          row(lines.length === 1 ? 8 : 12 - 8 * i, x1),
          0,
          HOME_CAP_M,
        ),
      );
      add(
        "berth",
        `roof/${berth.id}`,
        berth.id,
        roof.room,
        row(-11.4, x0 + 14),
        0,
      );
      return out;
    }
    if (add("berth", `roof/${berth.id}`, berth.id, roof.room, roof.free, 0))
      numbered.add(berth.room);
  }
  // The name where it can be largest; the badge stands in front of it.
  const name = plan.name.toUpperCase();
  const best = roofs
    .filter(({ room }) => !numbered.has(room.id))
    .flatMap(({ room, free }) =>
      free
        .flatMap((f) =>
          largestWithout(
            f,
            taken.filter((t) => t.room === room.id).map(({ rect }) => rect),
          ),
        )
        .map((f) => ({ room, f, cap: fit(name, f, 1.5).cap })),
    )
    .sort((a, b) => b.cap - a.cap)[0];
  if (best) add("name", "roof/name", name, best.room, [best.f], 1.5);
  return out;
}
