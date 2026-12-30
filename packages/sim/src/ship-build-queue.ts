import { OWN_STATION } from "@sidereal/content/own-station";
import { REPAIR_DEFAULTS } from "@sidereal/content/industry-core";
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
  RAW_PART_BUNDLE_KG,
  STATION_LENDER_DRONES,
  droneSpecFor,
  type DroneQuality,
  type DroneSpec,
} from "@sidereal/content/drone-rules";
import type { Bill } from "@sidereal/content/industry-core";
import {
  addBill,
  partMaterials,
  repairPartMaterials,
  STRUCTURE_MATERIALS,
} from "@sidereal/content/ship-materials";
import {
  isLargePart,
  shipPart,
  shipPartItemId,
} from "@sidereal/content/ship-part-items";
import { shipRoomStamp } from "@sidereal/content/ship-room-stamps";
import { technologyOf } from "@sidereal/content/technology";
import {
  fixtureDesignTexels,
  placeMount,
  prefabBounds,
  prefabOrigin,
  volumeGeometry,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  repairPatchKitsForComponent,
  repairPatchKitsForIntegrity,
} from "./repair-drones";
import { voxelToMetresCenter } from "./ship-voxel-damage";
import {
  droneSpecFromTier,
  planDroneTrips,
  stepHaulItems,
  uniformDroneFleet,
} from "./drone-rules";
import { fighterModuleWords } from "./fighter-modules";
import { lookLabel } from "./ship-look";
import { shipOrder, type ShipOrder } from "./ship-order";
import {
  editVessel,
  PLAYER_PROFILE,
  vesselPieces,
  type VesselCommand,
  type VesselProfile,
} from "./vessel-edit";
import { UNDER_FLOOR } from "./vessel-lines";
import { wallWords } from "./vessel-walls";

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

export type RepairStepTarget =
  | {
      readonly kind: "surface";
      readonly damageId: string;
      readonly broken: boolean;
    }
  | {
      readonly kind: "hull";
      readonly deckIndex: number;
      readonly cell: readonly [number, number];
      readonly voxelIds: readonly string[];
      readonly kits: number;
    }
  | {
      readonly kind: "component";
      readonly replacement?: boolean;
      readonly damageId: string;
      readonly objectId: string;
      readonly mountId: string;
      readonly componentId: string;
      readonly kits: number;
    };

export type RepairVisualTarget =
  | { readonly kind: "hull"; readonly cell: readonly [number, number] }
  | { readonly kind: "component"; readonly mountId: string };

export interface BuildQueueStep {
  readonly kind:
    | "remove"
    | "move"
    | "install"
    | "replace"
    | "repair-hull"
    | "repair-component";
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
  /** What comes out here and goes in again in a later step: the drones keep it until then. */
  readonly keepBill?: Readonly<Bill>;
  /** Midpoint [x, y] of the target piece in ship plan space, for active drone visuals. */
  readonly targetPlanAt?: readonly [number, number];
  /** True when the target piece sits on the roof/hull exterior rather than the cabin floor. */
  readonly targetExterior?: boolean;
  /** Ship-local [x, y, z] metres for rendering active build drones (set when queued on server). */
  readonly targetLocal?: readonly [number, number, number];
  /** Repair target when this step restores a damaged/destroyed hull section or component. */
  readonly repair?: RepairStepTarget;
}

const MICROS_PER_SECOND = 1_000_000n;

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
  const drone = buildDroneSpecFor(queue.droneTier);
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
    if (what.startsWith("cargo.")) return {};
    const [w, d, h] = fixtureDesignTexels(what as PrefabFixtureDesign);
    return { ...STRUCTURE_MATERIALS.furniture((w * d * h) / 16 ** 3, what) };
  }
  // Drones put a better technology in. They do not make it: that takes a plan and a machine.
  if (technologyOf(what) > 1) return { [shipPartItemId(what)]: 1 };
  const massKg = catalog.get(what)?.massKg ?? 0;
  return { ...partMaterials(what, massKg) };
}

