import {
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
  type SignRow,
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
  DRILL_PANEL,
  PLACE_LOOKS,
  type PlaceState,
} from "@sidereal/content/station-panels";
import {
  cornerCut,
  hazardStripes,
  inside,
  PANEL_LOOKS,
  wayOutPage,
  type PanelLook,
  type RowNow,
  type WayOut,
} from "./pages";
import {
  areaTile,
  INK_ABOVE,
  INK_BELOW,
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
  body: Rgba = BODY,
) {
  const [fx, fy] = FACING_DIR[facing];
  const right = [fy, -fx, 0] as const,
    up = [fx * Math.sin(lean), fy * Math.sin(lean), Math.cos(lean)] as const;
  const middle = [
    at[0] + (up[0] * height) / 2,
    at[1] + (up[1] * height) / 2,
    bottom + (up[2] * height) / 2,
  ] as const;
  const page = new SignPage(out, middle, right, up, 0.008, width);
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
    cut = out.painter?.cornerCut(height) ?? cornerCut(height);
  page.note("panel", "panel", [-w, -h, w, h], cut);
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
  if (out.painter) return page;
  page.plate(0, 0, width, height, cut, body);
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
  { text: TEXT, quiet: QUIET, other }: PanelLook,
  now: RowNow,
) {
  const c = SIGN_CELL;
  const width = column * span;
  const twoLines = single && r.cells === 2;
  let pen = x + c.gap + c.arrow / 2;
  if (now.closed)
    page.mark(closedMark(now.closed), pen, y, c.arrow, c.arrow, other, 1);
  else if (!same)
    page.mark(
      "arrow",
      pen,
      y,
      c.arrow * 0.92,
      c.arrow * 0.92,
      now.detour ? other : TEXT,
      1,
      (now.arrow * Math.PI) / 4,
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
    const size = c.tile * 0.84,
      shut = now.closedRooms?.has(more.room);
    tile(
      page,
      shut ? { letter: more.letter, color: "#5b6470" } : more,
      edge - size / 2,
      low,
      size,
    );
    if (shut)
      page.mark("solid", edge - size / 2, low, size, 0.06, other, 4, 0.7);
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
  const long = page.text(
    r.name,
    start,
    y - (c.cap * scale) / 2,
    c.cap * scale,
    now.closed ? QUIET : TEXT,
    { layer: 1 },
  );
  // Struck out.
  if (now.closed)
    page.mark("solid", start + long / 2, y, long + 0.12, 0.055, other, 2);
}
/** Before the name of a place that nobody can go to: its own picture, or the bar. */
const closedMark = (state: PlaceState) =>
  (state === "closed" ? "no-entry" : PLACE_LOOKS[state].mark) as Parameters<
    SignPage["mark"]
  >[0];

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
  body?: Rgba,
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
        body,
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
  now: GuideNow = {},
) {
  const { way, look = PANEL_LOOKS.normal } = now;
  const { sides, at, width, height, bottom, offsetX, offsetY } = overheadBox(
    sign,
    room,
    !!(out.painter && now.strip),
  );
  signFrame(out, frame, floorZ, sign.across[0], room, {
    at,
    width,
    height: height + bottom - SIGN_BOTTOM_M,
    offsetX,
    offsetY,
  });
  backToBack(
    out,
    at,
    floorZ + bottom,
    width,
    height,
    sign.across,
    way ? WHITE : look.stripes ? look.body : signColor(color),
    (page, facing) => {
      if (way) return exitPage(page, width, height, way, facing);
      const { rows } = sides.find((side) => side.facing === facing)!;
      const live = new Map(
        rows.map(({ row }) => [
          row,
          now.row?.(row, facing) ?? { arrow: row.arrow },
        ]),
      );
      if (out.painter)
        return out.painter.paint(page, width, height, signColor(color), {
          kind: "guide",
          rows,
          live,
          iconOf,
          column: sign.cellWidth,
          single: sign.columns === 1,
          strip: now.strip,
          near: !!look.stripes,
        });
      if (look.stripes) hazardStripes(page, width, height);
      for (const placed of rows) {
        // An arrow is shown once for the lines under it, in the same column.
        const above = rows.find(
            (r) => r.line === placed.line - 1 && r.column === placed.column,
          ),
          mine = live.get(placed.row)!,
          over = above && live.get(above.row)!;
        row(
          page,
          placed,
          -width / 2 + PAD_M + placed.column * sign.cellWidth,
          height / 2 - PAD_M - (placed.line + 0.5) * SIGN_CELL.height,
          sign.cellWidth,
          sign.columns === 1,
          !!over &&
            !over.closed &&
            over.arrow === mine.arrow &&
            over.detour === mine.detour,
          placed.row.to.district ? undefined : iconOf(placed.row.to.room),
          look,
          mine,
        );
      }
      // A thin line between two columns.
      if (rows.some((r) => r.column === 1) && rows.every((r) => r.span === 1))
        page.mark("solid", 0, 0.02, 0.02, height - 0.4, EDGE, 1);
    },
    way ? PANEL_LOOKS.evacuation.body : look.body,
  );
}
const WHITE = signColor("#ffffff");
export function exitPage(
  page: SignPage,
  width: number,
  height: number,
  way: WayOut,
  facing: StationFacing,
) {
  if (page.out.painter)
    return page.out.painter.paint(page, width, height, WHITE, {
      kind: "way-out",
      way,
      facing,
    });
  wayOutPage(page, width, height, way, facing);
}
/** What the state of the station makes of a guide. Nothing: its own page. */
export interface GuideNow {
  strip?: { level: "alert" | "notice"; place?: string };
  way?: WayOut;
  look?: PanelLook;
  row?: (row: SignRow, facing: StationFacing) => RowNow;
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
  board: {
    at: StationPoint;
    width: number;
    height: number;
    offsetX: number;
    offsetY: number;
  },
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
      Math.max(
        room[0] + WALL_FACE_M,
        (board.offsetY
          ? Math.min(a[0], b[0], board.at[0] - board.width / 2)
          : Math.min(a[0], b[0])) +
          board.offsetX -
          pad,
      ),
      Math.max(
        room[1] + WALL_FACE_M,
        Math.min(a[1], b[1]) + board.offsetY - pad,
      ),
      z - 0.14,
    ],
    [
      Math.min(
        room[2] - WALL_FACE_M,
        Math.max(a[0], b[0]) + board.offsetX + pad,
      ),
      Math.min(
        room[3] - WALL_FACE_M,
        Math.max(a[1], b[1]) + board.offsetY + pad,
      ),
      z,
    ],
    STEEL,
  );
  for (const [x, y] of posts) {
    if (board.offsetY > 0)
      boxPart(
        out,
        [x - pad, y + 0.07, z - 0.14],
        [x + pad, y + board.offsetY - pad, z],
        STEEL,
      );
    if (board.offsetX < 0)
      boxPart(
        out,
        [x + board.offsetX + pad, y - pad, z - 0.14],
        [x - 0.07, y + pad, z],
        STEEL,
      );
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
  state: PlaceState;
  /** Everybody out: the way from this door. */
  way?: WayOut;
  /** The room the sign is in. */
  room: StationRect;
  /** A hall with bare walls: the name may take one long line. */
  hall?: boolean;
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
  { neon, icon, state, way, room, hall, cutHeight }: DoorSignLook,
) {
  const color = way ? WHITE : signColor(door.tile.color),
    body = way ? PANEL_LOOKS.evacuation.body : BODY;
  const code = door.code.slice(door.code.indexOf("-") + 1);
  if (neon) {
    const { at, bottom, facing, lean, width } = neonBoardPlace(
      door,
      neon,
      room,
      low,
      cutHeight,
    );
    const { height } = NEON_BOARD;
    const page = board(
      out,
      at,
      floorZ + bottom,
      width,
      height,
      facing,
      color,
      lean,
      true,
      body,
    );
    if (way) return exitPage(page, width, height, way, facing);
    // A shop that nobody can enter has no neon: its board says why, as at every other door. One
    // that only does not trade keeps its name.
    if (noNeon(state)) {
      // On one line if there is a size of the state that leaves room for it.
      const ends = [...LOUD_M, STATE_M.word, STATE_M.mark],
        lines = (m: number) => nameBeside(door, width, m)?.lines.length,
        end = ends.find((m) => lines(m) === 1) ?? ends.find(lines);
      return doorPage(
        page,
        door,
        code,
        icon,
        state,
        width,
        height,
        end ?? STATE_M.mark,
      );
    }
    if (out.painter)
      return out.painter.paint(page, width, height, color, {
        kind: "code",
        code,
        state,
        space: NEON_CODE_M,
      });
    const line = width / 2 - NEON_CODE_M,
      { right, half } = inside(width, height),
      space = right - line - 0.12,
      x = right - space / 2,
      cap = Math.min(0.38, space / signTextWidth(code, 1, "label"));
    page.mark("solid", line, 0, 0.02, height - 0.4, EDGE, 1);
    page.text(code, x, half - 0.06 - cap, cap, TEXT, {
      align: "center",
      layer: 1,
    });
    placeState(page, state, x, 0.17 - half, space, 0.34, true);
    return;
  }
  if (low) {
    const { width, height } = DOOR_PLATE,
      facing = opposite(door.facing);
    const page = board(
      out,
      doorPlateAt(door, room),
      floorZ + cutHeight + LOW_BOARD_M,
      width,
      height,
      facing,
      color,
      LEAN,
      true,
      body,
    );
    if (way) return exitPage(page, width, height, way, facing);
    if (out.painter)
      return out.painter.paint(page, width, height, color, {
        kind: "plate",
        badge: door.tile,
        code,
        state,
      });
    // Three fields: whose it is, where it goes, and what is there now.
    const { left, right } = inside(width, height),
      size = 0.42,
      gap = 0.12,
      from = left + size + gap,
      to = right - size - gap,
      cap = Math.min(0.36, (to - from) / signTextWidth(code, 1, "label"));
    tile(page, door.tile, left + size / 2, 0, size);
    page.text(code, (from + to) / 2, -cap / 2, cap, TEXT, {
      align: "center",
      layer: 1,
    });
    placeState(page, state, right - size / 2, 0, size, size);
    return;
  }
  // Over the opening: picture, name and code, and at the end what the place behind it is now.
  // As wide as the opening, and wider when the name needs it. The state never changes the size.
  const [from, to] = signWallSpan(door, room),
    most = Math.min(9, to - from);
  let width = most,
    end: number = STATE_M.mark,
    name: ReturnType<typeof signNameLines>;
  for (end of [STATE_M.word, STATE_M.mark]) {
    width = Math.min(most, Math.max(2.8, Math.min(8, door.width + 1.6)));
    name = nameBeside(door, width, end);
    while (!name && width < most) {
      width = Math.min(most, width + 0.5);
      name = nameBeside(door, width, end);
    }
    if (name) break;
  }
  for (let wide = width; hall && wide < most;) {
    wide = Math.min(most, wide + 0.25);
    const line = nameBeside(door, wide, end);
    if (line?.lines.length !== 1) continue;
    [width, name] = [wide, line];
    break;
  }
  const rows = Math.max(name?.lines.length ?? 0, 1),
    height = (rows > 1 ? 1.58 : 1.12) + (out.painter ? 0.14 : 0);
  // What keeps people out is as large as the name leaves room for.
  if (PLACE_LOOKS[state].loud)
    end =
      LOUD_M.find((m) => nameBeside(door, width, m)?.lines.length === rows) ??
      end;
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
    true,
    body,
  );
  if (way) return exitPage(page, width, height, way, door.facing);
  doorPage(page, door, code, icon, state, width, height, end);
}
/** Letters of a name on one line and on two, and from one line to the next. */
const NAME_M = [0.46, 0.4] as const,
  /** From the heads of its letters to their feet, in parts of a capital. */
  LINE = 1 + INK_ABOVE + INK_BELOW,
  LINES_APART_M = 0.035,
  CODE_M = 0.2;
