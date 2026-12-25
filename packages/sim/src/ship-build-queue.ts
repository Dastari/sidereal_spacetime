/**
 * Pure rules and timing for the drone build queue (#940, #986).
 *
 * Uses the unified utility drone rule set (`@sidereal/sim/drone-rules`):
 * - Every drone physically hauls `carryItems` (1-2 at basic/low level, scaling with RPG quality &
 *   level) from cargo hold / crates / station stock to the section, welds, returns, and recharges.
 * - Station dock lends 4 slow basic drones (`quality: "station"`) so no player is ever stuck;
 *   away from a station (or with a faster own bay) the ship uses its own powered drone bays.
 * - Progress is derived from timestamps so the server writes only once per finished piece.
 */
import { G, placedTileSize } from "@sidereal/content/construction-grammar";
import {
  DEFAULT_BUILD_HAUL_DISTANCE_M,
  STATION_LENDER_DRONES,
  droneSpecFor,
  type DroneQuality,
  type DroneSpec,
} from "@sidereal/content/drone-rules";
import type { Bill } from "@sidereal/content/industry-core";
import {
  addBill,
  partMaterials,
  STRUCTURE_MATERIALS,
} from "@sidereal/content/ship-materials";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import { shipRoomStamp } from "@sidereal/content/ship-room-stamps";
import {
  fixtureDesignTexels,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  droneSpecFromTier,
  planDroneTrips,
  stepHaulItems,
  uniformDroneFleet,
} from "./drone-rules";
import { shipOrder, type ShipOrder } from "./ship-order";
import {
  editVessel,
  PLAYER_PROFILE,
  vesselPieces,
  type VesselCommand,
} from "./vessel-edit";

export type ShipBuildMode = "instant" | "queue";
/** Drone tier/quality stored in `ship_build_queue.droneTier` (keeps legacy "small"/"medium"). */
export type BuildDroneTier = DroneQuality | "small" | "medium";

export interface BuildDroneSpec {
  readonly tier: BuildDroneTier;
  /** Items/plates carried per trip. */
  readonly carryUnits: number;
  /** Cruise speed in metres per second. */
  readonly speedMs: number;
  /** Nominal round-trip flight seconds at default haul distance (10 m). */
  readonly flightSeconds: number;
  /** Weld/install time per item in seconds. */
  readonly weldSecondsPerItem: number;
  /** Equivalent items welded per second while on site. */
  readonly buildUnitsPerSecond: number;
  /** Active work seconds before returning to charge. */
  readonly workSeconds: number;
  /** Charge duration in seconds after each work cycle. */
  readonly chargeSeconds: number;
  /** Underlying unified drone spec. */
  readonly unified: DroneSpec;
}

function toBuildSpec(tier: BuildDroneTier, unified: DroneSpec): BuildDroneSpec {
  return {
    tier,
    carryUnits: unified.carryItems,
    speedMs: unified.speedMs,
    flightSeconds:
      (2 * DEFAULT_BUILD_HAUL_DISTANCE_M) / unified.speedMs +
      unified.pickupSeconds,
    weldSecondsPerItem: unified.weldSecondsPerItem,
    buildUnitsPerSecond: 1 / Math.max(0.1, unified.weldSecondsPerItem),
    workSeconds: unified.workSeconds,
    chargeSeconds: unified.chargeSeconds,
    unified,
  };
}

export const BUILD_DRONE_SPECS: Readonly<
  Record<BuildDroneTier, BuildDroneSpec>
> = {
  station: toBuildSpec("station", droneSpecFor("station", 1)),
  common: toBuildSpec("common", droneSpecFor("common", 1)),
  uncommon: toBuildSpec("uncommon", droneSpecFor("uncommon", 1)),
  rare: toBuildSpec("rare", droneSpecFor("rare", 1)),
  epic: toBuildSpec("epic", droneSpecFor("epic", 1)),
  legendary: toBuildSpec("legendary", droneSpecFor("legendary", 1)),
  // Legacy aliases kept for rows written before the unified drone rule set.
  small: toBuildSpec("small", droneSpecFor("station", 1)),
  medium: toBuildSpec("medium", droneSpecFor("uncommon", 1)),
};

/** Build spec for any RPG drone quality & item level (or legacy tier string). */
export function buildDroneSpecFor(tier: string, itemLevel = 1): BuildDroneSpec {
  const unified = droneSpecFromTier(tier, itemLevel);
  return toBuildSpec(unified.quality, unified);
}

