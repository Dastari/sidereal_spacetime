/**
 * The ship of a delivery as people see it (#999): which berth it takes, where it is at any moment and
 * how its crates cross to the landing zone. Everything follows from its arrival time, like the crates
 * of `station-cargo.ts`, so there is no row for a step and server and browser find the same place.
 *
 * Nobody can stop a delivery: the goods arrive on time also when no berth is free. Then only the ship
 * is not to be seen. It never uses a hangar, where people walk.
 */
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  DELIVERY_ROUTES,
  type DeliveryRoute,
} from "@sidereal/content/shop-economy";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { cargoContainerSpec } from "./cargo-containers";
import {
  type ActuatorDefinition,
  transformFlightVector,
} from "./flight-definition";
import { prefabFlightModel } from "./prefab-flight";
import { prefabEvaModel, rotate, wrapAngle, type EvaShipModel } from "./eva";
import {
  cargoBayAt,
  cargoPath,
  chooseEmitter,
  type CratePose,
  crateCentre,
  type FloorCrate,
  freeFloorSpot,
  STATION_CARGO,
} from "./station-cargo";
import {
  type BerthFit,
  berthFrame,
  berthState,
  type BerthTraffic,
  fitBerth,
  shipBerths,
  shipDockProfile,
  type StationPose,
  stationToWorld,
} from "./station-docking";

export const DELIVERY_SHIP = {
  /** The berth is kept this long before the ship arrives (s). */
  noticeSeconds: 120,
  /** It comes into sight this long before it arrives, and is gone this long after it left. */
  wayInSeconds: 50,
  wayOutSeconds: 45,
  staySeconds: 240,
  /** The berth takes hold of it this long before, and lets go this long after (s). */
  clampSeconds: 6,
  /** The crates stand on the freight deck this long after the arrival. */
  cratesSeconds: 30 * 60,
  crate: "cargo-crate-medium",
  mostCrates: 8,
  /** Between two crates in the beams, and before the first (s). */
  crateGapSeconds: 5,
} as const;

interface Hull {
  doc: ShipPrefabDocumentV1;
  engines?: readonly string[];
  model: EvaShipModel;
  profile: ReturnType<typeof shipDockProfile>;
}
const hulls = new Map<string, Hull | undefined>();
const hullOf = (route: DeliveryRoute) =>
  hullOfShip(DELIVERY_ROUTES[route].ship);
function hullOfShip(id: string): Hull | undefined {
  if (!hulls.has(id)) {
    const doc = prefabById(id),
      model = doc && prefabEvaModel(doc, defaultPrefabComponentCatalog());
    hulls.set(
      id,
      model && {
        doc: doc!,
        model,
        profile: shipDockProfile(model, doc!.sizeClass),
      },
    );
  }
  return hulls.get(id);
}
/** The engines that push it ahead, as its exhaust names them. */
export const deliveryShipEngines = (route: DeliveryRoute) =>
  sceneryEngines(DELIVERY_ROUTES[route].ship);
export function sceneryEngines(ship: string): readonly string[] {
  const hull = hullOfShip(ship);
  if (!hull) return [];
  if (!hull.engines) {
    const { parts, catalog } = prefabFlightModel(
      hull.doc,
      defaultPrefabComponentCatalog(),
    );
    hull.engines = parts.flatMap(({ sourceId, definitionId, rotation }) => {
      const part = catalog.definitions.find(({ id }) => id === definitionId);
      return part?.kind === "actuator" &&
        transformFlightVector(
          (part as ActuatorDefinition).forceAxis,
          rotation,
          false,
        )[0] > 0.7
        ? [sourceId]
        : [];
    });
  }
  return hull.engines;
}
export const deliveryShipRadiusM = (route: DeliveryRoute) =>
  hullOf(route)?.model.radiusM ?? 0;

/** The cargo bay when it is free, else a berth on the outer wall. */
export function deliveryBerth(
  plan: StationPlan,
  route: DeliveryRoute,
  traffic: BerthTraffic,
  clear: (fit: BerthFit) => boolean = () => true,
): BerthFit | undefined {
  const hull = hullOf(route);
  if (!hull) return;
  // They stay outside, where their crates are taken off.
  const berths = shipBerths(plan).filter(
    ({ kind }) => kind !== "bay" && kind !== "pad",
  );
  const cargoFirst = [
    ...berths.filter(({ kind }) => kind === "cargo"),
    ...berths.filter(({ kind }) => kind !== "cargo"),
  ];
  for (const { id } of cargoFirst) {
    if (berthState(plan, id, traffic) !== "free") continue;
    const result = fitBerth(plan, id, hull.profile);
    if (result.ok && clear(result.fit)) return result.fit;
  }
}

