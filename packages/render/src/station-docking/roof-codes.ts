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
import { stationToWing } from "@sidereal/sim/station-structure";

/** Letters are drawn this large in a row of the texture. */
export const CODE_ROW_PX = 128,
  CODE_FONT_PX = 118;
/** Free of the edge of the roof. */
const EDGE_M = 1.5;
/** Free before a wall behind them: it is thick, and its own edge hangs over. */
const BEHIND_M = 2.2;
/** Beside the airlock, and from the hull. */
const SIGN_SIDE_M = 9,
  SIGN_OUT_M = 2.4;

export interface StationRoofCode {
  berth: StationBerth;
  text: string;
  /** Station frame; the letters lie along its axes. */
  at: StationPoint;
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
        const cap =
            ((height * CODE_FONT_PX) / CODE_ROW_PX) * signFontMetrics.label.cap,
          width = signTextWidth(text, cap, "label");
        // Over a side wall the word needs more room than above or below one.
        const half = (Math.abs(out[0]) * width + Math.abs(out[1]) * cap) / 2;
        return { height, cap, width, half };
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
      at: inwards(isShallow ? EDGE_M + fits.half : back),
      height: fits.height,
      width: fits.width,
      cap: fits.cap,
    };
  });
}

/** The numbers beside the airlocks (`StationPlan.detailedOutside`): over the strip between the hull
 * and the ships, which every berth keeps free, and past the reach of the clamps. A pilot looks
 * straight down, so they lie flat and at the height of the codes on the roofs, where no edge covers them. */
export function stationBerthSigns(plan: StationPlan) {
  if (!plan.detailedOutside) return [];
  return shipBerths(plan)
    .filter(({ kind }) => kind === "collar")
    .map((berth) => {
      const { at, along, out } = berthFrame(plan, berth);
      return {
        berth,
        text: berth.id,
        at: [
          at[0] + along[0] * SIGN_SIDE_M + out[0] * SIGN_OUT_M,
          at[1] + along[1] * SIGN_SIDE_M + out[1] * SIGN_OUT_M,
        ] as StationPoint,
        /** Inside the wall: the roof whose height the sign has, above the cornice. */
        roofAt: [at[0] - out[0], at[1] - out[1]] as StationPoint,
        height: 4,
      };
    });
}
