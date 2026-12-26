/**
 * The guns of a station, on its roof or on struts (#490): ship weapons with the ship's own
 * range, arc, turning speed, heat and ammunition. Which component stands where
 * comes from the station's services list; what it looks like is not known here.
 * What stands together is one battery: its guns draw on its own magazines. Pure.
 */
import type {
  ShipComponentCatalog,
  ShipComponentDefinition,
} from "@sidereal/content/ship-components";
import { mountArc } from "@sidereal/content/ship-mount-tiles";
import type { MountSizeId } from "@sidereal/content/construction-grammar";
import type { PrefabMountArc } from "@sidereal/content/ship-prefab";
import type {
  StationOutsideItem,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import {
  STATION_ARM_HALF_M,
  STATION_ARM_HEAD_M,
  STATION_ARM_TOP_M,
  type StationEquipment,
  type StationServices,
} from "@sidereal/content/station-services";
import {
  evaSolids,
  hullSurfaceAt,
  type EvaHullPart,
  type EvaShipModel,
  type P2,
} from "./eva";
import { barrelHeight } from "./own-hull";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import { outsideReachM, type AmmoSocket } from "./ship-ammo-places";
import { ammoStore, ammoStoreKey } from "./ship-ammo-store";
import { STATION_ROOF_M, stationHullModel, stationRoofs } from "./station-hull";
import {
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "./station-structure";

export interface StationBattery {
  /** The plan's id of the arm, for `gunMayFire`. */
  arm: string;
  catalog: ShipComponentCatalog;
  /** Everything on the arm, magazines too. */
  mounts: readonly { id: string }[];
  components: ReadonlyMap<string, ShipComponentDefinition>;
  guns: readonly PrefabMountArc[];
}

/** Roof equipment that a gun must not fire through, with its own height. Only
 * the size XXL counts, for ships and stations alike: what a ship can carry too,
 * up to XL, guns fire past on both. */
export function stationTallEquipment(
  plan: StationPlan,
  services: StationServices,
): EvaHullPart[] {
  const catalog = shipComponentCatalogFor(services.catalog),
    roofs = stationRoofs(plan) as EvaHullPart[];
  return services.equipment.flatMap((e) => {
    const part = catalog.components.find(({ id }) => id === e.component);
    if (e.mount !== "roof" || part?.sizeClass !== "XXL") return [];
    const wing = plan.wings.find(({ id }) => id === e.wing)!,
      [[x0, y0], [x1, y1, topM]] = part.mount.envelopeM,
      turn = (e.quarterTurns * Math.PI) / 2,
      [c, s] = [Math.round(Math.cos(turn)), Math.round(Math.sin(turn))],
      corners: P2[] = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ];
    return [
      {
        id: e.id,
        outline: {
          outer: corners.map(([x, y]): P2 =>
            wingToStation(wing, [
              e.at[0] + x * c - y * s,
              e.at[1] + x * s + y * c,
            ]),
          ),
          holes: [],
        },
        roofM:
          (hullSurfaceAt({ hull: roofs }, wingToStation(wing, e.at)) ?? 0) +
          topM,
      },
    ];
  });
}

const known = new WeakMap<StationServices, readonly StationBattery[]>();

export function stationBatteries(
  plan: StationPlan,
  services: StationServices,
): readonly StationBattery[] {
  let batteries = known.get(services);
  if (batteries) return batteries;
  const catalog = shipComponentCatalogFor(services.catalog),
    wings = new Map(plan.wings.map((wing) => [wing.id, wing])),
    hull = [...stationRoofs(plan), ...stationTallEquipment(plan, services)];
  batteries = (services.arms ?? []).map(({ id: arm }) => {
    const on = services.equipment.filter((e) => e.arm === arm),
      place = plan.outside?.find(({ id }) => id === arm),
      aim = place?.rotationDeg ?? 0,
      floorM = place ? gunFloorM(plan, place) : 0;
    const components = new Map(
      on.map((e) => [
        e.id,
        catalog.components.find(({ id }) => id === e.component)!,
      ]),
    );
    return {
      arm,
      catalog,
      mounts: on,
      components,
      guns: on.flatMap((e): PrefabMountArc[] => {
        const component = components.get(e.id)!,
          { weapon } = component,
          size = component.sizeClass as MountSizeId;
        if (!weapon) return [];
        const origin = wingToStation(wings.get(e.wing)!, e.at);
        return [
          {
            ...mountArc("turret", size, "fore", {
              id: component.id,
              sizeClass: size,
              category: "weapon",
              arcDeg: weapon.arcDeg,
              trackingDegPerS: weapon.trackingDegPerS,
            }),
            // Headings count from +Y, the plan's aim from +X.
            boresightRad: ((aim - 90) * Math.PI) / 180,
            mount: e.id,
            tile: arm,
            component: component.id,
            category: "weapon",
            at: [origin[0], origin[1]],
            origin: [origin[0], origin[1]],
            own: {
              hull,
              heightM: floorM + barrelHeight(component.id, "turret"),
            },
            rangeM: weapon.rangeM,
            linked: 1,
          },
        ];
      }),
    };
  });
  known.set(services, batteries);
  return batteries;
}

export interface StationAmmoSocket extends Omit<AmmoSocket, "approachesM"> {
  name: string;
  battery: StationBattery;
  /** From how far somebody on a spacewalk reaches into it: nobody floats over a roof. */
  reachM: number;
  /** Of what it stands on, over the deck that ships dock at. */
  floorM: number;
}
const sockets = new WeakMap<StationServices, readonly StationAmmoSocket[]>();
/** The guns and magazines of a station that hold rounds, station frame: storage like that of the guns
 * of a ship. */
export function stationAmmoSockets(
  station: CompiledStation,
  services: StationServices,
): readonly StationAmmoSocket[] {
  let found = sockets.get(services);
  if (found) return found;
  const { plan } = station,
    { hull } = stationHullModel(station);
  found = stationBatteries(plan, services).flatMap((battery) =>
    (battery.mounts as readonly StationEquipment[]).flatMap((e) => {
      const part = battery.components.get(e.id)!,
        store = ammoStore(part);
      if (!store) return [];
      const wing = plan.wings.find(({ id }) => id === e.wing)!,
        place = plan.outside?.find(({ id }) => id === battery.arm),
        [x, y] = wingToStation(wing, e.at),
        [[x0, y0], [x1, y1]] = part.mount.envelopeM,
        r = Math.max(-x0, -y0, x1, y1),
        minM: [number, number] = [x - r, y - r],
        maxM: [number, number] = [x + r, y + r];
      let reachM: number | undefined;
      return [
        {
          ...{ key: ammoStoreKey(e.id), mountId: e.id, name: e.name },
          ...{ battery, part, store, outside: true, minM, maxM },
          centreM: [x, y] as [number, number],
          get reachM() {
            return (reachM ??= outsideReachM(hull, { minM, maxM }));
          },
          floorM: place ? gunFloorM(plan, place) : 0,
        },
      ];
    }),
  );
  sockets.set(services, found);
  return found;
}

/** What a battery stands on: the platform of its strut, or the roof. Metres over
 * the deck that ships dock at. */
export const gunFloorM = (
  plan: StationPlan,
  { at, mount }: Pick<StationOutsideItem, "at" | "mount">,
) =>
  mount
    ? STATION_ARM_TOP_M
    : (hullSurfaceAt({ hull: stationRoofs(plan) as EvaHullPart[] }, at) ?? 0);

/** The arm whose platform a hit in the station frame lies on. */
export const stationArmAt = (
  plan: StationPlan,
  [x, y]: readonly [number, number],
) =>
  plan.outside?.find(
    ({ kind, at, mount }) =>
      kind === "turret" &&
      !!mount &&
      Math.hypot(at[0] - x, at[1] - y) <= STATION_ARM_HEAD_M + 0.05,
  );

const struts = new WeakMap<CompiledStation, EvaShipModel>();
/** The struts between the hull and what stands off it: solid for somebody on a spacewalk. Each leads
 * from the wall to one platform, so there is always a way round it. */
export function stationStrutModel(station: CompiledStation): EvaShipModel {
  let model = struts.get(station);
  if (model) return model;
  model = evaSolids(
    (station.plan.outside ?? []).flatMap(({ id, at, mount }) => {
      if (!mount) return [];
      const [x, y] = [mount[0] - at[0], mount[1] - at[1]],
        k = STATION_ARM_HALF_M / Math.hypot(x, y),
        // It ends deep in the hull: nobody is ever pushed out at that end.
        end = [mount[0] + 2 * x * k, mount[1] + 2 * y * k] as const,
        [sx, sy] = [-y * k, x * k];
      return [
        {
          id: `${id}:strut`,
          outer: [
            [at[0] - sx, at[1] - sy],
            [end[0] - sx, end[1] - sy],
            [end[0] + sx, end[1] + sy],
            [at[0] + sx, at[1] + sy],
          ],
        },
      ];
    }),
  );
  struts.set(station, model);
  return model;
}

const platforms = new WeakMap<CompiledStation, EvaShipModel>();
/** The platforms at the end of the turret arms, without the station: solid for shots and for
 * somebody on a spacewalk. */
export function stationPlatformModel(station: CompiledStation): EvaShipModel {
  let model = platforms.get(station);
  if (model) return model;
  const heads = (station.plan.outside ?? []).filter(
    ({ kind, mount }) => kind === "turret" && !!mount,
  );
  model = evaSolids(
    heads.map(({ id, at }) => ({
      id,
      outer: Array.from({ length: 12 }, (_, i): P2 => {
        const a = (i * Math.PI) / 6;
        return [
          at[0] + STATION_ARM_HEAD_M * Math.cos(a),
          at[1] + STATION_ARM_HEAD_M * Math.sin(a),
        ];
      }),
    })),
  );
  platforms.set(station, model);
  return model;
}

const models = new WeakMap<CompiledStation, EvaShipModel>();
/** What shots at a station meet: its hull and the platforms of its guns. The
 * station's own guns stand on those, so they look past them at the hull. */
export function stationTargetModel(station: CompiledStation): EvaShipModel {
  let model = models.get(station);
  if (model) return model;
  const hull = stationHullModel(station),
    arms = stationPlatformModel(station);
  model = {
    ...hull,
    hull: [...hull.hull, ...arms.hull],
    radiusM: Math.max(hull.radiusM, arms.radiusM),
  };
  models.set(station, model);
  return model;
}

/** The wing nearest to a point of the hull, station frame. */
export function stationWingAt(plan: StationPlan, at: StationPoint) {
  let best = Infinity,
    found = plan.wings[0];
  for (const wing of plan.wings) {
    const [x, y] = stationToWing(wing, at),
      [x0, y0, x1, y1] = wing.bounds,
      d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
    if (d < best) {
      best = d;
      found = wing;
    }
  }
  return found;
}

/** Energy in a laser that has charged since its last shot, or since the station
 * went to action stations. Nothing has to be written while it charges. */
export function stationLaserJ(
  component: ShipComponentDefinition,
  capacityJ: number,
  chargingS: number,
  supply: number,
) {
  const rateW = (component.power.activeKw - component.power.idleKw) * 1000;
  return Math.min(capacityJ, Math.max(0, chargingS) * rateW * supply);
}
