/** Where roofs are taken: by the codes of berths and airlocks, the numbers of the
 * hangars, the name of the station, and what is mounted there. */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { gateLookOfPlan } from "@sidereal/content/jump-gates";
import { stationServicesOf } from "@sidereal/content/station-services";
import { wingToStation } from "@sidereal/sim/station-structure";
import { stationRoofPrints } from "@sidereal/sim/station-wall-signs";
import {
  CODE_MARGIN_M,
  roofUnder,
  stationRoofCodes,
} from "../station-docking/roof-codes";
import type { StationRoofField } from "./exterior";

function codeFields(plan: StationPlan): StationRoofField[] {
  return stationRoofCodes(plan).flatMap(({ at, width, cap }) => {
    // The highest roof there is the one that is painted.
    const under = roofUnder(plan, at);
    return under
      ? [
          {
            room: under.room.id,
            at: under.at,
            width: width + 2 * CODE_MARGIN_M,
            depth: cap + 2 * CODE_MARGIN_M,
          },
        ]
      : [];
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

const printsCache = new WeakMap<
  StationPlan,
  ReturnType<typeof stationRoofPrints>
>();
const fieldsCache = new WeakMap<StationPlan, StationRoofField[]>();

/** The huge print, clear of the codes and of the mounts. */
export const stationPrintsBesideCodes = (plan: StationPlan) => {
  let cached = printsCache.get(plan);
  if (!cached) {
    cached = stationRoofPrints(
      plan,
      [...codeFields(plan), ...stationRoofMounts(plan)].map(
        ({ room, at: [x, y], width, depth }) => ({
          room,
          rect: [x - width / 2, y - depth / 2, x + width / 2, y + depth / 2],
        }),
      ),
    );
    printsCache.set(plan, cached);
  }
  return cached;
};

export function stationRoofFields(plan: StationPlan): StationRoofField[] {
  const cached = fieldsCache.get(plan);
  if (cached) return cached;
  // A jump gate brings its own machines (jump-gate/index.ts).
  const gate = gateLookOfPlan(plan.id);
  const out = [
    ...(gate?.roofs ?? []).map(({ room, at, size: [width, depth] }) => ({
      room,
      at,
      width,
      depth,
    })),
    ...codeFields(plan),
    ...stationPrintsBesideCodes(plan).map((print) => {
      const { kind, room, at, width, cap } = print;
      if (kind === "name")
        return { room, at, width, depth: cap * 1.15 + (plan.home ? 1.5 : 0) };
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
  fieldsCache.set(plan, out);
  return out;
}