/** Crates of one delivery: their places on the landing zone, and the way of those that a beam brings. */
export interface DeliveryCrates {
  bayId: string;
  /** The berth of that bay. */
  berthId: string;
  sizeClass: string;
  hold?: CratePose;
  door?: StationPoint;
  slots: { x: number; y: number; turns: number; emitterId: string }[];
}
export function deliveryCrates(
  plan: StationPlan,
  route: DeliveryRoute,
  berth: Pick<BerthFit, "berthId" | "pose" | "entryId"> | undefined,
  /** Mass of the goods for each shop: every shop gets crates of its own. */
  loadsKg: readonly number[],
  /** Crates that stand on the landing zone, or are on their way to it. */
  there: readonly FloorCrate[],
): DeliveryCrates | undefined {
  const sizeClass = DELIVERY_SHIP.crate,
    spec = cargoContainerSpec(sizeClass)!,
    atBay = berth && cargoBayAt(plan, berth.berthId),
    bay = atBay ?? plan.cargoBays?.[0];
  if (!bay || !loadsKg.some((kg) => kg > 0)) return;
  const entry =
    atBay &&
    hullOf(route)?.model.entries.find(({ id }) => id === berth!.entryId);
  let hold: CratePose | undefined, door: StationPoint | undefined;
  if (entry) {
    const inside = stationToWorld(berth!.pose, [
      entry.hatch[0] - entry.normal[0] * 2,
      entry.hatch[1] - entry.normal[1] * 2,
    ]);
    door = stationToWorld(berth!.pose, entry.hatch);
    hold = { x: inside[0], y: inside[1], z: 0, turn: berth!.pose.heading };
  }
  const [x0, , x1, y1] = bay.landing,
    towards = door ?? ([(x0 + x1) / 2, y1] as const);
  const count = Math.min(
    DELIVERY_SHIP.mostCrates,
    loadsKg.reduce((sum, kg) => sum + Math.ceil(kg / spec.maxMassKg), 0),
  );
  const crates = [...there],
    slots: DeliveryCrates["slots"] = [];
  let busy = new Set<string>();
  while (slots.length < count) {
    const spot = freeFloorSpot(
      bay.landing,
      crates,
      sizeClass,
      STATION_CARGO.landingGapM,
      towards,
    );
    if (!spot) break;
    const slot = { sizeClass, ...spot },
      [x, y] = crateCentre(slot);
    let emitterId = "";
    if (hold) {
      const ends = { hold, landing: { x, y, z: 0, turn: 0 } },
        mass = spec.maxMassKg + spec.tareMassKg;
      if (busy.size === bay.emitters.length) busy = new Set();
      const beam = chooseEmitter(bay, busy, ends, mass);
      if (beam.ok) busy.add((emitterId = beam.emitterId));
    }
    crates.push(slot);
    slots.push({ x: spot.x, y: spot.y, turns: spot.quarterTurns, emitterId });
  }
  return {
    bayId: bay.id,
    berthId: bay.berth,
    sizeClass,
    hold,
    door,
    slots,
  };
}

/** The places that the crates of a delivery take on the landing zone. */
export const deliveryFloor = ({
  sizeClass,
  slots,
}: DeliveryCrates): FloorCrate[] =>
  slots.map(({ x, y, turns }) => ({ sizeClass, x, y, quarterTurns: turns }));

