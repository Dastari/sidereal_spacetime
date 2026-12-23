/** Where something is written on the roofs: the codes of berths and airlocks,
 * the numbers of the hangars and the name of the station. */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { stationToWing } from "@sidereal/sim/station-structure";
import { stationRoofPrints } from "@sidereal/sim/station-wall-signs";
import { stationRoofCodes } from "../station-docking/roof-codes";
import type { StationRoofField } from "./exterior";

/** Free round the letters of a code. */
const MARGIN_M = 0.5;

function codeFields(plan: StationPlan): StationRoofField[] {
  return stationRoofCodes(plan).flatMap(({ at, width, cap }) => {
    // The highest roof there is the one that is painted.
    const under = plan.rooms
      .flatMap((room) => {
        const wing = plan.wings.find(({ id }) => id === room.wing)!,
          [x, y] = stationToWing(wing, at),
          [x0, y0, x1, y1] = room.rect;
        return room.kind !== "void" && x > x0 && x < x1 && y > y0 && y < y1
          ? [{ room, at: [x, y] as StationPoint, turn: wing.angleDeg }]
          : [];
      })
      .sort(
        (a, b) => b.room.deck + b.room.storeys - a.room.deck - a.room.storeys,
      )[0];
    if (!under) return [];
    // The field lies along the wing, so it holds the letters at any angle.
    const [c, s] = [Math.cos, Math.sin].map((f) =>
        Math.abs(f((under.turn * Math.PI) / 180)),
      ) as [number, number],
      [w, h] = [width + 2 * MARGIN_M, cap + 2 * MARGIN_M];
    return [
      {
        room: under.room.id,
        at: under.at,
        width: w * c + h * s,
        depth: w * s + h * c,
      },
    ];
  });
}

/** The huge print, clear of the codes. */
export const stationPrintsBesideCodes = (plan: StationPlan) =>
  stationRoofPrints(
    plan,
    codeFields(plan).map(({ room, at: [x, y], width, depth }) => ({
      room,
      rect: [x - width / 2, y - depth / 2, x + width / 2, y + depth / 2],
    })),
  );

export function stationRoofFields(plan: StationPlan): StationRoofField[] {
  return [
    ...codeFields(plan),
    ...stationPrintsBesideCodes(plan).map((print) => {
      const { kind, room, at, width, cap } = print;
      if (kind === "name") return { room, at, width, depth: cap * 1.15 };
      // Slashes stand under the number, whichever way that is on the wing.
      const { angleDeg } = plan.wings.find(({ id }) => id === print.wing)!,
        down = Math.cos((angleDeg * Math.PI) / 180) < 0 ? 0.13 : -0.13;
      return {
        room,
        at: [at[0], at[1] + cap * down] as StationPoint,
        width,
        depth: cap * 1.26,
      };
    }),
  ];
}
