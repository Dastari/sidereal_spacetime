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
  readonly phase:
    "outbound" | "welding" | "return" | "charging" | "waiting" | "docked";
  readonly position: [number, number, number];
  readonly workMs: number;
  /** True while flying from cargo/station to the target section with a plate or part slung below. */
  readonly carryingPiece?: boolean;
  readonly quality?: DroneQuality;
}

export interface BuildStageVisual {
  readonly target: readonly [number, number, number];
  readonly origin: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  /** 0..1 fraction of the current piece's items welded so far. */
  readonly progress: number;
  /** Visual construction stage: 0 = waiting, 1 = frame, 2 = partial plating, 3 = final weld. */
  readonly stage: 0 | 1 | 2 | 3;
  readonly kind: BuildQueueStep["kind"];
  readonly paused: boolean;
  /** Commands for the current step so the renderer can reveal the real piece model bottom-up. */
  readonly commands?: readonly VesselCommand[];
}

export interface ParsedBuildTarget {
  readonly target: readonly [number, number, number];
  readonly origin: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly units: number;
  readonly kind: BuildQueueStep["kind"];
  readonly droneLevel: number;
  readonly commands?: readonly VesselCommand[];
}

/** Parses `own_ship_build_queue.currentTargetJson` (supports both rich object and legacy `[x,y,z]`). */
export function parseBuildTarget(json: string): ParsedBuildTarget | undefined {
  if (!json) return undefined;
  try {
    const raw = JSON.parse(json) as unknown;
    const isVec3 = (v: unknown): v is [number, number, number] =>
      Array.isArray(v) &&
      v.length === 3 &&
      v.every((n) => typeof n === "number" && Number.isFinite(n));
    if (isVec3(raw)) {
      return {
        target: raw,
        origin: [raw[0] - 8, raw[1] - 3, raw[2] + 0.6],
        size: [1.2, 1.2, 2.2],
        units: 8,
        kind: "install",
        droneLevel: 1,
      };
    }
    if (raw && typeof raw === "object") {
      const obj = raw as Record<string, unknown>;
      if (!isVec3(obj.target)) return undefined;
      const origin = isVec3(obj.origin)
        ? obj.origin
        : ([
            obj.target[0] - 8,
            obj.target[1] - 3,
            obj.target[2] + 0.6,
          ] as const);
      const size = isVec3(obj.size) ? obj.size : ([1.2, 1.2, 2.2] as const);
      const units =
        typeof obj.units === "number" && obj.units > 0 ? obj.units : 8;
      const kind =
        obj.kind === "remove" ||
        obj.kind === "move" ||
        obj.kind === "replace" ||
        obj.kind === "install"
          ? obj.kind
          : "install";
      const droneLevel =
        typeof obj.droneLevel === "number" && obj.droneLevel >= 1
          ? Math.floor(obj.droneLevel)
          : 1;
      const commands = Array.isArray(obj.commands)
        ? (obj.commands as VesselCommand[])
        : undefined;
      return {
        target: obj.target,
        origin,
        size,
        units,
        kind,
        droneLevel,
        ...(commands?.length ? { commands } : {}),
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Deterministic real-trip build drone poses (`cargo/station → section → weld → cargo/station`)
 * plus staged piece progress, driven directly by `planDroneTrips` from `drone-rules.ts`.
 */
export function buildDroneSceneState(
  queue: {
    readonly droneCount: number;
    readonly droneTier?: string;
    readonly droneLevel?: number;
    readonly status: string;
    readonly currentTarget: readonly [number, number, number] | undefined;
    readonly supplyOrigin?: readonly [number, number, number];
    readonly targetSize?: readonly [number, number, number];
    readonly stepUnits?: number;
    readonly stepKind?: BuildQueueStep["kind"];
    readonly stepCommands?: readonly VesselCommand[];
    readonly stepStartedMicros?: bigint;
    readonly stepFinishesMicros?: bigint;
    readonly workSecondsUsed?: number;
  },
  nowMs: number,
  nowMicros?: bigint,
): { readonly flights: BuildDroneFlight[]; readonly stage?: BuildStageVisual } {
  if (!queue.currentTarget) return { flights: [] };
  const count = Math.max(1, Math.min(8, Math.floor(queue.droneCount) || 1));
  const target = queue.currentTarget;
  const origin: readonly [number, number, number] = queue.supplyOrigin ?? [
    target[0] - 8,
    target[1] - 3,
    target[2] + 0.6,
  ];
  const size: readonly [number, number, number] = queue.targetSize ?? [
    1.2, 1.2, 2.2,
  ];
  const spec = buildDroneSpecFor(
    queue.droneTier ?? "station",
    queue.droneLevel ?? 1,
  ).unified;
  const kind = queue.stepKind ?? "install";
  const commands = queue.stepCommands;

  // Waiting / paused: keep drones parked in a visible hover cluster at the supply point.
  if (queue.status !== "active") {
    const showWaiting =
      queue.status === "paused_missing_material" ||
      queue.status === "paused_no_room";
    const t = nowMs / 1000;
    const flights: BuildDroneFlight[] = showWaiting
      ? Array.from({ length: count }, (_, slot) => {
          const angle = (slot / count) * Math.PI * 2 + 0.4;
          const r = count === 1 ? 0.35 : 0.72;
          return {
            slot,
            phase: "waiting",
            position: [
              origin[0] + Math.cos(angle) * r,
              origin[1] + Math.sin(angle) * r,
              origin[2] +
                0.25 +
                (slot % 2) * 0.16 +
                Math.sin(t * 1.8 + slot * 1.3) * 0.07,
            ],
            workMs: 0,
            carryingPiece: false,
            quality: spec.quality,
          };
        })
      : [];
    return {
      flights,
      stage: showWaiting
        ? {
            target,
            origin,
            size,
            progress: 0,
            stage: 0,
            kind,
            paused: true,
            ...(commands?.length ? { commands } : {}),
          }
        : undefined,
    };
  }

  const distM = Math.max(
    2,
    Math.hypot(target[0] - origin[0], target[1] - origin[1]),
  );
  const units = Math.max(1, Math.round(queue.stepUnits ?? 8));
  const fleet = uniformDroneFleet(spec, count);
  const plan = planDroneTrips(units, distM, fleet, queue.workSecondsUsed ?? 0);

  // Derive step elapsed seconds from authoritative timestamps when provided, else loop smoothly.
  let elapsedS: number;
  if (
    nowMicros !== undefined &&
    queue.stepStartedMicros !== undefined &&
    queue.stepFinishesMicros !== undefined &&
    queue.stepFinishesMicros > queue.stepStartedMicros
  ) {
    const spanS =
      Number(queue.stepFinishesMicros - queue.stepStartedMicros) / 1_000_000;
    const rawS = Math.max(
      0,
      Number(nowMicros - queue.stepStartedMicros) / 1_000_000,
    );
    const ratio = clamp01(spanS > 0 ? rawS / spanS : 1);
    elapsedS = ratio * plan.wallSeconds;
  } else {
    const cycleS = Math.max(4, plan.wallSeconds);
    elapsedS = (nowMs / 1000) % cycleS;
  }

  // Real progress of the section based on items welded across trips so far.
  let weldedItems = 0;
  for (const trip of plan.trips) {
    if (elapsedS >= trip.finishWeldS) {
      weldedItems += trip.items;
    } else if (elapsedS > trip.arriveTargetS) {
      const wSpan = Math.max(0.01, trip.finishWeldS - trip.arriveTargetS);
      weldedItems +=
        trip.items * clamp01((elapsedS - trip.arriveTargetS) / wSpan);
    }
  }
  const progress = clamp01(weldedItems / units);
  const stageNum: 1 | 2 | 3 = progress < 0.34 ? 1 : progress < 0.67 ? 2 : 3;

  const flights: BuildDroneFlight[] = [];
  const tSec = nowMs / 1000;
  // Unit perpendicular vector in XY so each drone flies its own lateral corridor and
  // outbound laden vs returning empty lanes stay separated.
  const vx = target[0] - origin[0];
  const vy = target[1] - origin[1];
  const vLen = Math.hypot(vx, vy) || 1;
  const perpX = -vy / vLen;
  const perpY = vx / vLen;

  for (let slot = 0; slot < count; slot++) {
    const mine = plan.trips.filter((tr) => tr.droneIndex === slot);
    const angle = (slot / count) * Math.PI * 2 + 0.4;
    const standOffR = count === 1 ? 0.55 : 0.78;
    const slotTarget: [number, number, number] = [
      target[0] + Math.cos(angle) * standOffR,
      target[1] + Math.sin(angle) * standOffR,
      target[2] + 0.35 + (slot % 2) * 0.14,
    ];
    const slotOrigin: [number, number, number] = [
      origin[0] + Math.cos(angle) * 0.65,
      origin[1] + Math.sin(angle) * 0.65,
      origin[2] + 0.25 + (slot % 2) * 0.16,
    ];
    // Deterministic per-drone path variation: distinct lateral lane and arc height.
    const centeredSlot = slot - (count - 1) * 0.5;
    const slotLaneM = centeredSlot * 0.55;
    const slotArcBias = 1.05 + (slot % 3) * 0.32;
    const halfPickup = spec.pickupSeconds * 0.5;

    const firstTrip = mine[0];
    if (!firstTrip) {
      flights.push({
        slot,
        phase: "docked",
        position: slotOrigin,
        workMs: 0,
        carryingPiece: false,
        quality: spec.quality,
      });
      continue;
    }

    // Staggered launch: wait cleanly at the cargo hold until this drone's first pickup begins.
    if (elapsedS < firstTrip.departSourceS - halfPickup) {
      flights.push({
        slot,
        phase: "waiting",
        position: [
          slotOrigin[0],
          slotOrigin[1],
          slotOrigin[2] + Math.sin(tSec * 2.0 + slot * 1.3) * 0.06,
        ],
        workMs: 0,
        carryingPiece: false,
        quality: spec.quality,
      });
      continue;
    }

    const activeTrip =
      mine.find(
        (tr) =>
          elapsedS >= tr.departSourceS - halfPickup &&
          elapsedS <= tr.returnSourceS + tr.chargeAfterS,
      ) ?? mine[mine.length - 1]!;

    if (elapsedS < activeTrip.departSourceS) {
      // Loading an alloy sheet/piece at cargo hold / station stock.
      flights.push({
        slot,
        phase: "outbound",
        position: [
          slotOrigin[0],
          slotOrigin[1],
          slotOrigin[2] + Math.sin(tSec * 2.4 + slot) * 0.05,
        ],
        workMs: 0,
        carryingPiece: true,
        quality: spec.quality,
      });
    } else if (elapsedS < activeTrip.arriveTargetS) {
      // Outbound flight: cargo/station -> section carrying the alloy sheet in its own lane.
      const span = Math.max(
        0.05,
        activeTrip.arriveTargetS - activeTrip.departSourceS,
      );
      const u = clamp01((elapsedS - activeTrip.departSourceS) / span);
      const arch = Math.sin(u * Math.PI);
      const lane = (slotLaneM + 0.38) * arch;
      const arcZ = arch * slotArcBias;
      flights.push({
        slot,
        phase: "outbound",
        position: [
          lerp(slotOrigin[0], slotTarget[0], u) + perpX * lane,
          lerp(slotOrigin[1], slotTarget[1], u) + perpY * lane,
          lerp(slotOrigin[2], slotTarget[2], u) + arcZ,
        ],
        workMs: 0,
        carryingPiece: true,
        quality: spec.quality,
      });
    } else if (elapsedS <= activeTrip.finishWeldS) {
      // On-site welding sweep above the rising cut line so drones stay clear of adjacent walls.
      const sweep = angle + (elapsedS - activeTrip.arriveTargetS) * 1.35;
      const r = count === 1 ? 0.38 : 0.62;
      const weldZ = Math.max(
        target[2] - 0.6 + progress * size[2],
        target[2] - 0.3,
      );
      flights.push({
        slot,
        phase: "welding",
        position: [
          target[0] + Math.cos(sweep) * r,
          target[1] + Math.sin(sweep) * r,
          weldZ + 0.55 + (slot % 2) * 0.12 + Math.sin(tSec * 3.1 + slot) * 0.05,
        ],
        workMs: Math.max(1, Math.floor(nowMs)),
        carryingPiece: false,
        quality: spec.quality,
      });
    } else if (elapsedS <= activeTrip.returnSourceS) {
      // Return flight empty: section -> cargo/station in the opposite lateral corridor.
      const span = Math.max(
        0.05,
        activeTrip.returnSourceS - activeTrip.finishWeldS,
      );
      const u = clamp01((elapsedS - activeTrip.finishWeldS) / span);
      const arch = Math.sin(u * Math.PI);
      const lane = (slotLaneM - 0.42) * arch;
      const arcZ = arch * (slotArcBias + 0.25);
      flights.push({
        slot,
        phase: "return",
        position: [
          lerp(slotTarget[0], slotOrigin[0], u) + perpX * lane,
          lerp(slotTarget[1], slotOrigin[1], u) + perpY * lane,
          lerp(slotTarget[2], slotOrigin[2], u) + arcZ,
        ],
        workMs: 0,
        carryingPiece: false,
        quality: spec.quality,
      });
    } else if (
      activeTrip.chargeAfterS > 0 &&
      elapsedS <= activeTrip.returnSourceS + activeTrip.chargeAfterS
    ) {
      flights.push({
        slot,
        phase: "charging",
        position: [slotOrigin[0], slotOrigin[1], slotOrigin[2] - 0.15],
        workMs: 0,
        carryingPiece: false,
        quality: spec.quality,
      });
    } else {
      flights.push({
        slot,
        phase: "docked",
        position: slotOrigin,
        workMs: 0,
        carryingPiece: false,
        quality: spec.quality,
      });
    }
  }

  return {
    flights,
    stage: {
      target,
      origin,
      size,
      progress,
      stage: stageNum,
      kind,
      paused: false,
      ...(commands?.length ? { commands } : {}),
    },
  };
}

/** Backwards-compatible wrapper returning active drone flights for a build queue. */
export function buildDroneFlights(
  queue: {
    readonly droneCount: number;
    readonly droneTier?: string;
    readonly droneLevel?: number;
    readonly status: string;
    readonly currentTarget: readonly [number, number, number] | undefined;
    readonly supplyOrigin?: readonly [number, number, number];
    readonly stepUnits?: number;
    readonly stepStartedMicros?: bigint;
    readonly stepFinishesMicros?: bigint;
    readonly workSecondsUsed?: number;
  },
  nowMs: number,
  nowMicros?: bigint,
): BuildDroneFlight[] {
  return buildDroneSceneState(queue, nowMs, nowMicros).flights;
}