export interface SeenCrate {
  slot: DeliveryCrates["slots"][number];
  /** In a beam, seconds along its way; without it the crate stands on the floor. */
  beam?: number;
}
/** What is to be seen of the crates, `t` seconds after the arrival. */
export function deliveryCratesAt(
  plan: StationPlan,
  crates: DeliveryCrates,
  t: number,
): SeenCrate[] {
  if (t >= DELIVERY_SHIP.cratesSeconds) return [];
  const { berthId, hold, door, slots } = crates,
    gap = DELIVERY_SHIP.crateGapSeconds;
  const freeAt = new Map<string, number>();
  return slots.flatMap((slot, i): SeenCrate[] => {
    let start = gap * (i + 1);
    // Without a beam it comes with the lift, as crates from the store do.
    if (!hold || !door || !slot.emitterId) return t < start ? [] : [{ slot }];
    const [x, y] = crateCentre({
      sizeClass: crates.sizeClass,
      x: slot.x,
      y: slot.y,
      quarterTurns: slot.turns,
    });
    const { seconds } = cargoPath(plan, {
      berthId,
      hold,
      landing: { x, y, z: 0, turn: (slot.turns * Math.PI) / 2 },
      doorX: door[0],
      doorY: door[1],
    });
    // One emitter holds one crate.
    start = Math.max(start, freeAt.get(slot.emitterId) ?? 0);
    freeAt.set(slot.emitterId, start + seconds + 1);
    if (t < start) return [];
    return [t < start + seconds ? { slot, beam: t - start } : { slot }];
  });
}

/** How the berth holds it `t` seconds after its arrival, in the words of a player's berth. The last
 * metres count, so that it is seen from the deck as it slides in and out. */
export function deliveryShipPhase(
  t: number,
  staySeconds: number = DELIVERY_SHIP.staySeconds,
) {
  const { clampSeconds } = DELIVERY_SHIP;
  if (t < -clampSeconds || t > staySeconds + clampSeconds) return;
  return t < 0 ? "clamping" : t <= staySeconds ? "docked" : "releasing";
}

/**
 * Where the ship is `t` seconds after its arrival, in the station frame, and how hard its engines
 * push (0 to 1). It comes from behind, slides in to the wall, and leaves ahead. Undefined before it
 * is in sight and after it is gone.
 */
/** Brings the top of `u ** 3 * (1 - u) ** 2` to one: no swing at the berth, and none far outside. */
const SWING = 1 / (0.6 ** 3 * 0.4 ** 2);
export function deliveryShipPose(
  plan: StationPlan,
  berthId: string,
  rest: StationPose,
  t: number,
  staySeconds: number = DELIVERY_SHIP.staySeconds,
  /** The way swings out so far to one side in its middle, round something that is there. */
  asideM = 0,
  /** It sets off from rest, where the supply ship that flew here stands still. */
  fromRest = true,
): (StationPose & { thrust: number }) | undefined {
  const { wayInSeconds, wayOutSeconds } = DELIVERY_SHIP;
  const leaves = t > staySeconds,
    part = leaves
      ? (t - staySeconds) / wayOutSeconds
      : Math.max(0, -t / wayInSeconds);
  if (part > 1) return;
  const u = leaves || !fromRest ? part : part + part ** 3 * (1 - part);
  if (!u) return { ...rest, thrust: 0 };
  const berth = plan.berths.find(({ id }) => id === berthId);
  if (!berth) return;
  const f = berthFrame(plan, berth),
    nose = rotate([1, 0], rest.heading),
    ahead = nose[0] * f.along[0] + nose[1] * f.along[1] < -0.2 ? -1 : 1,
    side = leaves ? ahead : -ahead;
  // Straight away from the wall first; along it only when it is clear of its neighbours.
  const out = 200 * u ** 2 + 150 * u ** 3,
    along =
      side * 700 * u ** 4 + asideM * SWING * u ** 3 * Math.max(0, 1 - u) ** 2;
  const vOut = 400 * u + 450 * u ** 2,
    vAlong =
      side * 2800 * u ** 3 + asideM * SWING * u ** 2 * (1 - u) * (3 - 5 * u),
    way = leaves ? 1 : -1;
  const travel = Math.atan2(
    way * (f.along[1] * vAlong + f.out[1] * vOut),
    way * (f.along[0] * vAlong + f.out[0] * vOut),
  );
  const s = Math.min(1, Math.max(0, (u - 0.25) / 0.45)),
    turn = s * s * (3 - 2 * s);
  return {
    x: rest.x + f.along[0] * along + f.out[0] * out,
    y: rest.y + f.along[1] * along + f.out[1] * out,
    heading: wrapAngle(rest.heading + wrapAngle(travel - rest.heading) * turn),
    thrust: leaves ? turn : 0.35 * turn,
  };
}
