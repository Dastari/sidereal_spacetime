import {
  layoutSignRows,
  signNameLines,
  type PlacedRow,
} from "@sidereal/content/station-sign-layout";
import {
  SIGN_CELL,
  signTextScale,
  signTextWidth,
} from "@sidereal/content/station-sign-text";
import { MEDICAL_LETTER } from "@sidereal/content/station-medical-mark";
import {
  BERTH_BOARD,
  berthLine,
  fitText,
  type BerthBoard,
  type BerthNow,
} from "@sidereal/content/station-berth-board";
import { DELIVERY_ROUTES } from "@sidereal/content/shop-economy";
import {
  SUPPLY_BOARD,
  supplyBoardSize,
  supplyLine,
  type SupplyNow,
} from "@sidereal/content/station-supply-board";
import type {
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import {
  SIGN_PAD_M as PAD_M,
  type SignTile,
  type StationDoorSign,
  type StationFacing,
  type StationSign,
} from "@sidereal/content/station-wayfinding";
import { FACING_DIR, type SignFrame } from "@sidereal/sim/station-floor-signs";
import {
  DOOR_PLATE,
  doorBoardAt,
  doorBoardOut,
  doorPlateAt,
  LOW_BOARD_M,
  NEON_BOARD,
  NEON_CODE_M,
  neonBoardWidth,
  overheadBox,
  SIGN_BOTTOM_M,
  SIGN_FRAME_M,
  SIGN_LEAN,
  SIGN_THICK_M as THICK_M,
  signHalfDepth,
  signWallSpan,
  WALL_FACE_M,
} from "@sidereal/sim/station-sign-shadow";
import {
  areaTile,
  SignPage,
  signColor,
  type Rgba,
  type SignQuads,
  type Vec3,
} from "./quads";

const BODY = signColor("#0a0e15"),
  EDGE = signColor("#2a3039"),
  TEXT = signColor("#f4f7fa"),
  QUIET = signColor("#b9c3cf"),
  INK = signColor("#0b0e13");
/** Signs lean back a little, towards the camera above. */
const LEAN = (18 * Math.PI) / 180;
const opposite = (facing: StationFacing) => ((facing + 2) % 4) as StationFacing;

/** What a door lets you do now. Colour, word and picture say it together. */
export type SignDoorState =
  | "open"
  | "locked"
  | "staff"
  /** A shop that cannot trade: its section lacks power, or it is shut. */
  | "no-power"
  | "closed"
  /** The way out of such a shop. */
  | "way-out";
const STATE: Record<
  SignDoorState,
  { color: Rgba; word: string; short: string }
> = {
  open: { color: signColor("#46d17a"), word: "OPEN TO ALL", short: "OPEN" },
  locked: { color: signColor("#ff5148"), word: "LOCKED", short: "LOCKED" },
  staff: {
    color: signColor("#f2b52c"),
    word: "AUTHORISED CREW ONLY",
    short: "CREW ONLY",
  },
  "no-power": {
    color: signColor("#f2b52c"),
    word: "NO POWER",
    short: "NO POWER",
  },
  closed: { color: QUIET, word: "CLOSED", short: "CLOSED" },
  "way-out": { color: signColor("#46d17a"), word: "WAY OUT", short: "EXIT" },
};

/** A flat box standing at `at` and facing a reader who looks along `facing`. */
export function board(
  out: SignQuads,
  at: StationPoint,
  bottom: number,
  width: number,
  height: number,
  facing: StationFacing,
  edge: Rgba,
  lean = LEAN,
  /** Dark at the back, for whoever comes round it. Not where two boards stand
   * back to back. */
  back = true,
) {
  const [fx, fy] = FACING_DIR[facing];
  const right = [fy, -fx, 0] as const,
    up = [fx * Math.sin(lean), fy * Math.sin(lean), Math.cos(lean)] as const;
  const middle = [
    at[0] + (up[0] * height) / 2,
    at[1] + (up[1] * height) / 2,
    bottom + (up[2] * height) / 2,
  ] as const;
  const page = new SignPage(out, middle, right, up, 0.008);
  const solid = out.atlas.mark("solid");
  const n = [
    right[1] * up[2] - right[2] * up[1],
    right[2] * up[0] - right[0] * up[2],
    right[0] * up[1] - right[1] * up[0],
  ] as const;
  const p = (x: number, y: number, back: number) =>
    [
      middle[0] + right[0] * x + up[0] * y - n[0] * back,
      middle[1] + right[1] * x + up[1] * y - n[1] * back,
      middle[2] + right[2] * x + up[2] * y - n[2] * back,
    ] as const;
  // The case: a black plate with cut corners, and a thin light all round.
  const [w, h] = [width / 2, height / 2],
    cut = Math.min(0.24, height * 0.24);
  const outline = [
    [cut - w, -h],
    [w - cut, -h],
    [w, cut - h],
    [w, h - cut],
    [w - cut, h],
    [cut - w, h],
    [-w, h - cut],
    [-w, cut - h],
  ];
  outline.forEach(([x, y], i) => {
    const [x2, y2] = outline[(i + 1) % 8],
      d = Math.hypot(x2 - x, y2 - y);
    const [ox, oy] = [(y2 - y) / d, (x - x2) / d];
    out.quad(
      [p(x, y, THICK_M), p(x2, y2, THICK_M), p(x2, y2, 0), p(x, y, 0)],
      solid,
      EDGE,
      [
        right[0] * ox + up[0] * oy,
        right[1] * ox + up[1] * oy,
        right[2] * ox + up[2] * oy,
      ],
    );
  });
  if (back) {
    const behind = middle.map((v, i) => v - n[i]! * THICK_M) as [
      number,
      number,
      number,
    ];
    new SignPage(out, behind, [-right[0], -right[1], 0], up).plate(
      0,
      0,
      width,
      height,
      cut,
      BODY,
    );
  }
  page.plate(0, 0, width, height, cut, BODY);
  page.rim(width - 0.05, height - 0.05, cut - 0.015, 0.035, edge, 1);
  return page;
}

function tile(
  page: SignPage,
  { letter, color }: Pick<SignTile, "letter" | "color">,

  x: number,
  y: number,
  size: number,
  icon?: string,
) {
  if (icon && icon !== "medical") {
    page.mark("round", x, y, size, size, signColor(color), 1);
    page.icon(icon, x, y, size * 0.92, INK, 2);
    return;
  }
  areaTile(
    page,
    { letter: icon ? MEDICAL_LETTER : letter, color },
    x,
    y,
    [size, size],
    size * 0.62,
    { layer: 1 },
  );
}

/** One line: arrow, picture or letter, name, and the code at the right. */
function row(
  page: SignPage,
  { row: r, span }: PlacedRow,
  x: number,
  y: number,
  column: number,
  single: boolean,
  /** The line above already shows this arrow. */
  same: boolean,
  icon: string | undefined,
) {
  const c = SIGN_CELL;
  const width = column * span;
  const twoLines = single && r.cells === 2;
  let pen = x + c.gap + c.arrow / 2;
  if (!same)
    page.mark(
      "arrow",
      pen,
      y,
      c.arrow * 0.92,
      c.arrow * 0.92,
      TEXT,
      1,
      (r.arrow * Math.PI) / 4,
    );
  pen += c.arrow / 2 + c.gap + c.tile / 2;
  tile(page, r.tile, pen, y, c.tile, icon);
  pen += c.tile / 2 + c.gap;
  const start = pen;
  // The right-hand part goes to a second line where the first is too short.
  let right = x + width - c.gap;
  const low = twoLines ? y - c.height : y;
  if (r.code) {
    if (twoLines)
      page.text(r.code, start, low - c.codeCap / 2, c.codeCap, QUIET, {
        layer: 1,
      });
    else
      right -=
        page.text(r.code, right, y - c.codeCap / 2, c.codeCap, QUIET, {
          align: "right",
          layer: 1,
        }) + c.gap;
  }
  let edge = twoLines ? x + width - c.gap : right;
  for (const more of [...(r.more ?? [])].reverse()) {
    const size = c.tile * 0.84;
    tile(page, more, edge - size / 2, low, size);
    edge -= size + 0.06;
  }
  if (r.more?.length) edge -= c.gap;
  if (r.link) {
    // The code of a room on another deck already names that deck.
    if (!r.code.startsWith("Deck "))
      page.text(
        String(r.link.toDeck),
        edge,
        low - c.cap * 0.45,
        c.cap * 0.9,
        QUIET,
        { align: "right", layer: 1 },
      );
    page.mark(
      r.link.kind === "stair" ? "stair" : "lift",
      edge - 0.3 - c.tile * 0.4,
      low,
      c.tile * 0.8,
      c.tile * 0.8,
      QUIET,
      1,
    );
    edge -= c.tile + 0.3 + c.gap;
  }
  const space = (twoLines ? right : edge) - start;
  const scale = signTextScale(r.name, c.cap, "label", space, 0.5) ?? 0.5;
  page.text(r.name, start, y - (c.cap * scale) / 2, c.cap * scale, TEXT, {
    layer: 1,
  });
}

/** Two boards back to back, one for each way of walking. */
function backToBack(
  out: SignQuads,
  at: StationPoint,
  bottom: number,
  width: number,
  height: number,
  sides: readonly StationFacing[],
  edge: Rgba,
  draw: (page: SignPage, facing: StationFacing) => void,
) {
  const off = signHalfDepth(height);
  for (const facing of sides) {
    const [fx, fy] = FACING_DIR[facing];
    draw(
      board(
        out,
        [at[0] - fx * off, at[1] - fy * off],
        bottom,
        width,
        height,
        facing,
        edge,
        SIGN_LEAN,
        false,
      ),
      facing,
    );
  }
}

/** An overhead direction sign. It hangs across the way and never turns. */
export function overheadSign(
  out: SignQuads,
  sign: StationSign,
  room: StationRect,
  floorZ: number,
  color: string,
  iconOf: (room: string) => string,
  frame: SignFrame | undefined,
) {
  const { sides, at, width, height } = overheadBox(sign, room);
  signFrame(out, frame, floorZ, sign.across[0], room, { at, width, height });
  backToBack(
    out,
    at,
    floorZ + SIGN_BOTTOM_M,
    width,
    height,
    sign.across,
    signColor(color),
    (page, facing) => {
      const { rows } = sides.find((side) => side.facing === facing)!;
      for (const placed of rows) {
        // An arrow is shown once for the lines under it, in the same column.
        const above = rows.find(
          (r) => r.line === placed.line - 1 && r.column === placed.column,
        );
        row(
          page,
          placed,
          -width / 2 + PAD_M + placed.column * sign.cellWidth,
          height / 2 - PAD_M - (placed.line + 0.5) * SIGN_CELL.height,
          sign.cellWidth,
          sign.columns === 1,
          above?.row.arrow === placed.row.arrow,
          placed.row.to.district ? undefined : iconOf(placed.row.to.room),
        );
      }
      // A thin line between two columns.
      if (rows.some((r) => r.column === 1) && rows.every((r) => r.span === 1))
        page.mark("solid", 0, 0.02, 0.02, height - 0.4, EDGE, 1);
    },
  );
}

const STEEL = signColor("#23282f"),
  LAMP = signColor("#ffb347");
/** A slim beam over the way on its posts, or two rods from the roof. */
function signFrame(
  out: SignQuads,
  frame: SignFrame | undefined,
  floorZ: number,
  facing: StationFacing,
  room: StationRect,
  board: { at: StationPoint; width: number; height: number },
) {
  if (!frame?.posts.length) {
    // A beam from wall to wall would be a dark line through the whole picture.
    const [fx, fy] = FACING_DIR[facing];
    for (const side of [-1, 1]) {
      const s = side * (board.width / 2 - 0.5);
      const [x, y] = [board.at[0] + fy * s, board.at[1] - fx * s];
      const z = floorZ + SIGN_BOTTOM_M + board.height * 0.9;
      boxPart(
        out,
        [x - 0.035, y - 0.035, z],
        [x + 0.035, y + 0.035, z + 0.55],
        STEEL,
      );
    }
    return;
  }
  const { a, b, posts } = frame;
  const z = floorZ + SIGN_FRAME_M;
  const pad = 0.06;
  boxPart(
    out,
    // An end without a post is held by the wall and stops at its face.
    [
      Math.max(room[0] + WALL_FACE_M, Math.min(a[0], b[0]) - pad),
      Math.max(room[1] + WALL_FACE_M, Math.min(a[1], b[1]) - pad),
      z - 0.14,
    ],
    [
      Math.min(room[2] - WALL_FACE_M, Math.max(a[0], b[0]) + pad),
      Math.min(room[3] - WALL_FACE_M, Math.max(a[1], b[1]) + pad),
      z,
    ],
    STEEL,
  );
  for (const [x, y] of posts) {
    boxPart(out, [x - 0.07, y - 0.07, floorZ], [x + 0.07, y + 0.07, z], STEEL);
    // A wider foot with a warm lamp, so nobody walks into it.
    boxPart(
      out,
      [x - 0.16, y - 0.16, floorZ],
      [x + 0.16, y + 0.16, floorZ + 0.3],
      STEEL,
    );
    boxPart(
      out,
      [x - 0.165, y - 0.165, floorZ + 0.2],
      [x + 0.165, y + 0.165, floorZ + 0.26],
      LAMP,
    );
  }
}
/** A plain box without its underside. */
function boxPart(
  out: SignQuads,
  [x0, y0, z0]: Vec3,
  [x1, y1, z1]: Vec3,
  color: Rgba,
) {
  const uv = out.atlas.mark("solid");
  const face = (n: Vec3, ...c: [Vec3, Vec3, Vec3, Vec3]) =>
    out.quad(c, uv, color, n);
  face([0, 0, 1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
  face([0, -1, 0], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  face([0, 1, 0], [x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]);
  face([-1, 0, 0], [x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]);
  face([1, 0, 0], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
}

/**
 * Where the board of a shop's neon hangs: over the door, or on top of its wall
 * while that is cut low. `turn` is the way its reader looks.
 */
export function neonBoardPlace(
  door: StationDoorSign,
  neon: number,
  room: StationRect,
  low: boolean,
  cutHeight: number,
) {
  const width = neonBoardWidth(neon);
  const [fx, fy] = FACING_DIR[door.facing],
    [x, y] = doorBoardAt(door, width, room),
    out = low ? 0 : doorBoardOut(door);
  return {
    at: [x - fx * out, y - fy * out] as StationPoint,
    bottom: low ? cutHeight + LOW_BOARD_M : NEON_BOARD.bottom,
    facing: low ? opposite(door.facing) : door.facing,
    lean: low ? 0.12 : 0,
    width,
  };
}

export interface DoorSignLook {
  /** Width of the shop's neon: it shares one dark board with the code. */
  neon: number;
  icon: string;
  state: SignDoorState;
  /** The room the sign is in. */
  room: StationRect;
  cutHeight: number;
}
/**
 * The two signs of a door, neither of which ever turns: the board that lies
 * flat over the opening, and the small one on top of the wall for when that is
 * cut low, which looks out to the camera behind the wall.
 */
export function doorSign(
  out: SignQuads,
  door: StationDoorSign,
  floorZ: number,
  low: boolean,
  { neon, icon, state, room, cutHeight }: DoorSignLook,
) {
  const color = signColor(door.tile.color);
  const code = door.code.slice(door.code.indexOf("-") + 1);
  const { color: lamp, word, short } = STATE[state];
  if (neon) {
    const { at, bottom, facing, lean, width } = neonBoardPlace(
      door,
      neon,
      room,
      low,
      cutHeight,
    );
    const page = board(
      out,
      at,
      floorZ + bottom,
      width,
      NEON_BOARD.height,
      facing,
      color,
      lean,
    );
    const x = width / 2 - NEON_CODE_M / 2;
    page.mark(
      "solid",
      width / 2 - NEON_CODE_M,
      0,
      0.02,
      NEON_BOARD.height - 0.4,
      EDGE,
      1,
    );
    page.text(code, x, 0.02, 0.4, TEXT, { align: "center", layer: 1 });
    // The longer words a little smaller, clear of the edge and the divider.
    const size = Math.min(
      0.2,
      (0.2 * (NEON_CODE_M - 0.24)) / signTextWidth(short, 0.2, "label"),
    );
    page.text(short, x, -0.34, size, lamp, { align: "center", layer: 1 });
    return;
  }
  if (low) {
    const { width, height } = DOOR_PLATE;
    const page = board(
      out,
      doorPlateAt(door, room),
      floorZ + cutHeight + LOW_BOARD_M,
      width,
      height,
      opposite(door.facing),
      color,
    );
    tile(page, door.tile, -width / 2 + 0.32, 0.04, 0.44);
    page.text(code, 0.24, -0.13, 0.36, TEXT, { align: "center", layer: 1 });
    page.mark("solid", width / 2 - 0.05, 0.035, 0.1, height - 0.07, lamp, 1);
    return;
  }
  // Over the opening: picture, name, and a small second line.
  // As wide as the opening, and wider when the name needs it.
  const [from, to] = signWallSpan(door, room),
    most = Math.min(9, to - from);
  let width = Math.min(most, Math.max(2.8, Math.min(8, door.width + 1.6)));
  let name = signNameLines(door.name, 0.46, width - 1.75);
  while (!name && width < most) {
    width = Math.min(most, width + 0.5);
    name = signNameLines(door.name, 0.46, width - 1.75);
  }
  const { lines, scale } = name ?? { lines: [], scale: 1 };
  const height = 0.5 + Math.max(lines.length, 1) * 0.52;
  const [fx, fy] = FACING_DIR[door.facing],
    [px, py] = doorBoardAt(door, width, room),
    off = doorBoardOut(door);
  const page = board(
    out,
    [px - fx * off, py - fy * off],
    floorZ + 2.55,
    width,
    height,
    door.facing,
    color,
    0,
  );
  const top = height / 2 - 0.12,
    left = -width / 2;
  const size = Math.min(0.94, height - 0.24);
  tile(page, door.tile, left + 0.2 + size / 2, 0, size, icon);
  const x = left + size + 0.36;
  lines.forEach((line, i) =>
    page.text(line, x, top - 0.46 - i * 0.52, 0.46 * scale, TEXT, {
      layer: 1,
    }),
  );
  const foot = -height / 2 + 0.14;
  // Above the empty lower edge of the letters over it.
  page.text(code, x, foot, 0.24, lines.length ? QUIET : TEXT, { layer: 2 });
  const space = width - size - 0.96 - signTextWidth(code, 0.24, "label");
  const says = signTextWidth(word, 0.2, "label") > space ? short : word;
  page.text(says, width / 2 - 0.2, foot, 0.2, lamp, {
    align: "right",
    layer: 2,
  });
}

const TONE: Record<ReturnType<typeof berthLine>["tone"], Rgba> = {
  ok: signColor("#46d17a"),
  on: signColor("#8fd0ff"),
  warn: signColor("#f2b52c"),
  bad: signColor("#ff5148"),
  off: QUIET,
};
/** The way a reader looks at the front of a thing that is turned like this. */
export const frontFacing = (rotationDeg: number) =>
  ((((4 - Math.round(rotationDeg / 90)) % 4) + 4) % 4) as StationFacing;
/** The two faces of a standing board. */
export function boardFacings(rotationDeg: number) {
  const own = frontFacing(rotationDeg);
  return [own, opposite(own)] as const;
}
export function boardLegs(
  out: SignQuads,
  at: StationPoint,
  facing: StationFacing,
  width: number,
  floorZ: number,
  foot: number,
) {
  const [fx, fy] = FACING_DIR[facing];
  for (const side of [-1, 1]) {
    const s = side * (width / 2 - 0.7);
    const [x, y] = [at[0] + fy * s, at[1] - fx * s];
    boxPart(
      out,
      [x - 0.12, y - 0.12, floorZ],
      [x + 0.12, y + 0.12, floorZ + foot],
      STEEL,
    );
  }
}
/** One face of the list of berths on a standing board. */
export function berthBoard(
  out: SignQuads,
  spec: BerthBoard,
  facing: StationFacing,
  floorZ: number,
  color: string,
  station: string,
  now: ReadonlyMap<string, BerthNow>,
) {
  const { row, head, foot, cap, pad, column } = BERTH_BOARD;
  const [width, , top] = spec.size,
    height = top - foot;
  const [fx, fy] = FACING_DIR[facing];
  const page = board(
    out,
    [spec.at[0] - (fx * THICK_M) / 2, spec.at[1] - (fy * THICK_M) / 2],
    floorZ + foot,
    width,
    height,
    facing,
    signColor(color),
    0,
    false,
  );
  boardLegs(out, spec.at, facing, width, floorZ, foot);
  const left = -width / 2 + pad,
    y0 = height / 2 - head;
  page.text(spec.title, left + 0.16, y0 + 0.18, 0.36, TEXT, { layer: 1 });
  page.text(station.toUpperCase(), width / 2 - 0.34, y0 + 0.2, 0.24, QUIET, {
    align: "right",
    layer: 1,
  });
  page.mark("solid", 0, y0 + 0.02, width - 0.5, 0.03, signColor(color), 1);
  const lines = Math.ceil(spec.rows.length / spec.columns);
  // The names of a column start in line, just after its longest berth.
  const names = Array.from({ length: spec.columns }, (_, c) =>
    Math.max(
      ...spec.rows
        .slice(c * lines, (c + 1) * lines)
        .map(({ berth }) => signTextWidth(berth, cap, "label")),
    ),
  );
  for (const [i, { berth, tile: sign, walk }] of spec.rows.entries()) {
    const x = left + Math.floor(i / lines) * column,
      y = y0 - ((i % lines) + 0.5) * row,
      low = y - cap / 2;
    tile(page, sign, x + 0.36, y, 0.4);
    page.text(berth, x + 0.68, low, cap, TEXT, { layer: 1 });
    const { ship, word, tone } = berthLine(now.get(berth));
    const end = x + column - 0.16;
    page.text(walk, end, y - 0.11, 0.22, QUIET, { align: "right", layer: 1 });
    const says = end - 0.98;
    const long = page.text(word, says, y - 0.11, 0.22, TONE[tone], {
      align: "right",
      layer: 1,
    });
    const from = x + 0.68 + names[Math.floor(i / lines)] + 0.24;
    const space = says - long - 0.16 - from;
    // A little smaller first; letters are lost only after that.
    const size = 0.24 * (signTextScale(ship, 0.24, "label", space, 0.8) ?? 0.8);
    page.text(fitText(ship, size, space), from, y - size / 2, size, TEXT, {
      layer: 1,
    });
    if (i % lines)
      page.mark(
        "solid",
        x + column / 2,
        y + row / 2,
        column - 0.4,
        0.012,
        EDGE,
        1,
      );
  }
}

/** One face of the board of the supply ships: the ship, when it comes, and under it what it brings. */
export function supplyBoard(
  out: SignQuads,
  spec: StationPlan["fixtures"][number],
  facing: StationFacing,
  floorZ: number,
  color: string,
  station: string,
  ships: readonly SupplyNow[],
) {
  const { row, head, foot, pad, width } = SUPPLY_BOARD,
    height = supplyBoardSize(SUPPLY_ROWS)[2] - foot;
  const [fx, fy] = FACING_DIR[facing];
  const page = board(
    out,
    [spec.at[0] - (fx * THICK_M) / 2, spec.at[1] - (fy * THICK_M) / 2],
    floorZ + foot,
    width,
    height,
    facing,
    signColor(color),
    0,
    false,
  );
  boardLegs(out, spec.at, facing, width, floorZ, foot);
  const left = -width / 2 + pad + 0.16,
    right = width / 2 - pad - 0.16,
    y0 = height / 2 - head;
  page.text(
    (spec.text ?? "Supply ships").toUpperCase(),
    left,
    y0 + 0.18,
    0.36,
    TEXT,
    {
      layer: 1,
    },
  );
  page.text(station.toUpperCase(), right, y0 + 0.2, 0.24, QUIET, {
    align: "right",
    layer: 1,
  });
  page.mark("solid", 0, y0 + 0.02, width - 0.5, 0.03, signColor(color), 1);
  for (const [i, ship] of ships.slice(0, SUPPLY_ROWS).entries()) {
    const top = y0 - i * row;
    page.text(ship.name.toUpperCase(), left, top - 0.5, 0.3, TEXT, {
      layer: 1,
    });
    page.text(
      (ship.news === "late" ? `Late, ${ship.when}` : ship.when).toUpperCase(),
      right,
      top - 0.49,
      0.27,
      TONE[ship.news === "late" ? "warn" : "ok"],
      { align: "right", layer: 1 },
    );
    page.text(
      fitText(supplyLine(ship).toUpperCase(), 0.24, right - left),
      left,
      top - 0.85,
      0.24,
      ship.news === "lost" ? TONE.warn : QUIET,
      { layer: 1 },
    );
    if (i) page.mark("solid", 0, top, width - 0.6, 0.012, EDGE, 1);
  }
}
const SUPPLY_ROWS = Object.keys(DELIVERY_ROUTES).length;

/** Over a scanner gate, on both sides: a green arrow, or a red no-entry mark. */
export function gateSign(
  out: SignQuads,
  {
    at,
    rotationDeg,
  }: Pick<StationPlan["fixtures"][number], "at" | "rotationDeg">,
  bottom: number,
  go: boolean,
) {
  const lamp = STATE[go ? "open" : "locked"].color;
  backToBack(
    out,
    at,
    bottom,
    1.1,
    0.9,
    boardFacings(rotationDeg),
    lamp,
    (page) => page.mark(go ? "arrow" : "no-entry", 0, 0, 0.62, 0.62, lamp, 1),
  );
}