/** A station dock lends four slow basic drones so no player is ever stuck without a drone. */
export const STATION_BUILD_DRONES = {
  tier: STATION_LENDER_DRONES.quality,
  quality: STATION_LENDER_DRONES.quality,
  itemLevel: STATION_LENDER_DRONES.itemLevel,
  count: STATION_LENDER_DRONES.count,
};

export interface BuildQueueStep {
  readonly kind: "remove" | "move" | "install" | "replace";
  readonly label: string;
  readonly commands: readonly VesselCommand[];
  /** Physical haul items/loads carried by drones for this step. */
  readonly units: number;
  /** Number of discrete cargo-to-section trips scheduled for this step. */
  readonly trips?: number;
  /** One-way haul distance in metres used to time this step. */
  readonly distanceM?: number;
  /** Drone work seconds (active seconds before charging) for this step. */
  readonly workSeconds: number;
  /** Wall-clock duration in microseconds (including real trips and recharge cycles). */
  readonly durationMicros: string;
  /** Materials/parts consumed from the reserved pool when this step completes. */
  readonly materialBill: Readonly<Bill>;
  /** Finished parts or raw materials returned when this step removes pieces. */
  readonly backBill: Readonly<Bill>;
  /** Midpoint [x, y] of the target piece in ship plan space, for active drone visuals. */
  readonly targetPlanAt?: readonly [number, number];
  /** True when the target piece sits on the roof/hull exterior rather than the cabin floor. */
  readonly targetExterior?: boolean;
  /** Ship-local [x, y, z] metres for rendering active build drones (set when queued on server). */
  readonly targetLocal?: readonly [number, number, number];
}

const MICROS_PER_SECOND = 1_000_000n;

/** Sum of units (kg) in a material bill. */
export function billUnits(bill: Readonly<Bill>): number {
  let total = 0;
  for (const n of Object.values(bill)) if (n > 0) total += n;
  return total;
}

/** Wall-clock seconds needed to accumulate `workSeconds` of active drone work, including recharges. */
export function wallSecondsForWork(
  workSeconds: number,
  drone: Pick<BuildDroneSpec, "workSeconds" | "chargeSeconds">,
): number {
  if (workSeconds <= 0) return 0;
  const cycles = Math.floor(workSeconds / drone.workSeconds);
  return workSeconds + cycles * drone.chargeSeconds;
}

/** Active work seconds (per drone) to complete a step of `units` with `droneCount` drones. */
export function stepWorkSeconds(
  units: number,
  drone: BuildDroneSpec,
  droneCount: number,
  distanceM = DEFAULT_BUILD_HAUL_DISTANCE_M,
): number {
  const plan = planDroneTrips(
    units,
    distanceM,
    uniformDroneFleet(drone.unified, droneCount),
    0,
  );
  return plan.activeWorkSeconds;
}

/** Wall-clock duration in microseconds for a step starting after `workSecondsUsed` active seconds. */
export function stepDurationMicros(
  units: number,
  drone: BuildDroneSpec,
  droneCount: number,
  workSecondsUsed: number,
  distanceM = DEFAULT_BUILD_HAUL_DISTANCE_M,
  fleet?: readonly DroneSpec[],
): { workSeconds: number; durationMicros: bigint; trips: number } {
  const activeFleet = fleet?.length
    ? fleet
    : uniformDroneFleet(drone.unified, droneCount);
  const plan = planDroneTrips(units, distanceM, activeFleet, workSecondsUsed);
  const seconds = Math.max(1, Math.ceil(plan.wallSeconds));
  return {
    workSeconds: plan.activeWorkSeconds,
    durationMicros: BigInt(seconds) * MICROS_PER_SECOND,
    trips: plan.totalTrips,
  };
}

/** Progress derived purely from timestamps without extra database writes. */
export function queueProgressAt(
  queue: {
    currentStep: number;
    totalSteps: number;
    stepStartedMicros: bigint;
    stepFinishesMicros: bigint;
    workSecondsUsed: number;
    droneTier: BuildDroneTier;
    status: string;
  },
  nowMicros: bigint,
): {
  stepProgress: number;
  overallProgress: number;
  remainingSeconds: number;
  charging: boolean;
} {
  if (queue.totalSteps <= 0) {
    return {
      stepProgress: 1,
      overallProgress: 1,
      remainingSeconds: 0,
      charging: false,
    };
  }
  const span = queue.stepFinishesMicros - queue.stepStartedMicros;
  const elapsed =
    nowMicros <= queue.stepStartedMicros
      ? 0n
      : nowMicros >= queue.stepFinishesMicros
        ? span
        : nowMicros - queue.stepStartedMicros;
  const stepProgress =
    span <= 0n ? 1 : Math.min(1, Math.max(0, Number(elapsed) / Number(span)));
  const overallProgress = Math.min(
    1,
    Math.max(0, (queue.currentStep + stepProgress) / queue.totalSteps),
  );
  const remainingMicros =
    nowMicros >= queue.stepFinishesMicros
      ? 0n
      : queue.stepFinishesMicros - nowMicros;
  const drone =
    BUILD_DRONE_SPECS[queue.droneTier as BuildDroneTier] ??
    buildDroneSpecFor(queue.droneTier);
  const elapsedSec = Number(elapsed) / 1_000_000;
  const cyclePos =
    (wallSecondsForWork(queue.workSecondsUsed, drone) + elapsedSec) %
    (drone.workSeconds + drone.chargeSeconds);
  const charging = queue.status === "active" && cyclePos >= drone.workSeconds;
  return {
    stepProgress,
    overallProgress,
    remainingSeconds: Math.ceil(Number(remainingMicros) / 1_000_000),
    charging,
  };
}