/** What a door's board needs beside its name and state: margins, picture and the gaps between. */
const BESIDE_M = 1.9;
/** The name of a door as it fits beside the picture and a state of this width. */
const nameBeside = (door: StationDoorSign, width: number, end: number) =>
  signNameLines(door.name, NAME_M[0], width - BESIDE_M - end);
/** Picture, name and code, and at the end the state of the place behind the door. */
function doorPage(
  page: SignPage,
  door: StationDoorSign,
  code: string,
  icon: string,
  state: PlaceState,
  width: number,
  height: number,
  end: number,
) {
  const { lines, scale } = nameBeside(door, width, end) ?? {
    lines: [],
    scale: 1,
  };
  if (page.out.painter)
    return page.out.painter.paint(
      page,
      width,
      height,
      signColor(door.tile.color),
      {
        kind: "door",
        badge: { ...door.tile, icon },
        lines,
        scale,
        code,
        state,
        end,
      },
    );
  const { left, right, half } = inside(width, height),
    size = Math.min(0.9, half * 2);
  tile(page, door.tile, left + size / 2, 0, size, icon);
  const x = left + size + 0.16,
    // Name and code together stand in the middle.
    tall = LINE * lines.length,
    foot = CODE_M + 0.05 + LINES_APART_M * (lines.length - 1),
    cap = Math.min(
      NAME_M[0] * scale,
      NAME_M[lines.length > 1 ? 1 : 0],
      (half * 2 - foot) / tall,
    ),
    all = cap * tall + foot;
  if (lines.length) {
    const top = all / 2 - cap * (1 + INK_ABOVE);
    lines.forEach((line, i) =>
      page.text(line, x, top - i * (cap * LINE + LINES_APART_M), cap, TEXT, {
        layer: 1,
      }),
    );
    page.text(code, x, -all / 2, CODE_M, QUIET, { layer: 1 });
  } else page.text(code, x, -0.12, 0.24, TEXT, { layer: 1 });
  placeState(page, state, right - end / 2, 0, end, half * 2 - 0.06);
}
/** At the end of a door's board: picture and word, or the picture alone where the wall is short. */
const STATE_M = { word: 2.1, mark: 0.72 } as const,
  /** What keeps people out, widest first. */
  LOUD_M = [3.4, 3, 2.6] as const;
