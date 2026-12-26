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
    { out } = page;
  for (let i = 0; i < 3; i++) {
    const d = (i - 1) * spread;
    out.turn = i / 3;
    page.mark(
      "chevron",
      x + Math.sin(turn) * d,
      y + Math.cos(turn) * d,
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
  const { text, quiet, body } = PANEL_LOOKS.evacuation,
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
  const size = Math.min(high * (side ? 0.8 : 0.62), 1.35),
    spread = size * (side ? 0.56 : 0.34),
    block = side ? size + spread * 2 : Math.min(high, 1.95);
  if (arrow !== undefined)
    runningArrows(
      page,
      take(Math.min(block, hi - lo), right),
      0,
      size,
      arrow,
      spread,
      text,
    );
  const icon = Math.min(high, 1.5) * 0.86;
  if (hi - lo > icon + 0.7)
    page.mark(
      arrow === undefined ? "warn" : "run",
      take(icon, right),
      0,
      icon,
      icon,
      text,
      1,
    );
  const space = hi - lo;
  if (space < 0.55) return;
  const words =
      arrow === undefined
        ? { first: "WAIT HERE", second: "NO WAY OUT YET" }
        : { first: "WAY OUT", second: metres(way.metres) },
    code = arrow === undefined ? "" : way.exit;
  /** The largest capitals with which these words fit. */
  const fit = (say: string, most: number, room = space) =>
    Math.min(most, (most * room) / signTextWidth(say, most, CAP));
  if (height > 1.25) {
    const big = fit(words.first, Math.min(0.62, high * 0.4)),
      small = Math.min(fit(words.second, 0.44), big * 0.8),
      gap = Math.min(0.26, high * 0.14),
      top = (big + gap + small) / 2 - big;
    page.text(words.first, lo, top, big, text, { layer: 1 });
    let pen =
      lo +
      page.text(words.second, lo, top - gap - small, small, text, {
        layer: 1,
      }) +
      0.24;
    const badge = small * 1.5,
      badgeW = signTextWidth(code, small, CAP) + 0.24;
    if (code && pen + badgeW < hi) {
      page.mark(
        "round",
        pen + badgeW / 2,
        top - gap - small / 2,
        badgeW,
        badge,
        text,
        1,
      );
      page.text(code, pen + badgeW / 2, top - gap - small, small, body, {
        align: "center",
        layer: 2,
      });
      pen += badgeW + 0.24;
    }
    if (way.drill) drillTag(page, hi, top - gap - small / 2, pen, badge);
    return;
  }
  // One line. On the smallest plate only the metres.
  const wide = signTextWidth(words.first, 0.4, CAP);
  let end = hi;
  if (arrow !== undefined) {
    const cap = Math.min(0.4, high * 0.6),
      w = signTextWidth(words.second, cap, CAP);
    if (space < wide * 0.75) {
      page.text(
        words.second,
        (lo + hi) / 2,
        -cap / 2,
        fit(words.second, cap),
        text,
        {
          align: "center",
          layer: 1,
        },
      );
      return;
    }
    if (space > wide * 0.75 + w + 0.3) {
      page.text(words.second, hi, -cap / 2, cap, quiet, {
        align: "right",
        layer: 1,
      });
      end = hi - w - 0.3;
    }
  }
  const cap = fit(words.first, Math.min(0.5, high * 0.62), end - lo),
    long = page.text(words.first, lo, -cap / 2, cap, text, { layer: 1 });
  if (way.drill) drillTag(page, end, 0, lo + long + 0.2, cap * 1.2);
}
/** Practice: said on every panel that has room for it. */
function drillTag(
  page: SignPage,
  right: number,
  y: number,
  from: number,
  height: number,
) {
  const cap = height * 0.6,
    w = signTextWidth("DRILL", cap, CAP) + 0.24;
  if (right - w < from) return;
  page.mark("round", right - w / 2, y, w, height, INK, 1);
  page.text(
    "DRILL",
    right - w / 2,
    y - cap / 2,
    cap,
    PANEL_LOOKS.normal.other,
    {
      align: "center",
      layer: 2,
    },
  );
}
