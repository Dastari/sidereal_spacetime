import {
  layoutSignRows,
  signNameLines,
  type PlacedRow,
} from "@sidereal/content/station-sign-layout";
import { SIGN_CELL, signTextScale } from "@sidereal/content/station-sign-text";
import type { StationPoint, StationRect } from "@sidereal/content/station-plan";
import type {
  SignTile,
  StationDoorSign,
  StationFacing,
  StationSign,
} from "@sidereal/content/station-wayfinding";
import { FACING_DIR } from "@sidereal/sim/station-floor-signs";
import { SignPage, signColor, type Rgba, type SignQuads } from "./quads";

const BODY = signColor("#0a0e15"),
  EDGE = signColor("#2a3039"),
  TEXT = signColor("#f4f7fa"),
  QUIET = signColor("#b9c3cf"),
  INK = signColor("#0b0e13");
/** Signs lean back a little, towards the camera above. */
const LEAN = (18 * Math.PI) / 180;
const THICK_M = 0.12;
const PAD_M = 0.14;
/** Underside of the overhead signs: well above a tall person. */
const OVERHEAD_M = 2.45;
export const WALL_SIDE_M = 0.4;

/** What a door lets you do now. Colour, word and picture say it together. */
export type SignDoorState = "open" | "locked" | "staff";
const STATE: Record<SignDoorState, { color: Rgba; word: string }> = {
  open: { color: signColor("#46d17a"), word: "OPEN" },
  locked: { color: signColor("#ff5148"), word: "LOCKED" },
  staff: { color: signColor("#f2b52c"), word: "STAFF ONLY" },
};

/** A flat box standing at `at` and facing a reader who looks along `facing`. */
function board(
  out: SignQuads,
  at: StationPoint,
  bottom: number,
  width: number,
  height: number,
  facing: StationFacing,
  edge: Rgba,
  lean = LEAN,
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
  // Top, bottom and sides of the case, then its face.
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
  const [w, h] = [width / 2, height / 2];
  out.quad(
    [p(-w, h, 0), p(w, h, 0), p(w, h, THICK_M), p(-w, h, THICK_M)],
    solid,
    EDGE,
    up,
  );
  for (const s of [-1, 1] as const)
    out.quad(
      [
        p(s * w, -h, 0),
        p(s * w, -h, THICK_M),
        p(s * w, h, THICK_M),
        p(s * w, h, 0),
      ],
      solid,
      EDGE,
      [right[0] * s, right[1] * s, 0],
    );
  page.mark("solid", 0, 0, width, height, BODY);
  // A lit edge along the bottom, in the area's colour.
  page.mark("solid", 0, -h + 0.035, width, 0.07, edge, 1);
  return page;
}

function tile(
  page: SignPage,
  { letter, color }: Pick<SignTile, "letter" | "color">,
  x: number,
  y: number,
  size: number,
) {
  page.mark("round", x, y, size, size, signColor(color), 1);
  const cap = size * 0.62;
  page.text(letter, x, y - cap / 2, cap, INK, { align: "center", layer: 2 });
}

/** One line: arrow, tile, name, and what is at the right-hand edge. */
function row(
  page: SignPage,
  { row: r, span }: PlacedRow,
  x: number,
  y: number,
  column: number,
  single: boolean,
) {
  const c = SIGN_CELL;
  const width = column * span;
  const twoLines = single && r.cells === 2;
  let pen = x + c.gap + c.arrow / 2;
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
  tile(page, r.tile, pen, y, c.tile);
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

/** An overhead direction sign, turned to the side the camera is on. */
export function overheadSign(
  out: SignQuads,
  sign: StationSign,
  facing: StationFacing,
  room: StationRect,
  floorZ: number,
  color: string,
) {
  const { rows, lines } = layoutSignRows(sign.faces[facing].rows, sign.columns);
  const width = sign.columns * sign.cellWidth + PAD_M * 2,
    height = lines * SIGN_CELL.height + PAD_M * 2;
  // Turned a quarter it may reach a wall: slide it along itself.
  const axis = facing % 2,
    at: [number, number] = [...sign.at];
  const half = width / 2 + WALL_SIDE_M;
  const [lo, hi] = [room[axis] + half, room[axis + 2] - half];
  at[axis] = lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, at[axis]));
  const page = board(
    out,
    at,
    floorZ + OVERHEAD_M,
    width,
    height,
    facing,
    signColor(color),
  );
  for (const placed of rows)
    row(
      page,
      placed,
      -width / 2 + PAD_M + placed.column * sign.cellWidth,
      height / 2 - PAD_M - (placed.line + 0.5) * SIGN_CELL.height,
      sign.cellWidth,
      sign.columns === 1,
    );
  // A thin line between two columns.
  if (rows.some((r) => r.column === 1) && rows.every((r) => r.span === 1))
    page.mark("solid", 0, 0.02, 0.02, height - 0.4, EDGE, 1);
}

