/**
 * Pure multi-drone real-trip simulation shared by ship building, repair bays, and space salvage
 * (#940, #986).
 *
 * Every drone physically flies from its supply point (cargo hold / crates / station stock / bay)
 * to the work target, delivers/welds or gathers up to `carryItems`, returns, and recharges when
 * its battery runs down. Adding more drones or higher RPG quality/level drones is strictly
 * monotone (never slower).
 */
import {
  DEFAULT_BUILD_HAUL_DISTANCE_M,
  DRONE_BASE_PROFILES,
  FINISHED_PART_LOAD_KG,
  FINISHED_PART_MAX_LOADS,
  FINISHED_PART_MIN_LOADS,
  RAW_PART_BUNDLE_KG,
  STATION_LENDER_DRONES,
  droneSpecFor,
  isDroneQuality,
  type DroneIdentity,
  type DroneQuality,
  type DroneSpec,
} from "@sidereal/content/drone-rules";
import type { Bill } from "@sidereal/content/industry-core";
import {
  SHIP_MATERIAL_PRICE,
  partMaterials,
} from "@sidereal/content/ship-materials";
import { shipPart } from "@sidereal/content/ship-part-items";
import type { PrefabComponentCatalog } from "@sidereal/content/ship-prefab";
import type { ShipOrder } from "./ship-order";

export {
  DEFAULT_BUILD_HAUL_DISTANCE_M,
  STATION_LENDER_DRONES,
  droneSpecFor,
  isDroneQuality,
  type DroneIdentity,
  type DroneQuality,
  type DroneSpec,
};

/** Structural materials hauled 1-for-1 (1 plate / frame / seal / wire / glass / paint = 1 item). */
const STRUCTURE_ITEM_IDS = new Set([
  "alloy-sheet",
  "metal-frame",
  "pressure-seal",
  "wire",
  "hull-paint",
  "glass",
  "patch-kit",
]);

export interface DroneTrip {
  readonly droneIndex: number;
  readonly tripIndex: number;
  readonly items: number;
  /** Seconds since step start when the drone leaves the source with its load. */
  readonly departSourceS: number;
  /** Seconds since step start when the drone reaches the target section. */
  readonly arriveTargetS: number;
  /** Seconds since step start when welding/installing this load finishes. */
  readonly finishWeldS: number;
  /** Seconds since step start when the drone returns to the source/bay. */
  readonly returnSourceS: number;
  /** Recharge seconds taken immediately after returning (0 if battery still has charge). */
  readonly chargeAfterS: number;
}

export interface DroneFleetPlan {
  readonly trips: readonly DroneTrip[];
  readonly totalTrips: number;
  /** Active (non-charging) work seconds accumulated by the fleet for this step. */
  readonly activeWorkSeconds: number;
  /** Total wall-clock seconds from first departure to final completion (including recharges). */
  readonly wallSeconds: number;
  readonly distanceM: number;
}

/** Resolves a stored tier/quality string (including legacy "small"/"medium") to a `DroneSpec`. */
export function droneSpecFromTier(tier: string, itemLevel = 1): DroneSpec {
  if (isDroneQuality(tier)) return droneSpecFor(tier, itemLevel);
  if (tier === "medium") return droneSpecFor("uncommon", itemLevel);
  return droneSpecFor("station", 1);
}

/** Builds a homogeneous fleet of `count` drones with the given spec. */
export function uniformDroneFleet(spec: DroneSpec, count: number): DroneSpec[] {
  const n = Math.max(1, Math.floor(count) || 1);
  return Array.from({ length: n }, () => spec);
}

/** One-way cruise flight time (seconds) for `distanceM` at `drone.speedMs`. */
export function droneFlightSeconds(
  distanceM: number,
  drone: DroneSpec,
): number {
  const safeDist = Math.max(
    1,
    Number.isFinite(distanceM) ? distanceM : DEFAULT_BUILD_HAUL_DISTANCE_M,
  );
  return safeDist / Math.max(0.5, drone.speedMs);
}

/**
 * Plans discrete cargo-to-section-and-back trips across a fleet of drones.
 *
 * - Each trip carries `1..drone.carryItems` items.
 * - For small item counts (`items <= sum(carry)`), loads are split across available drones so
 *   every drone contributes in parallel and adding drones never increases build time.
 * - Tracks per-drone battery (`workSeconds` active, then `chargeSeconds` dock recharge).
 * - `priorWorkSeconds` carries battery wear across consecutive steps in a queue.
 */