/** Material units of a single piece (part or cabin furniture). */
export function pieceMaterialBill(
  kind: "part" | "furniture",
  what: string,
  catalog: PrefabComponentCatalog,
): Bill {
  if (kind === "furniture") {
    const [w, d, h] = fixtureDesignTexels(what as PrefabFixtureDesign);
    return { ...STRUCTURE_MATERIALS.furniture((w * d * h) / 16 ** 3) };
  }
  const massKg = catalog.get(what)?.massKg ?? 0;
  return { ...partMaterials(what, massKg) };
}

/**
 * Total upfront material/part bill required to start a queued build.
 * Uses finished part items (`part.<id>`) when the player already holds them; otherwise falls back
 * to the part's raw material bill (`partMaterials`) so a player who makes a part pays only its material.
 */
export function buildOrderMaterials(
  order: ShipOrder,
  catalog: PrefabComponentCatalog,
  availableOf: (definitionId: string) => number,
): { required: Bill; missing: { definitionId: string; quantity: number }[] } {
  const required: Bill = { ...order.needs };
  const usedParts: Record<string, number> = {};
  for (const piece of order.goesIn) {
    if (piece.kind === "furniture") continue;
    const itemId = shipPartItemId(piece.what);
    const have = Math.max(0, availableOf(itemId) - (usedParts[itemId] ?? 0));
    if (have >= 1 && shipPart(itemId)) {
      usedParts[itemId] = (usedParts[itemId] ?? 0) + 1;
      addBill(required, { [itemId]: 1 });
    } else {
      addBill(required, pieceMaterialBill("part", piece.what, catalog));
    }
  }
  const missing: { definitionId: string; quantity: number }[] = [];
  for (const [definitionId, needed] of Object.entries(required)) {
    const have = availableOf(definitionId);
    if (have < needed) missing.push({ definitionId, quantity: needed - have });
  }
  missing.sort((a, b) => (a.definitionId < b.definitionId ? -1 : 1));
  return { required, missing };
}

/**
 * Decomposes validated commands into ordered piece-by-piece build steps that each produce a valid
 * intermediate ship document. Linked replacements (e.g. twin guns on one mount) stay in one step.
 */