/**
 * The sign of a door. On the wall the camera looks at it is a header over the
 * opening; on a side wall it is a blade that stands out from the wall; on the
 * near wall, which is cut low, a small plate on top of the wall.
 */
export function doorSign(
  out: SignQuads,
  door: StationDoorSign,
  view: StationFacing,
  floorZ: number,
  cutHeight: number,
  /** A neon hangs above: only the code and the state below it. */
  neon: boolean,
  state: SignDoorState,
) {
  const color = signColor(door.tile.color);
  const turn = (door.facing - view + 4) % 4;
  const code = door.code.slice(door.code.indexOf("-") + 1);
  const { color: lamp, word } = STATE[state];
  const [fx, fy] = FACING_DIR[door.facing];
  if (turn === 0) {
    // Over the opening, flat on the wall.
    const width = Math.max(2.6, Math.min(7, door.width + 1.2));
    const text = neon ? undefined : signNameLines(door.name, 0.36, width - 1.5);
    const lines = text?.lines ?? [code];
    const height = 0.42 + lines.length * 0.46;
    const at: StationPoint = [door.at[0] - fx * 0.32, door.at[1] - fy * 0.32];
    const page = board(out, at, floorZ + 2.5, width, height, view, color, 0.1);
    const top = height / 2 - 0.12;
    tile(page, door.tile, -width / 2 + 0.42, top - 0.27, 0.54);
    lines.forEach((line, i) =>
      page.text(
        line,
        -width / 2 + 0.86,
        top - 0.42 - i * 0.46,
        0.36 * (text?.scale ?? 1),
        TEXT,
        { layer: 1 },
      ),
    );
    page.text(code, width / 2 - 0.12, -height / 2 + 0.13, 0.17, QUIET, {
      align: "right",
      layer: 1,
    });
    page.mark(
      "round",
      -width / 2 + 0.98,
      -height / 2 + 0.215,
      0.22,
      0.17,
      lamp,
      1,
    );
    page.text(word, -width / 2 + 1.18, -height / 2 + 0.13, 0.17, lamp, {
      layer: 1,
    });
    return;
  }
  const near = turn === 2;
  const width = near ? 1.5 : 1.35,
    height = near ? 0.72 : 1.18;
  const beside = door.width / 2 + width / 2 + 0.25;
  const [sx, sy] = door.axis === "x" ? [1, 0] : [0, 1];
  const [vx, vy] = FACING_DIR[view];
  // Beside the opening: on a side wall behind it as the camera sees it.
  const side = near ? 1 : Math.sign(sx * vx + sy * vy) || 1;
  const along = near ? beside : door.width / 2 + 0.3;
  const off = near ? 0 : width / 2 + 0.2;
  const at: StationPoint = [
    door.at[0] + sx * side * along - fx * off,
    door.at[1] + sy * side * along - fy * off,
  ];
  const page = board(
    out,
    at,
    floorZ + (near ? cutHeight + 0.05 : 2.2),
    width,
    height,
    view,
    color,
  );
  if (near) {
    tile(page, door.tile, -width / 2 + 0.32, 0.04, 0.44);
    page.text(code, 0.24, -0.13, 0.36, TEXT, { align: "center", layer: 1 });
    page.mark("solid", width / 2 - 0.05, 0.035, 0.1, height - 0.07, lamp, 1);
    return;
  }
  page.text(code, 0, 0.1, 0.36, TEXT, { align: "center", layer: 1 });
  page.mark(
    state === "open" ? "round" : state === "locked" ? "no-entry" : "shield",
    0,
    -0.26,
    state === "open" ? 0.34 : 0.4,
    state === "open" ? 0.14 : 0.4,
    lamp,
    1,
  );
}