export function planDroneTrips(
  totalItems: number,
  distanceM: number,
  fleet: readonly DroneSpec[],
  priorWorkSeconds = 0,
): DroneFleetPlan {
  const drones = fleet.length
    ? [...fleet].sort(
        (a, b) =>
          b.carryItems * b.speedMs - a.carryItems * a.speedMs ||
          b.speedMs - a.speedMs,
      )
    : [droneSpecFor("station", 1)];
  const safeDist = Math.max(
    1,
    Number.isFinite(distanceM) ? distanceM : DEFAULT_BUILD_HAUL_DISTANCE_M,
  );
  const safeItems = Math.max(1, Math.ceil(totalItems));

  // Initial battery offset carried over from earlier steps in the same queue.
  const initialUsed = Math.max(
    0,
    Number.isFinite(priorWorkSeconds) ? priorWorkSeconds : 0,
  );
  // Small deterministic per-drone launch stagger so multi-drone fleets launch one after another
  // in a steady stream instead of flying as a synchronized clump.
  const launchStaggerS = 0.85;
  const workers = drones.map((spec, index) => ({
    index,
    spec,
    clockS: index * launchStaggerS,
    batteryUsedS: initialUsed % spec.workSeconds,
    activeS: 0,
    tripCount: 0,
  }));

  const trips: DroneTrip[] = [];
  let remaining = safeItems;

  while (remaining > 0) {
    // Pick the drone that will finish its next trip soonest (tie-break by earliest availability).
    workers.sort((a, b) => a.clockS - b.clockS || a.index - b.index);
    const w = workers[0]!;
    // Count how many idle/ready drones can share the remaining items right now (including
    // staggered siblings launching right behind this slot) so small jobs fan out cleanly.
    const readyWindow = Math.max(0.05, launchStaggerS * drones.length);
    const readyCount = workers.filter(
      (other) => other.clockS <= w.clockS + readyWindow,
    ).length;
    const fairShare = Math.max(
      1,
      Math.ceil(remaining / Math.max(1, readyCount)),
    );
    const carry = Math.min(remaining, w.spec.carryItems, fairShare);

    const oneWayS = droneFlightSeconds(safeDist, w.spec);
    const halfOverhead = w.spec.pickupSeconds * 0.5;
    const departSourceS = w.clockS + halfOverhead;
    const arriveTargetS = departSourceS + oneWayS;
    const weldS = carry * w.spec.weldSecondsPerItem;
    const finishWeldS = arriveTargetS + weldS;
    const returnSourceS = finishWeldS + oneWayS + halfOverhead;
    const tripWorkS = returnSourceS - w.clockS;

    w.activeS += tripWorkS;
    w.batteryUsedS += tripWorkS;
    let chargeAfterS = 0;
    remaining -= carry;
    // Only recharge after the trip if more work remains or a full battery cycle rolled over.
    if (w.batteryUsedS >= w.spec.workSeconds && remaining > 0) {
      const cycles = Math.floor(w.batteryUsedS / w.spec.workSeconds);
      chargeAfterS = cycles * w.spec.chargeSeconds;
      w.batteryUsedS -= cycles * w.spec.workSeconds;
    }

    trips.push({
      droneIndex: w.index,
      tripIndex: w.tripCount++,
      items: carry,
      departSourceS,
      arriveTargetS,
      finishWeldS,
      returnSourceS,
      chargeAfterS,
    });
    w.clockS = returnSourceS + chargeAfterS;
  }

  // Build completes when the final weld finishes (the last return flight doesn't block piece spawn,
  // while multi-trip jobs naturally include every intermediate return & recharge).
  const wallSeconds = Math.max(
    1,
    trips.reduce((max, t) => Math.max(max, t.finishWeldS), 0),
  );
  const activeWorkSeconds =
    workers.reduce((sum, w) => sum + w.activeS, 0) / workers.length;

  return {
    trips,
    totalTrips: trips.length,
    activeWorkSeconds,
    wallSeconds,
    distanceM: safeDist,
  };
}

/** Throughput score (items/sec) used to compare two fleets (e.g. own bay vs station basic). */
export function fleetThroughput(
  fleet: readonly DroneSpec[],
  distanceM = DEFAULT_BUILD_HAUL_DISTANCE_M,
): number {
  let sum = 0;
  for (const d of fleet) {
    const tripWork =
      (2 * Math.max(1, distanceM)) / d.speedMs +
      d.pickupSeconds +
      d.carryItems * d.weldSecondsPerItem;
    const duty = d.workSeconds / (d.workSeconds + d.chargeSeconds);
    sum += (d.carryItems / tripWork) * duty;
  }
  return sum;
}

/**
 * Converts a build step's material & part bill into physical haul loads for drones:
 * - Structural plates/frames/seals/wire/glass/paint: 1-for-1 (1 plate = 1 item).
 * - Prefabricated ship parts (`part.<id>`): modular assembly loads by mass (`2..32`).
 * - Raw ingots/resin used to fabricate a part on-site: `1` bundle per `RAW_PART_BUNDLE_KG` (10 kg).
 * - Removals / moves without added material: half load (at least 1).
 */
