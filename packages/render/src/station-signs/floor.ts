import type { StationPoint } from "@sidereal/content/station-plan";
import { signTextWidth } from "@sidereal/content/station-sign-text";
import {
  FLOOR_LINE_WIDTH_M,
  type SignArrow,
  type StationFacing,
} from "@sidereal/content/station-wayfinding";
import {
  FACING_DIR,
  FLOOR_CAPS,
  FLOOR_ICON_M,
  FLOOR_LETTER_WIDTH,
  floorPrintSize,
  type FloorBand,
  type FloorPrint,
  type FloorRun,
} from "@sidereal/sim/station-floor-signs";
import {
  areaTile,
  MINT,
  SignPage,
  signColor,
  type Rgba,
  type SignQuads,
} from "./quads";

const PAINT = signColor("#e9edf1"),
  FIELD = signColor("#12151a", 0.92),
  DARK = signColor("#0b1018"),
  RED = signColor("#d8433c"),
  YELLOW = signColor("#f2b52c"),
  BLACK = signColor("#15181d");

/** Joined strip along a path, `offset` metres to its left. */
export function ribbon(
  out: SignQuads,
  points: readonly StationPoint[],
  width: number,
  color: Rgba,
  z: number,
  offset = 0,
  extend = 0,
) {
  const n = points.length;
  const left: StationPoint[] = [],
    right: StationPoint[] = [];
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)],
      b = points[i],
      c = points[Math.min(n - 1, i + 1)];
    const before = i ? unit(a, b) : unit(b, c),
      after = i < n - 1 ? unit(b, c) : before;
    // Mitre: along the middle of both normals, longer in a sharper bend.
    const nx = -(before[1] + after[1]),
      ny = before[0] + after[0];
    const scale = 2 / Math.max(0.5, nx * nx + ny * ny);
    const m: StationPoint = [nx * scale, ny * scale];
    const push = i === 0 ? -extend : i === n - 1 ? extend : 0;
    const p: StationPoint = [b[0] + before[0] * push, b[1] + before[1] * push];
    left.push([
      p[0] + m[0] * (offset + width / 2),
      p[1] + m[1] * (offset + width / 2),
    ]);
    right.push([
      p[0] + m[0] * (offset - width / 2),
      p[1] + m[1] * (offset - width / 2),
    ]);
  }
  const uv = out.atlas.mark("solid");
  for (let i = 0; i + 1 < n; i++)
    out.quad(
      [
        [...right[i], z],
        [...right[i + 1], z],
        [...left[i + 1], z],
        [...left[i], z],
      ],
      uv,
      color,
      [0, 0, 1],
    );
}
function unit(a: StationPoint, b: StationPoint): StationPoint {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
}

export function floorRuns(
  out: SignQuads,
  runs: readonly FloorRun[],
  z: number,
) {
  // Dark borders first, so lines side by side read as separate lines.
  for (const run of runs)
    ribbon(out, run.points, FLOOR_LINE_WIDTH_M + 0.16, DARK, z, 0, 0.06);
  for (const run of runs) {
    ribbon(out, run.points, FLOOR_LINE_WIDTH_M, signColor(run.tile.color), z);
  }
}

/** Yellow and black keep-clear stripes. */
export function floorBand(out: SignQuads, band: FloorBand, z: number) {
  const points = band.closed ? [...band.points, band.points[0]] : band.points;
  const uv = out.atlas.mark("stripe"),
    w = band.width,
    solid = out.atlas.mark("solid");
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]),
      u = unit(a, b),
      l: StationPoint = [-u[1], u[0]];
    const at = (s: number, t: number) =>
      [a[0] + u[0] * s + l[0] * t, a[1] + u[1] * s + l[1] * t, z] as const;
    // Closed frames meet in a mitre; open strips end square.
    const cut = band.closed ? w : 0;
    out.quad(
      [at(0, 0), at(d, 0), at(d - cut, w), at(cut, w)],
      solid,
      BLACK,
      [0, 0, 1],
    );
    const from = cut,
      to = d - cut,
      n = Math.max(1, Math.round((to - from) / (w * 1.5))),
      step = (to - from) / n;
    for (let k = 0; k < n; k++)
      out.quad(
        [
          at(from + k * step, 0.05),
          at(from + (k + 1) * step, 0.05),
          at(from + (k + 1) * step, w - 0.05),
          at(from + k * step, w - 0.05),
        ],
        uv,
        YELLOW,
        [0, 0, 1],
      );
  }
}

/**
 * @param view turns prints to one side of the station, for a camera that looks
 * that way. Left out, each print faces the person who walks up to it.
 */
