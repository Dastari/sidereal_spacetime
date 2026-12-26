/**
 * Pages that a panel shows instead of its own when the state of the station says so, and the look of
 * a guide in each state. A panel keeps its case, its place and its size: only the page changes.
 */
import type { PlaceState } from "@sidereal/content/station-panels";
import type { StationPoint } from "@sidereal/content/station-plan";
import { signTextWidth } from "@sidereal/content/station-sign-text";
import {
  signArrow,
  type SignArrow,
  type StationFacing,
} from "@sidereal/content/station-wayfinding";
import { pictureInk, signColor, type Rgba, type SignPage } from "./quads";

const WHITE = signColor("#ffffff"),
  INK = signColor("#0b0e13");
/** Letters, quiet letters and arrows on a body. Words, pictures and arrows change with the colour. */
export interface PanelLook {
  body: Rgba;
  text: Rgba;
  quiet: Rgba;
  /** A way that is not the usual one now, and the mark of a place that is closed. */
  other: Rgba;
  /** Black stripes along the edges. */
  stripes?: boolean;
}
export const PANEL_LOOKS: Record<"normal" | "alert" | "evacuation", PanelLook> =
  {
    normal: {
      body: signColor("#0a0e15"),
      text: signColor("#f4f7fa"),
      quiet: signColor("#b9c3cf"),
      other: signColor("#ffb52c"),
    },
    alert: {
      body: signColor("#f5a30f"),
      text: INK,
      quiet: signColor("#3d2a06"),
      other: signColor("#a3000c"),
      stripes: true,
    },
    evacuation: {
      body: signColor("#cf0b18"),
      text: WHITE,
      quiet: signColor("#ffd9d6"),
      other: WHITE,
    },
  };

/** A line of a guide, now. */
export interface RowNow {
  arrow: SignArrow;
  /** Nobody gets there. */
  closed?: PlaceState;
  /** The usual way is shut: this one goes round. */
  detour?: boolean;
  /** Rooms among its letters that nobody gets to. */
  closedRooms?: ReadonlySet<string>;
}

/** The way out from one panel. Without `aim` there is none now. */
export interface WayOut {
  at: StationPoint;
  aim?: StationPoint;
  metres: number;
  /** The berth it ends at. */
  exit: string;
  toDeck?: number;
  drill: boolean;
}

/** The least that anything on a panel keeps from its edge, metres: the frame takes 0.06 of it. */
export const SIGN_MARGIN_M = 0.11;
/** Less on the narrow strip over a rack. */
export const signMargin = (height: number) =>
  Math.min(SIGN_MARGIN_M, height * 0.2);
/** How much of its corners is cut off a panel. */
export const cornerCut = (height: number) => Math.min(0.24, height * 0.24);
/** The part of a panel that may be written on: clear of the frame, and of the cut corners too. */
export function inside(width: number, height: number) {
  const my = Math.min(0.2, Math.max(signMargin(height), height * 0.1)),
    mx = Math.max(my, cornerCut(height) + 0.13 - my);
  return { left: mx - width / 2, right: width / 2 - mx, half: height / 2 - my };
}

/** Black stripes along the upper and lower edge of a panel, within its frame. */
export function hazardStripes(page: SignPage, width: number, height: number) {
  const h = 0.07,
    pitch = 0.17,
    n = Math.floor((width - 0.7) / pitch);
  for (const side of [-1, 1])
    for (let i = 0; i < n; i++)
      page.mark(
        "stripe",
        (i - (n - 1) / 2) * pitch,
        side * (height / 2 - 0.075 - h / 2),
        pitch,
        h,
        INK,
        1,
      );
}

const CAP = "label" as const;
/** Three arrows, one behind the other; they light up in turn. This is the room they take for a
 * size of 1, and the step from one to the next. */