export function stepHaulItems(
  materialBill: Readonly<Bill>,
  stepOrd: Pick<ShipOrder, "goesIn" | "comesOut" | "moves">,
  backBill: Readonly<Bill>,
  catalog: PrefabComponentCatalog,
): number {
  let loads = 0;
  for (const [id, qty] of Object.entries(materialBill)) {
    if (qty <= 0) continue;
    const part = shipPart(id);
    if (part) {
      const massKg = catalog.get(part.id)?.massKg ?? part.massKg ?? 50;
      const perPart = Math.max(
        FINISHED_PART_MIN_LOADS,
        Math.min(
          FINISHED_PART_MAX_LOADS,
          Math.ceil(massKg / FINISHED_PART_LOAD_KG),
        ),
      );
      loads += qty * perPart;
    } else if (STRUCTURE_ITEM_IDS.has(id)) {
      loads += qty;
    } else if (id in SHIP_MATERIAL_PRICE) {
      loads += Math.max(1, Math.ceil(qty / RAW_PART_BUNDLE_KG));
    } else {
      loads += qty;
    }
  }
  if (loads > 0) return loads;

  // Removals or moves that need no new material still take drone trips to strip/relocate.
  for (const p of stepOrd.comesOut) {
    if (p.kind === "furniture") {
      loads += 2;
    } else {
      const massKg = catalog.get(p.what)?.massKg ?? 50;
      loads += Math.max(
        1,
        Math.ceil(
          Math.min(
            FINISHED_PART_MAX_LOADS,
            Math.ceil(massKg / FINISHED_PART_LOAD_KG),
          ) * 0.5,
        ),
      );
    }
  }
  for (const m of stepOrd.moves) {
    const massKg = catalog.get(m.to.what)?.massKg ?? 40;
    loads += Math.max(
      1,
      Math.min(12, Math.ceil(massKg / (FINISHED_PART_LOAD_KG * 2))),
    );
  }
  if (loads === 0) {
    let backTotal = 0;
    for (const [id, qty] of Object.entries(backBill)) {
      if (qty <= 0) continue;
      backTotal += STRUCTURE_ITEM_IDS.has(id)
        ? qty
        : Math.max(1, Math.ceil(qty / RAW_PART_BUNDLE_KG));
    }
    if (backTotal > 0) loads = Math.max(1, Math.ceil(backTotal * 0.5));
  }
  return Math.max(1, loads);
}

/** Deterministic one-trip timing for a space salvage drone using the unified drone spec. */
export function unifiedSalvageSchedule(
  nowMicros: bigint,
  distanceM: number,
  drone: DroneSpec,
): {
  startMicros: bigint;
  arriveMicros: bigint;
  departMicros: bigint;
  returnMicros: bigint;
  carryItems: number;
} {
  const flightMicros = BigInt(
    Math.max(500_000, Math.round(droneFlightSeconds(distanceM, drone) * 1e6)),
  );
  const gatherMicros = BigInt(Math.round(drone.gatherSeconds * 1e6));
  const arriveMicros = nowMicros + flightMicros;
  const departMicros = arriveMicros + gatherMicros;
  const returnMicros = departMicros + flightMicros;
  return {
    startMicros: nowMicros,
    arriveMicros,
    departMicros,
    returnMicros,
    carryItems: drone.carryItems,
  };
}

/** Default fleet for a docked station berth (4 slow basic station drones). */
export function stationLenderFleet(): DroneSpec[] {
  return uniformDroneFleet(
    droneSpecFor(
      STATION_LENDER_DRONES.quality,
      STATION_LENDER_DRONES.itemLevel,
    ),
    STATION_LENDER_DRONES.count,
  );
}

/** Best single quality/level label summarizing a heterogeneous fleet. */
export function summarizeDroneFleet(fleet: readonly DroneSpec[]): {
  quality: DroneQuality;
  itemLevel: number;
  count: number;
} {
  if (!fleet.length) {
    return {
      quality: STATION_LENDER_DRONES.quality,
      itemLevel: STATION_LENDER_DRONES.itemLevel,
      count: STATION_LENDER_DRONES.count,
    };
  }
  const order = Object.keys(DRONE_BASE_PROFILES);
  let best = fleet[0]!;
  for (const d of fleet) {
    const rankDiff = order.indexOf(d.quality) - order.indexOf(best.quality);
    if (rankDiff > 0 || (rankDiff === 0 && d.itemLevel > best.itemLevel)) {
      best = d;
    }
  }
  return {
    quality: best.quality,
    itemLevel: best.itemLevel,
    count: fleet.length,
  };
}