export function floorPrint(
  out: SignQuads,
  given: FloorPrint,
  z: number,
  view?: StationFacing,
) {
  let print = given;
  const facing = view ?? print.facing;
  const turned = (facing - print.facing + 4) % 2 === 1;
  // Turned a quarter, the print must still fit the floor kept free for it.
  const fit = () => {
    const [w, d] = floorPrintSize(print);
    return turned
      ? Math.min(print.scale, print.depth / w, print.width / d)
      : print.scale;
  };
  // An arrow and a letter to read say more than a name too small to.
  if (fit() < 0.6 && print.name && (print.code || print.arrow !== undefined))
    print = { ...print, name: undefined };
  const scale = fit(),
    [, d0] = floorPrintSize(print);
  const [fx, fy] = FACING_DIR[facing];
  const page = new SignPage(
    out,
    [print.at[0], print.at[1], z],
    [fy, -fx, 0],
    [fx, fy, 0],
  );
  const c = FLOOR_CAPS,
    k = FLOOR_LETTER_WIDTH;
  const tint = signColor(print.tile.color);
  if (print.field > 0) {
    // One plate field painted darker, so the pale code stands out on any floor.
    const [w0] = floorPrintSize(print);
    const [w, d] = turned
      ? [w0 * scale, d0 * scale]
      : [print.width, print.depth];
    page.plate(0, 0, w + print.field * 2, d + print.field * 2, 0.34, FIELD);
  }
  let y = (d0 * scale) / 2;
  const line = (d: number) => {
    const bottom = y - d * scale;
    y = bottom - 0.24 * scale;
    return bottom;
  };
  if (print.arrow !== undefined) {
    const bottom = line(1.1);
    const arrow = ((print.arrow + 2 * (print.facing - facing) + 16) %
      8) as SignArrow;
    page.mark(
      "arrow",
      0,
      bottom + 0.55 * scale,
      1.1 * scale,
      1.1 * scale,
      PAINT,
      0,
      (arrow * Math.PI) / 4,
    );
  }
  if (print.icon && !print.code) {
    const bottom = line(1.7);
    page.mark(
      print.icon,
      0,
      bottom + 0.85 * scale,
      1.35 * scale,
      1.7 * scale,
      print.icon === "no-entry" ? RED : PAINT,
    );
  }
  if (print.code) {
    const medical = print.icon === "medical";
    const bottom = line(c.code),
      beside = print.icon ? FLOOR_ICON_M + 0.3 : 0,
      width = printWidth(print.code, c.code * k) + beside;
    if (print.icon)
      page.mark(
        print.icon,
        (-width / 2 + FLOOR_ICON_M / 2) * scale,
        bottom + (c.code / 2) * scale,
        FLOOR_ICON_M * scale,
        // The medical mark is never stretched, even on the floor.
        (medical ? FLOOR_ICON_M : c.code * 0.92) * scale,
        medical ? MINT : PAINT,
      );
    page.text(print.code, (beside / 2) * scale, bottom, c.code * scale, PAINT, {
      align: "center",
      stretch: k,
      font: "stencil",
    });
  }
  if (!print.name && print.kind === "way") {
    const bottom = line(c.way);
    areaTile(
      page,
      print.tile,
      0,
      bottom + (c.way / 2) * scale,
      [0.8 * scale, (c.way + 0.26) * scale],
      c.way * scale,
      { stretch: k },
    );
  }
  if (print.name) {
    const cap = print.kind === "way" ? c.way : c.name;
    const bottom = line(cap);
    const name = print.name.toUpperCase();
    if (print.kind === "way") {
      // The area's own letter and colour, then its name.
      const width = printWidth(name, cap * k) * scale;
      const x = -(width + 0.95 * scale) / 2;
      areaTile(
        page,
        print.tile,
        x + 0.4 * scale,
        bottom + (cap / 2) * scale,
        [0.8 * scale, (cap + 0.26) * scale],
        cap * scale,
        { stretch: k },
      );
      page.text(name, x + 0.95 * scale, bottom, cap * scale, PAINT, {
        stretch: k,
      });
    } else
      page.text(name, 0, bottom, cap * scale, PAINT, {
        align: "center",
        stretch: k,
      });
  }
  for (const stop of print.stops ?? []) {
    const bottom = line(0.85),
      mid = bottom + 0.42 * scale,
      width = (1.5 + stop.tiles.length * 0.72) * scale;
    let x = -width / 2;
    page.mark(
      "up",
      x + 0.3 * scale,
      mid,
      0.55 * scale,
      0.6 * scale,
      PAINT,
      0,
      stop.up ? 0 : Math.PI,
    );
    page.text(
      String(stop.deck),
      x + 0.72 * scale,
      mid - 0.34 * scale,
      0.68 * scale,
      PAINT,
      {
        stretch: k,
      },
    );
    x += 1.5 * scale;
    for (const tile of stop.tiles) {
      areaTile(
        page,
        tile,
        x + 0.3 * scale,
        mid,
        [0.62 * scale, 0.85 * scale],
        0.56 * scale,
        { stretch: k },
      );
      x += 0.72 * scale;
    }
  }
  if (print.kind !== "deck" && print.kind !== "lane") {
    const bottom = line(0.34);
    const color =
      print.kind === "way" ? tint : print.kind === "room" ? RED : tint;
    page.mark(
      "slashes",
      0,
      bottom + 0.17 * scale,
      1.8 * scale,
      0.34 * scale,
      color,
    );
  }
}
const printWidth = (text: string, cap: number) =>
  signTextWidth(text, cap, "label");