export function arrowRow(arrow: SignArrow) {
  const turn = (arrow * Math.PI) / 4,
    spread = arrow % 4 === 2 ? 0.56 : 0.42,
    [dx, dy] = [Math.sin(turn) * spread, Math.cos(turn) * spread],
    [x0, y0, x1, y1] = pictureInk("chevron", turn),
    [wide, high] = [Math.abs(dx), Math.abs(dy)];
  return {
    ...{ turn, dx, dy, x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
    width: x1 - x0 + wide * 2,
    height: y1 - y0 + high * 2,
  };
}
export function runningArrows(
  page: SignPage,
  x: number,
  y: number,
  size: number,
  { turn, dx, dy, ...middle }: ReturnType<typeof arrowRow>,
  color: Rgba,
) {
  const { out } = page;
  for (let i = 0; i < 3; i++) {
    out.turn = i / 3;
    page.mark(
      "chevron",
      x + ((i - 1) * dx - middle.x) * size,
      y + ((i - 1) * dy - middle.y) * size,
      size,
      size,
      color,
      1,
      turn,
    );
  }
  out.turn = -1;
}

const metres = (m: number) => `${Math.max(5, Math.round(m / 5) * 5)} m`;
/** The second line against the first, and the plate behind a word on it against its letters. */
const SMALL = 0.62,
  PLATE_HIGH = 1.5,
  /** Between the two lines, in parts of the first. */
  LINES_APART = 0.24,
  /** Both lines together, in parts of the first. */
  TWO_LINES = 1 + LINES_APART + SMALL * PLATE_HIGH,
  /** Letters of the first line smaller than this are not worth a picture beside them. */
  LEAST_CAP_M = 0.3;

/**
 * The same page on every panel, from the plate beside a door to the wall of departures: running
 * arrows, somebody who runs out of a door, "WAY OUT" and the metres left. Each has a field of its
 * own, and words shrink to theirs. What has no room is left out, the arrows last.
 */
export function wayOutPage(
  page: SignPage,
  width: number,
  height: number,
  way: WayOut,
  facing: StationFacing,
) {
  const { text } = PANEL_LOOKS.evacuation,
    { left, right, half } = inside(width, height),
    high = half * 2,
    gap = Math.max(0.16, high * 0.18),
    arrow = way.aim && signArrow(way.at, way.aim, facing);
  const deck = way.toDeck === undefined ? "" : `DECK ${way.toDeck}`;
  const words =
      arrow === undefined
        ? { first: "WAIT HERE", second: "NO WAY OUT YET", code: "" }
        : {
            first: "WAY OUT",
            second: deck || metres(way.metres),
            code: way.exit,
          },
    { drill } = way;
  // A board that is nearly square: the arrows above, the words over its whole width.
  const board = height > 1.9 && width < height * 2.7,
    top = board ? high * 0.46 : high,
    y = half - top / 2;
  const row = arrow === undefined ? undefined : arrowRow(arrow),
    size = row
      ? Math.min(
          (top * 0.8) / row.height,
          (top * 1.6) / row.width,
          ((right - left) * (board ? 0.6 : 0.46)) / row.width,
        )
      : 0,
    block = row ? row.width * size : 0,
    icon = Math.min(top, 1.9) * 0.86,
    // One line only on what is as low as the plate beside a door.
    two = height > 1.25;
  const wide = (cap: number) =>
    two
      ? Math.max(
          signTextWidth(words.first, cap, CAP),
          secondLine(undefined, words, drill, cap * SMALL),
        )
      : signTextWidth(words.first, cap, CAP);
  let lo = left,
    hi = right;
  // The arrows stand on the side they lead to, and the runner beside them.
  const fromRight = arrow !== undefined && arrow > 0 && arrow < 4;
  const take = (w: number) => {
    const x = fromRight ? hi - w / 2 : lo + w / 2;
    if (fromRight) hi -= w + gap;
    else lo += w + gap;
    return x;
  };
  const runs =
    board ||
    hi - lo - (block && block + gap) - icon - gap >=
      wide(Math.min(LEAST_CAP_M, (high / TWO_LINES) * 0.8));
  if (board) {
    const free = hi - lo - icon - (block && block + gap);
    lo += free / 2;
    hi -= free / 2;
  }
  if (row) runningArrows(page, take(block), y, size, row, text);
  if (runs)
    page.mark(
      arrow === undefined ? "warn" : "run",
      take(icon),
      y,
      icon,
      icon,
      text,
      1,
    );
  if (board) [lo, hi] = [left, right];
  const space = hi - lo;
  if (space < 0.4) return;
  if (two) {
    const tall = board ? high - top - gap : high,
      big = Math.min(tall / TWO_LINES, 1, space / wide(1)),
      small = big * SMALL,
      // The middle of both lines, and the foot of the first.
      middle = board ? tall / 2 - half : 0,
      foot = middle + (big * TWO_LINES) / 2 - big;
    page.text(words.first, lo, foot, big, text, { layer: 1 });
    secondLine(
      page,
      words,
      drill,
      small,
      lo,
      foot - big * LINES_APART - (small * (1 + PLATE_HIGH)) / 2,
    );
    return;
  }
  // One line. On the smallest plate only the metres.
  const cap = Math.min(0.5, high * 0.58),
    long = signTextWidth(words.first, cap, CAP) + cap * 0.8,
    rest =
      arrow === undefined
        ? 0
        : secondLine(undefined, { ...words, code: "" }, drill, cap * 0.85),
    part = Math.min(1, space / (long + rest));
  if (part < 0.55) {
    const c = Math.min(
      0.4,
      high * 0.6,
      space / signTextWidth(words.second, 1, CAP),
    );
    page.text(words.second, (lo + hi) / 2, -c / 2, c, text, {
      align: "center",
      layer: 1,
    });
    return;
  }
  page.text(words.first, lo, (-cap / 2) * part, cap * part, text, { layer: 1 });
  if (rest)
    secondLine(
      page,
      { ...words, code: "" },
      drill,
      cap * 0.85 * part,
      hi - rest * part,
      -cap * 0.425 * part,
    );
}

/** The metres, the gate and, in a drill, that it is one. Tells how wide it is; without a page it
 * only measures. */
function secondLine(
  page: SignPage | undefined,
  { second, code }: { second: string; code: string },
  drill: boolean,
  cap: number,
  x = 0,
  y = 0,
) {
  const { text, body } = PANEL_LOOKS.evacuation;
  let pen = x + signTextWidth(second, cap, CAP);
  page?.text(second, x, y, cap, text, { layer: 1 });
  const badge = (say: string, plate: Rgba, ink: Rgba) => {
    const w = signTextWidth(say, cap * 0.92, CAP) + cap * 0.6;
    pen += cap * 0.55;
    page?.mark(
      "round",
      pen + w / 2,
      y + cap / 2,
      w,
      cap * PLATE_HIGH,
      plate,
      1,
    );
    page?.text(say, pen + w / 2, y + cap * 0.04, cap * 0.92, ink, {
      align: "center",
      layer: 2,
    });
    pen += w;
  };
  if (code) badge(code, text, body);
  // Practice: nobody has to be afraid.
  if (drill) badge("DRILL", INK, PANEL_LOOKS.normal.other);
  return pen - x;
}
