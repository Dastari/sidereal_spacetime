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

/** Letters are drawn this large in a row of the texture. */
export const CODE_ROW_PX = 128,
  CODE_FONT_PX = 118;
/** Free of the edge of the roof. */
const EDGE_M = 1.5;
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

export function stationRoofCodes(plan: StationPlan): StationRoofCode[] {
  return [
    // Hangar roofs carry their numbers in print (`stationRoofPrints`).
    ...shipBerths(plan)
      .filter(({ kind }) => kind !== "bay" && kind !== "pad")
      .map((berth) => [berth, berth.id, 7, 5.5] as const),
    ...stationAirlocks(plan).map((lock) => [lock, "EVA", 5, 4] as const),
  ].map(([berth, text, height, inM]) => {
    const { at, out } = berthFrame(plan, berth),
      cap = ((height * CODE_FONT_PX) / CODE_ROW_PX) * signFontMetrics.label.cap,
      width = signTextWidth(text, cap, "label"),
      // Over a side wall the word needs more room than above or below one.
      half = (Math.abs(out[0]) * width + Math.abs(out[1]) * cap) / 2,
      back = Math.max(inM, EDGE_M + half);
    return {
      berth,
      text,
      at: [at[0] - out[0] * back, at[1] - out[1] * back],
      height,
      width,
      cap,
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
