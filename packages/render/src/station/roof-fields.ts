/** Where roofs are taken: by the codes of berths and airlocks, the numbers of the
 * hangars, the name of the station, and what is mounted there. */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { gateLookOfPlan } from "@sidereal/content/jump-gates";
import { stationServicesOf } from "@sidereal/content/station-services";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import { stationRoofPrints } from "@sidereal/sim/station-wall-signs";
import { stationRoofCodes } from "../station-docking/roof-codes";
import type { StationRoofField } from "./exterior";

/** Free round the letters of a code. */
const MARGIN_M = 0.5;

/** The highest room under a point of the station, and the point on its wing. */
function roofUnder(plan: StationPlan, at: StationPoint) {
  return plan.rooms
    .flatMap((room) => {
      const wing = plan.wings.find(({ id }) => id === room.wing)!,
        [x, y] = stationToWing(wing, at),
        [x0, y0, x1, y1] = room.rect;
      return room.kind !== "void" && x > x0 && x < x1 && y > y0 && y < y1
        ? [{ room, at: [x, y] as StationPoint, turn: wing.angleDeg }]
        : [];
    })
    .sort(
      // Over a hall of two storeys may lie a room of the upper deck.
      (a, b) =>
        b.room.deck + b.room.storeys - a.room.deck - a.room.storeys ||
        b.room.deck - a.room.deck,
    )[0];
}

function codeFields(plan: StationPlan): StationRoofField[] {
  return stationRoofCodes(plan).flatMap(({ at, width, cap }) => {
    // The highest roof there is the one that is painted.
    const under = roofUnder(plan, at);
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

/** Free width of a battery, metres. */
const BATTERY_M = 10;
/** The same place as a field of the roof under it, `size` along its wing. */
function mountField(
  plan: StationPlan,
  at: StationPoint,
  [width, depth]: readonly [number, number],
) {
  const under = roofUnder(plan, at);
  return under ? [{ room: under.room.id, at: under.at, width, depth }] : [];
}
/** The guns that stand on a roof, without a strut. */
export const stationRoofBatteries = (plan: StationPlan): StationRoofField[] =>
  (plan.outside ?? []).flatMap(({ kind, mount, at }) =>
    kind === "turret" && !mount
      ? mountField(plan, at, [BATTERY_M, BATTERY_M])
      : [],
  );
/** Everything on a roof mount: guns, shield emitters, radiators. It stands on the
 * bare deck; the raised plates of `stationRoofFields` are for letters only. */
export const stationRoofMounts = (plan: StationPlan): StationRoofField[] => [
  ...stationRoofBatteries(plan),
  ...(
    stationServicesOf(plan.id, plan.revision, plan.baseRevision)?.equipment ??
    []
  ).flatMap(({ mount, arm, at, size: [w, d], wing, quarterTurns }) =>
    mount === "roof" && !arm
      ? mountField(
          plan,
          wingToStation(
            plan.wings.find(({ id }) => id === wing)!,
            at,
          ),
          quarterTurns % 2 ? [d, w] : [w, d],
        )
      : [],
  ),
];

/** The huge print, clear of the codes and of the mounts. */
export const stationPrintsBesideCodes = (plan: StationPlan) =>
  stationRoofPrints(
    plan,
    [...codeFields(plan), ...stationRoofMounts(plan)].map(
      ({ room, at: [x, y], width, depth }) => ({
        room,
        rect: [x - width / 2, y - depth / 2, x + width / 2, y + depth / 2],
      }),
    ),
  );

export function stationRoofFields(plan: StationPlan): StationRoofField[] {
  // A jump gate brings its own machines (jump-gate/index.ts).
  const gate = gateLookOfPlan(plan.id);
  return [
    ...(gate?.roofs ?? []).map(({ room, at, size: [width, depth] }) => ({
      room,
      at,
      width,
      depth,
    })),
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