/** Nobody can go in: the board of the shop says why, large, in place of its neon. */
export const noNeon = (state: PlaceState) =>
  state !== "closed" && PLACE_LOOKS[state].loud;
/** What the place behind a door is now: a picture of its own, a word and a colour. */
function placeState(
  page: SignPage,
  state: PlaceState,
  x: number,
  y: number,
  width: number,
  height: number,
  /** Beside the neon of a shop everything is small, without a plate. */
  quiet = false,
) {
  const { color, word, short, mark, ...look } = PLACE_LOOKS[state],
    loud = look.loud && !quiet,
    lamp = signColor(color),
    ink = loud ? INK : lamp,
    picture = mark as Parameters<SignPage["mark"]>[0];
  if (loud)
    page.plate(x, y, width, height, Math.min(0.14, height * 0.22), lamp, 1);
  const size = Math.min(height * 0.74, 0.56, width * 0.8);
  // Room for the word beside the picture?
  const space = width - size - (loud ? 0.36 : 0.12),
    cap = Math.min(loud ? 0.4 : 0.28, height * (quiet ? 0.6 : 0.5)),
    least = Math.min(0.2, height * 0.36);
  const say = [word, short].find(
    (w) => space > 0 && signTextWidth(w, least, "label") <= space,
  );
  if (!say) return page.mark(picture, x, y, size, size, ink, 2);
  const fits = Math.min(cap, (cap * space) / signTextWidth(say, cap, "label")),
    long = size + 0.12 + signTextWidth(say, fits, "label"),
    from = x - long / 2;
  page.mark(picture, from + size / 2, y, size, size, ink, 2);
  page.text(say, from + size + 0.12, y - fits / 2, fits, ink, { layer: 2 });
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
/** The panel in the security room: what it does, or that it is on. */
export function drillPanel(
  out: SignQuads,
  spec: { at: StationPoint },
  facing: StationFacing,
  floorZ: number,
  color: string,
  way?: WayOut,
) {
  const { width, height, foot } = DRILL_PANEL,
    amber = PANEL_LOOKS.normal.other;
  const page = board(
    out,
    spec.at,
    floorZ + foot,
    width,
    height,
    facing,
    way ? WHITE : signColor(color),
    0,
    false,
    way && PANEL_LOOKS.evacuation.body,
  );
  boardLegs(out, spec.at, facing, width + 0.7, floorZ, foot);
  if (out.painter)
    return out.painter.paint(page, width, height, signColor(color), {
      kind: "drill",
      on: way ? (way.drill ? "drill" : "evacuation") : undefined,
    });
  const { left, right } = inside(width, height),
    size = 0.46,
    from = left + size + 0.12;
  page.mark("run", left + size / 2, 0, size, size, way ? WHITE : amber, 1);
  const lines = way
    ? [way.drill ? "DRILL ON" : "EVACUATION", way.drill ? "End it here" : ""]
    : ["DRILL", "Everybody out"];
  for (const [i, line] of lines.entries()) {
    const cap = Math.min(
      i ? 0.12 : 0.2,
      (right - from) / Math.max(0.01, signTextWidth(line, 1, "label")),
    );
    const color = way ? WHITE : i ? QUIET : TEXT;
    page.text(line, from, i ? -0.2 : 0.03, cap, color, { layer: 1 });
  }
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
  way?: WayOut,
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
    way ? WHITE : signColor(color),
    0,
    false,
    way && PANEL_LOOKS.evacuation.body,
  );
  boardLegs(out, spec.at, facing, width, floorZ, foot);
  if (way) return exitPage(page, width, height, way, facing);
  if (out.painter)
    return out.painter.paint(page, width, height, signColor(color), {
      kind: "berths",
      spec,
      station,
      now,
    });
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
  way?: WayOut,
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
    way ? WHITE : signColor(color),
    0,
    false,
    way && PANEL_LOOKS.evacuation.body,
  );
  boardLegs(out, spec.at, facing, width, floorZ, foot);
  if (way) return exitPage(page, width, height, way, facing);
  if (out.painter)
    return out.painter.paint(page, width, height, signColor(color), {
      kind: "supply",
      station,
      title: spec.text ?? "Supply ships",
      ships: ships.slice(0, SUPPLY_ROWS),
    });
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
  const lamp = signColor(PLACE_LOOKS[go ? "open" : "locked"].color);
  backToBack(
    out,
    at,
    bottom,
    1.1,
    0.9,
    boardFacings(rotationDeg),
    lamp,
    (page) =>
      out.painter
        ? out.painter.paint(page, 1.1, 0.9, lamp, { kind: "gate", go })
        : page.mark(go ? "arrow" : "no-entry", 0, 0, 0.62, 0.62, lamp, 1),
  );
}