/** Away from a station nothing can hold a large part, so what comes off the ship is its material. */
export function breakUpLargeParts(back: Bill) {
  for (const [id, n] of Object.entries(back)) {
    const part = isLargePart(id) && shipPart(id);
    if (!part) continue;
    delete back[id];
    addBill(back, partMaterials(part.id, part.massKg), n);
  }
  return back;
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

/** What one step uses and frees, before it is known where that comes from and goes to. */
interface StepOrder {
  readonly order: ShipOrder;
  readonly next: ShipPrefabDocumentV1;
}
/**
 * Who pays for each step. The player pays the difference between the two ships (`paid`). A machine
 * or a wall that comes out and stands somewhere else later is in neither: the drones keep it for
 * that step. What is needed before it comes out is lent, and taken off what comes back later.
 */
function stepAccounts(
  steps: readonly StepOrder[],
  paid: Readonly<Bill>,
  catalog: PrefabComponentCatalog,
): { material: Bill; keep: Bill; back: Bill }[] {
  const machines = steps.map(({ order }) =>
      order.goesIn.filter((p) => p.kind !== "furniture"),
    ),
    made = new Map<string, number>(),
    needs: Bill[] = [];
  // How many of each machine are made of material: those the ship has not had, without a finished one.
  for (const [i, { order }] of steps.entries()) {
    for (const { what } of machines[i]!)
      made.set(what, (made.get(what) ?? 0) + 1);
    for (const p of order.comesOut)
      if (p.kind !== "furniture" && shipPart(shipPartItemId(p.what)))
        made.set(p.what, (made.get(p.what) ?? 0) - 1);
  }
  // The last ones are the new ones, so that the drones never wait for a machine that stands aboard.
  for (let i = steps.length - 1; i >= 0; i--) {
    const need: Bill = { ...steps[i]!.order.needs };
    for (const { what } of [...machines[i]!].reverse()) {
      const id = shipPartItemId(what),
        left = made.get(what) ?? 0;
      if (shipPart(id) && left <= (paid[id] ?? 0)) addBill(need, { [id]: 1 });
      else addBill(need, pieceMaterialBill("part", what, catalog));
      made.set(what, left - 1);
    }
    needs[i] = need;
  }
  const later: Bill = {},
    pool: Bill = { ...paid },
    lent: Bill = {};
  for (const need of needs) addBill(later, need);
  return steps.map(({ order }, i) => {
    const material: Bill = {},
      keep: Bill = {},
      back: Bill = {},
      freed: Bill = { ...order.left };
    for (const [id, n] of Object.entries(needs[i]!)) {
      const took = Math.min(n, pool[id] ?? 0);
      later[id] = (later[id] ?? 0) - n;
      if (took > 0) {
        material[id] = took;
        pool[id] = (pool[id] ?? 0) - took;
      }
      if (took < n) lent[id] = (lent[id] ?? 0) + n - took;
    }
    for (const p of order.comesOut) {
      if (p.kind === "furniture") continue;
      const id = shipPartItemId(p.what);
      addBill(
        freed,
        shipPart(id) ? { [id]: 1 } : pieceMaterialBill("part", p.what, catalog),
      );
    }
    for (const [id, n] of Object.entries(freed)) {
      const repaid = Math.min(n, lent[id] ?? 0),
        kept = Math.min(
          n - repaid,
          Math.max(0, (later[id] ?? 0) - (pool[id] ?? 0)),
        );
      if (repaid > 0) lent[id] = lent[id]! - repaid;
      if (kept > 0) {
        keep[id] = kept;
        pool[id] = (pool[id] ?? 0) + kept;
      }
      if (n > repaid + kept) back[id] = n - repaid - kept;
    }
    return { material, keep, back };
  });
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
    /** Another one than for a ship that exists. */
    readonly profile?: VesselProfile;
    /** The drones have worked so long already. */
    readonly workSecondsUsed?: number;
  },
): BuildQueueStep[] {
  const profile = options?.profile ?? PLAYER_PROFILE;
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
      profile,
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
      profile,
    });
    if (!finalCheck.ok) {
      // Fallback to single combined step matching the already-validated whole order.
      atomicGroups.length = 0;
      atomicGroups.push([...commands]);
    } else {
      atomicGroups.push(pending);
    }
  }

  const stepOrders: StepOrder[] = [];
  for (const stepCommands of atomicGroups) {
    const now = stepOrders.at(-1)?.next ?? before,
      edit = editVessel(now, stepCommands, {
        catalog,
        profile,
      }),
      next = edit.ok ? edit.document : after;
    stepOrders.push({ next, order: shipOrder(now, next, catalog) });
  }
  const accounts = stepAccounts(stepOrders, reservedBill, catalog);
  let workUsed = options?.workSecondsUsed ?? 0;
  let currentDoc = before;
  const steps: BuildQueueStep[] = [];

  for (let idx = 0; idx < atomicGroups.length; idx++) {
    const stepCommands = atomicGroups[idx]!;
    const { next: nextDoc, order: stepOrd } = stepOrders[idx]!;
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
          : first.do === "replace" || first.do === "module"
            ? "replace"
            : "install";
    const label = (() => {
      if (first.do === "look") return lookLabel(stepOrd.look ?? []);
      if (first.do === "module") return fighterModuleWords(first);
      if (first.do === "under-floor") return UNDER_FLOOR;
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
      if (first.do === "wall" || first.do === "room-part")
        return wallWords(first);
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

    const {
      material: materialBill,
      keep: keepBill,
      back: backBill,
    } = accounts[idx]!;
    const freed: Bill = { ...backBill };
    addBill(freed, keepBill);

    // Physical haul loads carried by drones for this step (plates/frames 1-for-1, parts by load).
    const units = stepHaulItems(materialBill, stepOrd, freed, catalog);

    const hullTarget: readonly [number, number] | undefined = (() => {
      if (first.do === "look") {
        // They paint around the whole ship.
        const [x0, y0, x1, y1] = prefabBounds(
          nextDoc.volumes.map(volumeGeometry),
        );
        return [(x0 + x1) / 2, (y0 + y1) / 2];
      }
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
      if (first.do === "under-floor") {
        const [x0, y0, x1, y1] = prefabBounds(
          nextDoc.volumes.map(volumeGeometry),
        );
        return [(x0 + x1) / 2, (y0 + y1) / 2];
      }
      if (first.do === "wall" || first.do === "room-part")
        return [(first.a[0] + first.b[0]) / 2, (first.a[1] + first.b[1]) / 2];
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
    // Keep drone trips and charge cycles intact. Only the station clock scales.
    const wallMicros = before.station
      ? BigInt(Math.round(Number(durationMicros) * OWN_STATION.buildTime))
      : durationMicros;
    workUsed += workSeconds;
    steps.push({
      kind,
      label,
      commands: stepCommands,
      units,
      trips,
      distanceM,
      workSeconds,
      durationMicros: wallMicros.toString(),
      materialBill,
      backBill,
      ...(Object.keys(keepBill).length ? { keepBill } : {}),
      ...(targetPlanAt ? { targetPlanAt, targetExterior } : {}),
    });
    currentDoc = nextDoc;
  }

  return steps;
}

export interface DamagedVoxelInput {
  readonly id: string;
  readonly deckIndex: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly integrity: number;
}

export interface DamagedComponentInput {
  readonly id: string;
  readonly objectId: string;
  readonly componentId: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: string;
}

/**
 * Builds unified drone queue steps for repairing damaged/destroyed hull sections and machines
 * on a ship, using the exact same material bills, drone carry/trip timing, and piece-by-piece
 * queue structure as ship building (#986).
 */
export function repairQueueSteps(
  doc: ShipPrefabDocumentV1,
  damage: {
    readonly voxels: readonly DamagedVoxelInput[];
    readonly components: readonly DamagedComponentInput[];
  },
  catalog: PrefabComponentCatalog,
  drone: BuildDroneSpec,
  droneCount: number,
  options?: {
    readonly fleet?: readonly DroneSpec[];
    readonly distanceM?: number;
    readonly availableOf?: (definitionId: string) => number;
  },
  repairs = REPAIR_DEFAULTS,
): { readonly steps: BuildQueueStep[]; readonly required: Bill } {
  const [ox, oy] = prefabOrigin(doc);
  const geoms = doc.volumes.map(volumeGeometry);
  const distanceM = options?.distanceM ?? DEFAULT_BUILD_HAUL_DISTANCE_M;
  const required: Bill = {};
  const steps: BuildQueueStep[] = [];

  // 1. Group damaged/destroyed hull voxels by 1 m hull plan cell (deckIndex, x, y).
  const hullGroups = new Map<
    string,
    {
      deckIndex: number;
      cell: [number, number];
      voxelIds: string[];
      maxLoss: number;
    }
  >();
  for (const v of damage.voxels) {
    const [sx, sy] = voxelToMetresCenter(v);
    const planX = Math.floor(ox + sy);
    const planY = Math.floor(oy - sx);
    const key = `${v.deckIndex}:${planX},${planY}`;
    const loss = Math.max(0.05, Math.min(1, 1 - v.integrity));
    let grp = hullGroups.get(key);
    if (!grp) {
      grp = {
        deckIndex: v.deckIndex,
        cell: [planX, planY],
        voxelIds: [],
        maxLoss: loss,
      };
      hullGroups.set(key, grp);
    }
    grp.voxelIds.push(v.id);
    if (loss > grp.maxLoss) grp.maxLoss = loss;
  }
  const sortedHull = [...hullGroups.values()].sort(
    (a, b) =>
      a.deckIndex - b.deckIndex ||
      a.cell[0] - b.cell[0] ||
      a.cell[1] - b.cell[1],
  );
  const fullTileBill: Bill = {};
  addBill(fullTileBill, STRUCTURE_MATERIALS.roof(1));
  addBill(fullTileBill, STRUCTURE_MATERIALS.floor(1));
  if (!fullTileBill["alloy-sheet"]) fullTileBill["alloy-sheet"] = 4;
  for (const grp of sortedHull) {
    const materialBill: Bill = {};
    for (const [matId, fullQty] of Object.entries(fullTileBill)) {
      const need = Math.max(1, Math.ceil(fullQty * grp.maxLoss));
      if (need > 0) materialBill[matId] = need;
    }
    addBill(required, materialBill);
    steps.push({
      kind: "repair-hull",
      label: `Repair hull [${grp.cell[0]}, ${grp.cell[1]}]`,
      commands: [],
      ...UNTIMED,
      distanceM,
      materialBill,
      backBill: {},
      targetPlanAt: [grp.cell[0] + 0.5, grp.cell[1] + 0.5],
      targetExterior: true,
      repair: {
        kind: "hull",
        deckIndex: grp.deckIndex,
        cell: grp.cell,
        voxelIds: grp.voxelIds.sort(),
        kits: repairPatchKitsForIntegrity(grp.maxLoss, repairs.cell),
      },
    });
  }

  // 2. Damaged/destroyed components (machines, weapons, thrusters, utilities).
  const usedParts: Record<string, number> = {};
  const sortedComponents = [...damage.components].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const dmg of sortedComponents) {
    if (!dmg.objectId.startsWith("mount:")) continue;
    const mountId = dmg.objectId.slice("mount:".length);
    const mount = doc.mounts.find((m) => m.id === mountId);
    if (!mount) continue;
    const spec = catalog.get(mount.component);
    const label = spec?.label ?? mount.component;
    const destroyed = dmg.state === "destroyed" || dmg.hp <= 0;
    const missingRatio =
      dmg.maxHp > 0
        ? Math.max(0.1, Math.min(1, 1 - Math.max(0, dmg.hp) / dmg.maxHp))
        : 1;
    const materialBill: Bill = {};
    const partItemId = shipPartItemId(mount.component);
    const havePart =
      destroyed &&
      options?.availableOf &&
      shipPart(partItemId) &&
      Math.max(
        0,
        options.availableOf(partItemId) - (usedParts[partItemId] ?? 0),
      ) >= 1;
    // A wrecked advanced module must be replaced. Raw stock cannot bypass its plan and tooling.
    if (
      havePart ||
      (dmg.state === "detached" && shipPart(partItemId)) ||
      (destroyed && technologyOf(mount.component) > 1)
    ) {
      usedParts[partItemId] = (usedParts[partItemId] ?? 0) + 1;
      materialBill[partItemId] = 1;
    } else {
      const fullMat = (destroyed ? partMaterials : repairPartMaterials)(
        mount.component,
        spec?.massKg ?? 0,
      );
      for (const [matId, fullQty] of Object.entries(fullMat)) {
        const need = Math.max(
          destroyed ? 1 : 0,
          Math.ceil(fullQty * missingRatio),
        );
        if (need > 0) materialBill[matId] = need;
      }
      if (!Object.keys(materialBill).length) {
        materialBill["alloy-sheet"] = 1;
      }
    }
    addBill(required, materialBill);
    const placed = placeMount(mount, spec, geoms, doc);
    steps.push({
      kind: "repair-component",
      label: `${dmg.state === "detached" ? "Replace" : "Repair"} ${label}`,
      commands: [],
      ...UNTIMED,
      distanceM,
      materialBill,
      backBill: {},
      targetPlanAt: [
        (placed.rect[0] + placed.rect[2]) * 0.5,
        (placed.rect[1] + placed.rect[3]) * 0.5,
      ],
      targetExterior: mount.attach !== "interior",
      repair: {
        kind: "component",
        replacement: dmg.state === "detached",
        damageId: dmg.id,
        objectId: dmg.objectId,
        mountId,
        componentId: mount.component,
        kits: repairPatchKitsForComponent(dmg.hp, dmg.maxHp, repairs.component),
      },
    });
  }

  return {
    steps: timeRepairSteps(steps, catalog, drone, droneCount, options?.fleet),
    required,
  };
}

const UNTIMED = { units: 0, trips: 0, workSeconds: 0, durationMicros: "0" };
/** How long a step takes with the material it has now. Drones carry the material of a repair in the same
 * loads as for building (#1469): plates one by one, a finished part in a few loads, and whatever goes
 * into a machine by the 10 kg. To be done again when the bill of a step changes. */
export function timeStep(
  step: BuildQueueStep,
  catalog: PrefabComponentCatalog,
  drone: BuildDroneSpec,
  droneCount: number,
  /** The drones have worked so long already. */
  workUsed: number,
  fleet?: readonly DroneSpec[],
): BuildQueueStep {
  const { materialBill: bill, repair } = step;
  const units =
    repair?.kind === "component" && !Object.keys(bill).some(shipPart)
      ? Object.values(bill).reduce(
          (sum, n) => sum + Math.ceil(n / RAW_PART_BUNDLE_KG),
          0,
        )
      : stepHaulItems(
          bill,
          { goesIn: [], comesOut: [], moves: [] },
          {},
          catalog,
        );
  const { durationMicros, ...work } = stepDurationMicros(
    units,
    drone,
    droneCount,
    workUsed,
    step.distanceM,
    fleet,
  );
  return { ...step, units, ...work, durationMicros: durationMicros.toString() };
}

export function timeRepairSteps(
  steps: readonly BuildQueueStep[],
  catalog: PrefabComponentCatalog,
  drone: BuildDroneSpec,
  droneCount: number,
  fleet?: readonly DroneSpec[],
): BuildQueueStep[] {
  let workUsed = 0;
  return steps.map((step) => {
    const timed = timeStep(step, catalog, drone, droneCount, workUsed, fleet);
    workUsed += timed.workSeconds;
    return timed;
  });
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
  readonly level?: number;
  /** What hangs in the claws: that many sheets, or one crate with a machine or its parts in it. */
  readonly load?: number | "crate";
  /** Point on the edge of the section that is welded now. */
  readonly seam?: [number, number, number];
}

/** Space one drone needs beside the next, metres: the lift rings of the widest one are 1.15 m apart. */
const DRONE_ROOM_M = 1.15;
/** Radius of the ring on which so many drones have that room. */
const droneRing = (count: number) =>
  count > 1 ? DRONE_ROOM_M / (2 * Math.sin(Math.PI / count)) : 0;
/** How fast they go around the section, radians per second. All at one pace, so none catches the next. */
const WELD_PACE = 0.7;
/** From the middle of a drone to the seam its arm reaches. */
const WELD_REACH_M = 0.55;

/** Where a drone stands and what it welds, going once around a section of this size. A lone one works
 * from above the open section; more stand around it, each with room for its lift rings. */
export function weldPost(
  target: readonly [number, number, number],
  size: readonly [number, number, number],
  cutZ: number,
  sweep: number,
  count: number,
): { position: [number, number, number]; seam: [number, number, number] } {
  const cos = Math.cos(sweep),
    sin = Math.sin(sweep),
    // Out to the edge of the rectangle in this direction.
    edge = Math.min(
      size[0] / 2 / Math.max(1e-6, Math.abs(cos)),
      size[1] / 2 / Math.max(1e-6, Math.abs(sin)),
    ),
    ring = Math.max(edge + WELD_REACH_M, droneRing(count)),
    r = count === 1 ? edge - WELD_REACH_M : ring,
    at = count === 1 ? edge : ring - WELD_REACH_M;
  return {
    position: [target[0] + cos * r, target[1] + sin * r, cutZ + 0.24],
    seam: [target[0] + cos * at, target[1] + sin * at, cutZ],
  };
}

/** A machine travels in a crate; walls, floors and hull go as sheets. */
const carriesCrate = (
  kind: BuildQueueStep["kind"],
  commands?: readonly VesselCommand[],
) =>
  kind === "repair-component" ||
  !!commands?.some((c) =>
    ["place", "replace", "restore", "move", "turn"].includes(c.do),
  );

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
  /** Paused because of a fight, not for material. */
  readonly underFire?: boolean;
  /** Commands for the current step so the renderer can reveal the real piece model bottom-up. */
  readonly commands?: readonly VesselCommand[];
  /** Repair target when restoring a damaged/destroyed hull section or machine. */
  readonly repair?: RepairVisualTarget;
}

export interface ParsedBuildTarget {
  readonly target: readonly [number, number, number];
  readonly origin: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly units: number;
  readonly kind: BuildQueueStep["kind"];
  readonly droneLevel: number;
  /** Whole time of this piece. What a queue has left can be less: a pause keeps what is done. */
  readonly durationMicros?: bigint;
  readonly commands?: readonly VesselCommand[];
  readonly repair?: RepairVisualTarget;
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
        obj.kind === "install" ||
        obj.kind === "repair-hull" ||
        obj.kind === "repair-component"
          ? obj.kind
          : "install";
      const droneLevel =
        typeof obj.droneLevel === "number" && obj.droneLevel >= 1
          ? Math.floor(obj.droneLevel)
          : 1;
      const commands = Array.isArray(obj.commands)
        ? (obj.commands as VesselCommand[])
        : undefined;
      const rawRepair = obj.repair as Record<string, unknown> | undefined;
      const repair: RepairVisualTarget | undefined =
        rawRepair && typeof rawRepair === "object"
          ? rawRepair.kind === "hull" &&
            Array.isArray(rawRepair.cell) &&
            rawRepair.cell.length === 2 &&
            typeof rawRepair.cell[0] === "number" &&
            typeof rawRepair.cell[1] === "number"
            ? {
                kind: "hull",
                cell: [rawRepair.cell[0], rawRepair.cell[1]],
              }
            : rawRepair.kind === "component" &&
                typeof rawRepair.mountId === "string" &&
                rawRepair.mountId.length > 0
              ? { kind: "component", mountId: rawRepair.mountId }
              : undefined
          : undefined;
      return {
        target: obj.target,
        origin,
        size,
        units,
        kind,
        droneLevel,
        ...(typeof obj.durationMicros === "string" &&
        /^\d{1,18}$/.test(obj.durationMicros)
          ? { durationMicros: BigInt(obj.durationMicros) }
          : {}),
        ...(commands?.length ? { commands } : {}),
        ...(repair ? { repair } : {}),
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
    readonly stepRepair?: RepairVisualTarget;
    readonly stepStartedMicros?: bigint;
    readonly stepFinishesMicros?: bigint;
    readonly stepDurationMicros?: bigint;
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
  const repair = queue.stepRepair;

  const distM = Math.max(
    2,
    Math.hypot(target[0] - origin[0], target[1] - origin[1]),
  );
  const units = Math.max(1, Math.round(queue.stepUnits ?? 8));
  const fleet = uniformDroneFleet(spec, count);
  const plan = planDroneTrips(units, distM, fleet, queue.workSecondsUsed ?? 0);

  const { stepStartedMicros: from, stepFinishesMicros: until } = queue;
  const spanS =
    from !== undefined && until !== undefined && until > from
      ? Number(until - from) / 1_000_000
      : 0;
  // After a pause the authority counts only what was left.
  const wholeS = Math.max(spanS, Number(queue.stepDurationMicros ?? 0n) / 1e6);
  const doneBefore = spanS > 0 ? 1 - spanS / wholeS : 0;
  /** Items welded across the trips up to a moment, as a fraction of the piece. */
  const progressAt = (elapsed: number) => {
    let welded = 0;
    for (const trip of plan.trips)
      welded +=
        trip.items *
        clamp01(
          (elapsed - trip.arriveTargetS) /
            Math.max(0.01, trip.finishWeldS - trip.arriveTargetS),
        );
    return clamp01(welded / units);
  };

  // Waiting / paused: keep drones parked in a visible hover cluster at the supply point,
  // or recall them safely during combat pause while the piece stays visible as far as it is built.
  if (queue.status !== "active") {
    const showWaiting =
      queue.status === "paused_missing_material" ||
      queue.status === "paused_no_room";
    const t = nowMs / 1000;
    const flights: BuildDroneFlight[] = showWaiting
      ? Array.from({ length: count }, (_, slot) => {
          const angle = (slot / count) * Math.PI * 2 + 0.4;
          const r = Math.max(0.35, droneRing(count));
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
            level: spec.itemLevel,
          };
        })
      : [];
    return {
      flights,
      stage: {
        target,
        origin,
        size,
        progress: progressAt(doneBefore * plan.wallSeconds),
        stage: 0,
        kind,
        paused: true,
        underFire: queue.status === "paused_combat",
        ...(commands?.length ? { commands } : {}),
        ...(repair ? { repair } : {}),
      },
    };
  }

  // Derive step elapsed seconds from authoritative timestamps when provided, else loop smoothly.
  let elapsedS: number;
  if (nowMicros !== undefined && from !== undefined && spanS > 0) {
    const ran = clamp01(Number(nowMicros - from) / 1_000_000 / spanS);
    elapsedS = (doneBefore + (1 - doneBefore) * ran) * plan.wallSeconds;
  } else {
    const cycleS = Math.max(4, plan.wallSeconds);
    elapsedS = (nowMs / 1000) % cycleS;
  }

  const progress = progressAt(elapsedS);
  const stageNum: 1 | 2 | 3 = progress < 0.34 ? 1 : progress < 0.67 ? 2 : 3;

  const flights: BuildDroneFlight[] = [];
  const crate = carriesCrate(kind, commands);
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
    const parkR = Math.max(0.65, droneRing(count));
    const sweepAt = (seconds: number) => angle + seconds * WELD_PACE;
    // Above its post at the section, where it comes in and leaves again.
    const over = (seconds: number): [number, number, number] => {
      const [x, y] = weldPost(
        target,
        size,
        target[2],
        sweepAt(seconds),
        count,
      ).position;
      return [x, y, target[2] + 0.35 + (slot % 2) * 0.14];
    };
    const slotOrigin: [number, number, number] = [
      origin[0] + Math.cos(angle) * parkR,
      origin[1] + Math.sin(angle) * parkR,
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
        level: spec.itemLevel,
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
        level: spec.itemLevel,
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
        load: crate ? "crate" : activeTrip.items,
        quality: spec.quality,
        level: spec.itemLevel,
      });
    } else if (elapsedS < activeTrip.arriveTargetS) {
      // Outbound flight: cargo/station -> section carrying the alloy sheet in its own lane.
      const span = Math.max(
        0.05,
        activeTrip.arriveTargetS - activeTrip.departSourceS,
      );
      const u = clamp01((elapsedS - activeTrip.departSourceS) / span);
      const slotTarget = over(activeTrip.arriveTargetS);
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
        load: crate ? "crate" : activeTrip.items,
        quality: spec.quality,
        level: spec.itemLevel,
      });
    } else if (elapsedS <= activeTrip.finishWeldS) {
      // On-site welding sweep following the rising cutting line up from deck to roof.
      const baseZ = Math.max(0, target[2] - size[2] * 0.85);
      const cutZ = baseZ + progress * size[2];
      const post = weldPost(target, size, cutZ, sweepAt(elapsedS), count);
      post.position[2] += Math.sin(tSec * 3.1 + slot) * 0.03;
      flights.push({
        slot,
        phase: "welding",
        ...post,
        workMs: Math.max(1, Math.floor(nowMs)),
        carryingPiece: false,
        quality: spec.quality,
        level: spec.itemLevel,
      });
    } else if (elapsedS <= activeTrip.returnSourceS) {
      // Return flight empty: section -> cargo/station in the opposite lateral corridor.
      const span = Math.max(
        0.05,
        activeTrip.returnSourceS - activeTrip.finishWeldS,
      );
      const u = clamp01((elapsedS - activeTrip.finishWeldS) / span);
      const slotTarget = over(activeTrip.finishWeldS);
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
        level: spec.itemLevel,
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
        level: spec.itemLevel,
      });
    } else {
      flights.push({
        slot,
        phase: "docked",
        position: slotOrigin,
        workMs: 0,
        carryingPiece: false,
        quality: spec.quality,
        level: spec.itemLevel,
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
      ...(repair ? { repair } : {}),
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
