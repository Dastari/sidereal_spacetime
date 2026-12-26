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
import { signColor, type Rgba, type SignPage } from "./quads";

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
  drill: boolean;
}

/** Black stripes along the upper and lower edge of a panel. */
export function hazardStripes(page: SignPage, width: number, height: number) {
  const h = 0.085,
    pitch = 0.17,
    n = Math.floor((width - 0.7) / pitch);
  for (const side of [-1, 1])
    for (let i = 0; i < n; i++)
      page.mark(
        "stripe",
        (i - (n - 1) / 2) * pitch,
        side * (height / 2 - 0.085),
        pitch,
        h,
        INK,
        1,
      );
}

const CAP = "label" as const;
/** Three arrows, one behind the other; they light up in turn. */
function runningArrows(
  page: SignPage,
  x: number,
  y: number,
  size: number,
  arrow: SignArrow,
  spread: number,
  color: Rgba,
) {
  const turn = (arrow * Math.PI) / 4,
    { out } = page,
    // Turned halfway its legs reach further back than its tip: this puts it in the middle again.
    middle = arrow % 2 ? size * 0.24 : 0;
  for (let i = 0; i < 3; i++) {
    const d = (i - 1) * spread + middle;
    out.turn = i / 3;
    page.mark(
      "chevron",
      x + Math.sin(turn) * d,
      y + Math.cos(turn) * d,
      size,
      size,
      color,
      // Their plates overlap: each lies a step above the one behind it.
      1 + i,
      turn,
    );
  }
  out.turn = -1;
}

const metres = (m: number) => `${Math.max(5, Math.round(m / 5) * 5)} m`;

/**
 * The same page on every panel, from the plate beside a door to the wall of departures: running
 * arrows, somebody who runs out of a door, "WAY OUT" and the metres left. What has no room is left
 * out, the arrows last.
 */
export function wayOutPage(
  page: SignPage,
  width: number,
  height: number,
  way: WayOut,
  facing: StationFacing,
) {
  const { text } = PANEL_LOOKS.evacuation,
    pad = Math.min(0.2, height * 0.14),
    high = height - pad * 2,
    arrow = way.aim && signArrow(way.at, way.aim, facing),
    side = arrow === 2 || arrow === 6;
  // The arrows stand on the side they lead to.
  const right = arrow !== undefined && arrow > 0 && arrow < 4;
  let lo = -width / 2 + pad + 0.06,
    hi = width / 2 - pad - 0.06;
  const take = (w: number, fromRight: boolean) => {
    const x = fromRight ? hi - w / 2 : lo + w / 2;
    if (fromRight) hi -= w + pad;
    else lo += w + pad;
    return x;
  };
  const words =
      arrow === undefined
        ? { first: "WAIT HERE", second: "NO WAY OUT YET", code: "" }
        : { first: "WAY OUT", second: metres(way.metres), code: way.exit },
    { drill } = way;
  // A board that is nearly square: the arrows above, the words over its whole width.
  const board = height > 1.9 && width < height * 2.7,
    top = board ? high * 0.46 : high,
    y = board ? (high - top) / 2 : 0;
  const size = Math.min(top * (side ? 0.8 : 0.62), 1.6),
    spread = size * (side ? 0.56 : 0.4),
    block = side ? size + spread * 2 : Math.min(top, 1.95),
    icon = Math.min(top, 1.9) * 0.86;
  if (board) {
    const free = hi - lo - icon - (arrow === undefined ? 0 : block + pad * 2);
    lo += Math.max(0, free / 2);
    hi -= Math.max(0, free / 2);
  }
  if (arrow !== undefined)
    runningArrows(
      page,
      take(Math.min(block, hi - lo), right),
      y,
      size,
      arrow,
      spread,
      text,
    );
  if (board || hi - lo > icon + 0.7)
    page.mark(
      arrow === undefined ? "warn" : "run",
      take(icon, right),
      y,
      icon,
      icon,
      text,
      1,
    );
  if (board) {
    lo = -width / 2 + pad + 0.1;
    hi = -lo;
  }
  const space = hi - lo;
  if (space < 0.55) return;
  /** The largest capitals with which these words fit. */
  const fit = (say: string, most: number, room = space) =>
    Math.min(most, (most * room) / signTextWidth(say, most, CAP));
  if (height > 1.25) {
    const tall = board ? high - top - pad : high,
      big = fit(words.first, tall * (board ? 0.5 : 0.42)),
      small = Math.min(
        space / secondLine(undefined, words, drill, 1),
        big * 0.78,
        tall * 0.32,
      ),
      gap = Math.min(tall * 0.16, big * 0.5),
      up = (big + gap + small) / 2 - big - (board ? (high - tall) / 2 : 0);
    page.text(words.first, lo, up, big, text, { layer: 1 });
    secondLine(page, words, drill, small, lo, up - gap - small);
    return;
  }
  // One line. On the smallest plate only the metres.
  const cap = Math.min(0.5, high * 0.62),
    long = signTextWidth(words.first, cap, CAP) + cap * 0.7,
    rest =
      arrow === undefined
        ? 0
        : secondLine(undefined, { ...words, code: "" }, drill, cap * 0.85),
    part = Math.min(1, space / (long + rest));
  if (part < 0.55) {
    const c = fit(words.second, Math.min(0.4, high * 0.6));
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
  // A step above the first line, whose letters reach down to it.
  page?.text(second, x, y, cap, text, { layer: 2 });
  const badge = (say: string, plate: Rgba, ink: Rgba) => {
    const w = signTextWidth(say, cap * 0.92, CAP) + cap * 0.55;
    pen += cap * 0.55;
    page?.mark("round", pen + w / 2, y + cap / 2, w, cap * 1.5, plate, 2);
    page?.text(say, pen + w / 2, y + cap * 0.04, cap * 0.92, ink, {
      align: "center",
      layer: 3,
    });
    pen += w;
  };
  if (code) badge(code, text, body);
  // Practice: nobody has to be afraid.
  if (drill) badge("DRILL", INK, PANEL_LOOKS.normal.other);
  return pen - x;
}