export function buildQueueSteps(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  commands: readonly VesselCommand[],
  catalog: PrefabComponentCatalog,
  drone: BuildDroneSpec,
  droneCount: number,
  reservedBill: Readonly<Bill>,
  options?: {
    readonly fleet?: readonly DroneSpec[];
    readonly distanceM?: number;
  },
): BuildQueueStep[] {
  // Group commands into atomic units: linked `replace` commands of the same component stay together.
  const groups: VesselCommand[][] = [];
  const seen = new Set<number>();
  for (let i = 0; i < commands.length; i++) {
    if (seen.has(i)) continue;
    const cmd = commands[i]!;
    if (cmd.do === "replace") {
      const group: VesselCommand[] = [cmd];
      seen.add(i);
      for (let j = i + 1; j < commands.length; j++) {
        const other = commands[j]!;
        if (!seen.has(j) && other.do === "replace" && other.what === cmd.what) {
          group.push(other);
          seen.add(j);
        }
      }
      groups.push(group);
    } else {
      seen.add(i);
      groups.push([cmd]);
    }
  }

  // Merge consecutive groups when an intermediate step alone would violate editVessel rules
  // (e.g., removing a bunk before its replacement stands, or moving a piece onto a spot being cleared).
  const atomicGroups: VesselCommand[][] = [];
  let cursor = before;
  let pending: VesselCommand[] = [];
  for (const group of groups) {
    pending.push(...group);
    const check = editVessel(cursor, pending, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (check.ok) {
      atomicGroups.push(pending);
      cursor = check.document;
      pending = [];
    }
  }
  if (pending.length) {
    const finalCheck = editVessel(cursor, pending, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!finalCheck.ok) {
      // Fallback to single combined step matching the already-validated whole order.
      atomicGroups.length = 0;
      atomicGroups.push([...commands]);
    } else {
      atomicGroups.push(pending);
    }
  }

  const remainingReserved: Bill = { ...reservedBill };
  let workUsed = 0;
  let currentDoc = before;
  const steps: BuildQueueStep[] = [];

  for (let idx = 0; idx < atomicGroups.length; idx++) {
    const stepCommands = atomicGroups[idx]!;
    const edit = editVessel(currentDoc, stepCommands, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    const nextDoc = edit.ok ? edit.document : after;
    const stepOrd = shipOrder(currentDoc, nextDoc, catalog);
    const piecesNow = vesselPieces(currentDoc, catalog);
    const piecesNext = vesselPieces(nextDoc, catalog);

    const first = stepCommands[0]!;
    const kind: BuildQueueStep["kind"] =
      first.do === "remove" ||
      first.do === "hull-remove" ||
      first.do === "room-remove"
        ? "remove"
        : first.do === "move" || first.do === "room-move"
          ? "move"
          : first.do === "replace"
            ? "replace"
            : "install";
    const label = (() => {
      if (first.do === "hull-add")
        return stepCommands.length > 1
          ? `${stepCommands.length} hull tiles`
          : first.shape && first.shape !== "square"
            ? `${G.shapeTiles[first.shape].label} hull tile`
            : "Hull tile";
      if (first.do === "hull-remove")
        return stepCommands.length > 1
          ? `Remove ${stepCommands.length} hull tiles`
          : "Remove hull tile";
      if (first.do === "room-stamp")
        return shipRoomStamp(first.stamp)?.name ?? "Room";
      if (first.do === "room-move") {
        const rm = currentDoc.rooms.find((r) => r.id === first.id);
        return `Move ${rm?.label ?? "room"}`;
      }
      if (first.do === "room-remove") {
        const rm = currentDoc.rooms.find((r) => r.id === first.id);
        return `Remove ${rm?.label ?? "room"}`;
      }
      if (stepOrd.goesIn.length)
        return stepOrd.goesIn.map((p) => p.name).join(", ");
      if (stepOrd.comesOut.length)
        return `Remove ${stepOrd.comesOut.map((p) => p.name).join(", ")}`;
      if (stepOrd.moves.length)
        return `Move ${stepOrd.moves.map((m) => m.to.name).join(", ")}`;
      const fallback =
        piecesNext.find((p) => "id" in first && p.id === first.id)?.name ??
        piecesNow.find((p) => "id" in first && p.id === first.id)?.name;
      return fallback ?? "Ship change";
    })();

    // Allocate this step's material consumption from the remaining reserved pool.
    const materialBill: Bill = {};
    const takeReserved = (id: string, qty: number) => {
      const take = Math.min(qty, remainingReserved[id] ?? 0);
      if (take > 0) {
        addBill(materialBill, { [id]: take });
        addBill(remainingReserved, { [id]: take }, -1);
      }
      return take;
    };
    for (const [id, qty] of Object.entries(stepOrd.needs))
      takeReserved(id, qty);
    for (const piece of stepOrd.goesIn) {
      if (piece.kind === "furniture") continue;
      const itemId = shipPartItemId(piece.what);
      if (takeReserved(itemId, 1) === 0) {
        for (const [matId, qty] of Object.entries(
          pieceMaterialBill("part", piece.what, catalog),
        ))
          takeReserved(matId, qty);
      }
    }
    // Last step claims any rounding residual still in reserved so reserved reaches 0 on completion.
    if (idx === atomicGroups.length - 1) {
      for (const [id, qty] of Object.entries({ ...remainingReserved }))
        takeReserved(id, qty);
    }

    const backBill: Bill = { ...stepOrd.left };
    for (const piece of stepOrd.comesOut) {
      if (piece.kind === "furniture") continue;
      const itemId = shipPartItemId(piece.what);
      addBill(
        backBill,
        shipPart(itemId)
          ? { [itemId]: 1 }
          : pieceMaterialBill("part", piece.what, catalog),
      );
    }

    // Physical haul loads carried by drones for this step (plates/frames 1-for-1, parts by load).
    const units = stepHaulItems(materialBill, stepOrd, backBill, catalog);

    const hullTarget: readonly [number, number] | undefined = (() => {
      if (first.do === "hull-add") {
        const [tw, th] = placedTileSize({
          shape: first.shape ?? "square",
          rot: first.rot ?? 0,
        });
        return [first.cell[0] + tw / 2, first.cell[1] + th / 2];
      }
      if (first.do === "hull-remove") {
        const removedTile = currentDoc.volumes
          .find((v) => v.kind === "hull" && v.deck === 0)
          ?.tiles.find((t) => {
            const [tw, th] = placedTileSize(t);
            return (
              first.cell[0] >= t.x &&
              first.cell[0] < t.x + tw &&
              first.cell[1] >= t.y &&
              first.cell[1] < t.y + th
            );
          });
        if (removedTile) {
          const [tw, th] = placedTileSize(removedTile);
          return [removedTile.x + tw / 2, removedTile.y + th / 2];
        }
        return [first.cell[0] + 0.5, first.cell[1] + 0.5];
      }
      return undefined;
    })();
    const roomTarget: readonly [number, number] | undefined = (() => {
      if (first.do === "room-stamp" || first.do === "room-move") {
        const rm = nextDoc.rooms.find((r) => r.id === first.id);
        return rm
          ? [(rm.rect[0] + rm.rect[2]) / 2, (rm.rect[1] + rm.rect[3]) / 2]
          : undefined;
      }
      if (first.do === "room-remove") {
        const rm = currentDoc.rooms.find((r) => r.id === first.id);
        return rm
          ? [(rm.rect[0] + rm.rect[2]) / 2, (rm.rect[1] + rm.rect[3]) / 2]
          : undefined;
      }
      return undefined;
    })();
    const targetPiece =
      stepOrd.goesIn[0] ??
      stepOrd.moves[0]?.to ??
      stepOrd.comesOut[0] ??
      piecesNext.find((p) => "id" in first && p.id === first.id) ??
      piecesNow.find((p) => "id" in first && p.id === first.id);
    const targetPlanAt: readonly [number, number] | undefined =
      hullTarget ??
      roomTarget ??
      (targetPiece
        ? [
            (targetPiece.rect[0] + targetPiece.rect[2]) / 2,
            (targetPiece.rect[1] + targetPiece.rect[3]) / 2,
          ]
        : undefined);
    const targetExterior = hullTarget
      ? true
      : roomTarget
        ? false
        : targetPiece
          ? targetPiece.kind === "roof" || targetPiece.kind === "side"
          : false;

    const distanceM = options?.distanceM ?? DEFAULT_BUILD_HAUL_DISTANCE_M;
    const { workSeconds, durationMicros, trips } = stepDurationMicros(
      units,
      drone,
      droneCount,
      workUsed,
      distanceM,
      options?.fleet,
    );
    workUsed += workSeconds;
    steps.push({
      kind,
      label,
      commands: stepCommands,
      units,
      trips,
      distanceM,
      workSeconds,
      durationMicros: durationMicros.toString(),
      materialBill,
      backBill,
      ...(targetPlanAt ? { targetPlanAt, targetExterior } : {}),
    });
    currentDoc = nextDoc;
  }

  return steps;
}

/** Human-readable build duration (e.g. "45 s", "4 min 12 s", "1 h 5 min"). */
export function formatBuildDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  if (s < 60) return `${s} s`;
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  return secs > 0 ? `${mins} min ${secs} s` : `${mins} min`;
}

export interface BuildDroneFlight {
  readonly slot: number;
  readonly phase: "welding" | "flying" | "docked";
  readonly position: [number, number, number];
  readonly workMs: number;
}

/** Computes active repair-drone view flights orbiting the current build piece. */
export function buildDroneFlights(
  queue: {
    readonly droneCount: number;
    readonly status: string;
    readonly currentTarget: readonly [number, number, number] | undefined;
  },
  nowMs: number,
): BuildDroneFlight[] {
  if (queue.status !== "active" || !queue.currentTarget) return [];
  const count = Math.max(1, Math.min(8, Math.floor(queue.droneCount)));
  const [tx, ty, tz] = queue.currentTarget;
  const t = nowMs / 1000;
  const flights: BuildDroneFlight[] = [];
  for (let slot = 0; slot < count; slot++) {
    const angle = (slot / count) * Math.PI * 2 + t * 0.65;
    const radius = count === 1 ? 0.45 : 0.72;
    const bob = Math.sin(t * 2.1 + slot * 1.7) * 0.08;
    flights.push({
      slot,
      phase: "welding",
      position: [
        tx + Math.cos(angle) * radius,
        ty + Math.sin(angle) * radius,
        tz + bob,
      ],
      workMs: Math.max(1, Math.floor(nowMs)),
    });
  }
  return flights;
}
