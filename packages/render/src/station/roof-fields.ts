/** Where something is written on the roofs: the codes of berths and airlocks,
 * the numbers of the hangars and the name of the station. */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { stationAirlocks } from "@sidereal/sim/station-airlock";
import { berthFrame, shipBerths } from "@sidereal/sim/station-docking";
import { stationToWing } from "@sidereal/sim/station-structure";
import { stationRoofPrints } from "@sidereal/sim/station-wall-signs";
import type { StationRoofField } from "./exterior";

/** As `createNumbers` in `station-docking` paints them: in from the wall, and
 * the square that holds the letters whichever way the wing is turned. */
const CODE = { berth: [5.5, 6], airlock: [4, 5] } as const;

export function stationRoofFields(plan: StationPlan): StationRoofField[] {
  const codes = [
    // Hangars have their number in print.
    ...shipBerths(plan)
      .filter(({ kind }) => kind !== "bay")
      .map((berth) => [berth, CODE.berth] as const),
    ...stationAirlocks(plan).map((lock) => [lock, CODE.airlock] as const),
  ].flatMap(([berth, [inM, size]]) => {
    const { at, out } = berthFrame(plan, berth),
      middle: StationPoint = [at[0] - out[0] * inM, at[1] - out[1] * inM];
    // The highest roof there is the one that is painted.
    const under = plan.rooms
      .flatMap((room) => {
        const wing = plan.wings.find(({ id }) => id === room.wing)!,
          [x, y] = stationToWing(wing, middle),
          [x0, y0, x1, y1] = room.rect;
        return room.kind !== "void" && x > x0 && x < x1 && y > y0 && y < y1
          ? [{ room, at: [x, y] as StationPoint }]
          : [];
      })
      .sort(
        (a, b) => b.room.deck + b.room.storeys - a.room.deck - a.room.storeys,
      )[0];
    return under
      ? [{ room: under.room.id, at: under.at, width: size, depth: size }]
      : [];
  });
  return [
    ...codes,
    ...stationRoofPrints(plan).map(({ kind, room, at, width, cap }) =>
      kind === "name"
        ? { room, at, width, depth: cap * 1.15 }
        : // Slashes stand under the number.
          {
            room,
            at: [at[0], at[1] - cap * 0.13] as StationPoint,
            width,
            depth: cap * 1.26,
          },
    ),
  ];
}
