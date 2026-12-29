/** The codes painted on the roofs over berths and airlocks: what, where and how
 * large. The roofs keep these places free. */
import type {
  StationBerth,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import {
  signFontMetrics,
  signTextWidth,
} from "@sidereal/content/station-sign-text";
import { stationAirlocks } from "@sidereal/sim/station-airlock";
import { berthFrame, shipBerths } from "@sidereal/sim/station-docking";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import { roofCells } from "../station-kit/roof-tiles";

/** Letters are drawn this large in a row of the texture. */
export const CODE_ROW_PX = 128,
  CODE_FONT_PX = 118;
export const CODE_FONT = `700 ${CODE_FONT_PX}px Rajdhani`;

/** Upload once for a ready typeface. If it is still loading, keep the fallback
 * legible until there is a new face to draw, even on a slow connection. */
export function paintRoofCodes(
  fonts: Pick<FontFaceSet, "check" | "load"> | undefined,
  text: string,
  paint: () => void,
  disposed: () => boolean,
) {
  const ready = fonts?.check(CODE_FONT, text);
  paint();
  if (!fonts || ready) return;
  void fonts.load(CODE_FONT, text).then(
    (faces) => {
      if (faces.length && !disposed()) paint();
    },
    () => {},
  );
}

/** Free of the edge of the roof. */
const EDGE_M = 1.5;
/** Free round the letters, on the plates under them. */
export const CODE_MARGIN_M = 0.5;
/** Free before a wall behind them: it is thick, and its own edge hangs over. */
const BEHIND_M = 2.2;

export interface StationRoofCode {
  berth: StationBerth;
  text: string;
  /** Station frame. */
  at: StationPoint;
  /** Radians against the station: the letters lie along their wing, never past upright. */
  turn: number;
  /** Height of the texture row on the roof. */
  height: number;
  /** Size of the letters themselves. */
  width: number;
  cap: number;
}

/** Height of the roof over a point, above the dock deck. */
export function roofHeight(plan: StationPlan, at: StationPoint) {
  const dock = plan.rooms.find(({ id }) => id === plan.berths[0]?.room)!.deck;
  let top = 0;
  for (const wing of plan.wings) {
    const [x, y] = stationToWing(wing, at);
    for (const { wing: id, rect, deck, storeys } of plan.rooms)
      if (
        id === wing.id &&
        x >= rect[0] &&
        x <= rect[2] &&
        y >= rect[1] &&
        y <= rect[3]
      )
        top = Math.max(top, (deck - dock + (storeys ?? 1)) * plan.deckPitchM);
  }
  return top;
}

/** The highest room under a point of the station, and the point on its wing. */
export function roofUnder(plan: StationPlan, at: StationPoint) {
  let best:
    | {
        room: StationPlan["rooms"][number];
        wing: StationPlan["wings"][number];
        at: StationPoint;
      }
    | undefined;
  let bestTop = -Infinity;
  let bestDeck = -Infinity;
  for (const wing of plan.wings) {
    const [x, y] = stationToWing(wing, at);
    if (
      x <= wing.bounds[0] ||
      x >= wing.bounds[2] ||
      y <= wing.bounds[1] ||
      y >= wing.bounds[3]
    )
      continue;
    for (const room of plan.rooms) {
      if (room.wing !== wing.id || room.kind === "void") continue;
      const [x0, y0, x1, y1] = room.rect;
      if (x <= x0 || x >= x1 || y <= y0 || y >= y1) continue;
      const top = room.deck + room.storeys;
      if (top > bestTop || (top === bestTop && room.deck > bestDeck)) {
        bestTop = top;
        bestDeck = room.deck;
        best = { room, wing, at: [x, y] };
      }
    }
  }
  return best;
}

const codeSize = (text: string, height: number) => {
  const cap =
    ((height * CODE_FONT_PX) / CODE_ROW_PX) * signFontMetrics.label.cap;
  return { height, cap, width: signTextWidth(text, cap, "label") };
};
/** The middle of the row of whole plates nearest to `at` that holds `size`. */
function plates(at: number, size: number, first: number, count: number) {
  const n = Math.min(count, Math.ceil(size / 4 - 1e-6)),
    from = Math.round((at - first) / 4 - n / 2);
  return {
    middle: first + 4 * (Math.min(count - n, Math.max(0, from)) + n / 2),
    room: 4 * n,
  };
}
/** In the middle of whole plates, and no larger than they are: letters that
 * stand over the edge of a raised plate seem to float. */
function onPlates(
  plan: StationPlan,
  text: string,
  at: StationPoint,
  height: number,
) {
  const size = codeSize(text, height),
    under = roofUnder(plan, at);
  if (!under) return { ...size, at, turn: 0 };
  const [x0, y0, x1, y1] = under.room.rect,
    cells = roofCells(x1 - x0, y1 - y0),
    free = 2 * CODE_MARGIN_M,
    x = plates(under.at[0], size.width + free, x0 + cells.x0, cells.columns),
    y = plates(under.at[1], size.cap + free, y0 + cells.y0, cells.rows);
  return {
    ...codeSize(
      text,
      height *
        Math.min(1, (x.room - free) / size.width, (y.room - free) / size.cap),
    ),
    at: wingToStation(under.wing, [x.middle, y.middle]),
    turn: Math.atan(Math.tan((under.wing.angleDeg * Math.PI) / 180)),
  };
}

export function stationRoofCodes(plan: StationPlan): StationRoofCode[] {
  return [
    // Hangar roofs carry their numbers in print (`stationRoofPrints`).
    ...shipBerths(plan)
      .filter(({ kind }) => kind !== "pad")
      .map((berth) => [berth, berth.id, 7, 5.5] as const),
    ...stationAirlocks(plan).map((lock) => [lock, "EVA", 5, 4] as const),
  ].map(([berth, text, full, inM]) => {
    const { at, out } = berthFrame(plan, berth),
      inwards = (m: number): StationPoint => [
        at[0] - out[0] * m,
        at[1] - out[1] * m,
      ],
      size = (height: number) => {
        const { cap, width } = codeSize(text, height);
        // Over a side wall the word needs more room than above or below one.
        const half = (Math.abs(out[0]) * width + Math.abs(out[1]) * cap) / 2;
        return { height, half };
      },
      wanted = size(full),
      back = Math.max(inM, EDGE_M + wanted.half),
      low = roofHeight(plan, inwards(1));
    // A higher roof close behind would hide the letters or be cut by them: then
    // they are as large as the low roof has room for.
    let depth = 1;
    while (
      depth < back + wanted.half + BEHIND_M &&
      roofHeight(plan, inwards(depth)) <= low
    )
      depth += 0.5;
    const isShallow = roofHeight(plan, inwards(depth)) > low,
      room = (depth - 0.5 - EDGE_M - BEHIND_M) / 2,
      fits = isShallow
        ? size(full * Math.min(1, Math.max(0.5, room / wanted.half)))
        : wanted;
    return {
      berth,
      text,
      ...onPlates(
        plan,
        text,
        inwards(isShallow ? EDGE_M + fits.half : back),
        fits.height,
      ),
    };
  });
}
