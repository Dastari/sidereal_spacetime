import { REPAIR_DEFAULTS } from "@sidereal/content/industry-core";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import type { Bill } from "@sidereal/content/manufacturing";
import { addBill } from "@sidereal/content/ship-materials";
import { voxelToMetresCenter } from "./ship-voxel-damage";
import { reserveMaterials, type Workcell } from "./manufacturing";
import type { Structure } from "./structure-strike";

type Point = [number, number, number];
/** Item definition ID consumed by repair drones and hand hull repairs. */
export const REPAIR_PATCH_KIT_ITEM_ID = "patch-kit";
/** Patch kits required to mend one damaged voxel cell (integrity delta in `(0, 1]`). */
export const REPAIR_PATCH_KITS_PER_CELL = REPAIR_DEFAULTS.cell;
/** Patch kits required to splice one severed under-floor service conduit (#422). */
export const SERVICE_ROUTE_REPAIR_PATCH_KITS = REPAIR_DEFAULTS.splice;
/** Missing component HP covered by one patch kit during repair-drone mount repair (#422). */
export const COMPONENT_REPAIR_HP_PER_KIT = REPAIR_DEFAULTS.component;

/**
 * Patch kits spent to restore `repairedIntegrity` (in `(0, 1]`) of a damaged hull voxel.
 * Shared by repair drones and manual `repairShipVoxel` so both spend the same amount.
 */
export function repairPatchKitsForIntegrity(
  repairedIntegrity: number,
  perCell = REPAIR_DEFAULTS.cell,
): number {
  if (!Number.isFinite(repairedIntegrity) || repairedIntegrity <= 0) return 0;
  return Math.max(1, Math.ceil(repairedIntegrity * perCell));
}

/**
 * Patch kits spent by a repair drone to restore a damaged ship mount component
 * (1 kit per started 120 HP missing, matching machine repair scaling).
 */
export function repairPatchKitsForComponent(
  hp: number,
  maxHp: number,
  perKit = REPAIR_DEFAULTS.component,
): number {
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp) || maxHp <= 0) return 0;
  const missing = Math.max(0, maxHp - Math.max(0, hp));
  if (missing <= 0) return 0;
  return Math.max(1, Math.ceil(missing / perKit));
}

export interface RepairDrone {
  /** Factory drones default to common, level one. Purchased drones keep their roll. */
  quality?: string;
  itemLevel?: number;
  slot: number;
  position: Point;
  phase: "docked" | "launch" | "outbound" | "welding" | "return";
  target?: string;
  targetRevision?: number;
  workMs: number;
  carryingPatch: boolean;
  /** Exact patch kits currently carried by this drone (defaults to 1 when `carryingPatch` is true). */
  carriedKits?: number;
}

/** Exact patch kits held by a drone (backwards-compatible with older persisted bay snapshots). */
export function droneCarriedKits(
  drone: Pick<RepairDrone, "carryingPatch" | "carriedKits">,
): number {
  if (
    typeof drone.carriedKits === "number" &&
    Number.isSafeInteger(drone.carriedKits) &&
    drone.carriedKits > 0
  )
    return drone.carriedKits;
  return drone.carryingPatch ? REPAIR_PATCH_KITS_PER_CELL : 0;
}
export interface RepairBay {
  origin: Point;
  rangeM: number;
  slots: number;
  activeKw: number;
  drones: RepairDrone[];
}
export function installRepairBay(
  definition: ShipComponentDefinition,
  origin: Point,
): RepairBay {
  const tool = definition.tool;
  if (tool?.kind !== "drone-bay" || !origin.every(Number.isFinite))
    throw Error("Invalid bay");
  return {
    origin: [...origin],
    rangeM: tool.rangeM,
    slots: tool.drones,
    activeKw: definition.power.activeKw,
    drones: [],
  };
}
/** All goods in a bay, for when it goes: its stock, the batch on the bench, the kits its drones carry,
 * and each drone as the parts it was made of, including drones fitted from a pack. */
export function goodsInBay({
  stock,
  bench,
  bay,
}: {
  stock: Readonly<Bill>;
  bench: Pick<Workcell, "job">;
  bay?: Pick<RepairBay, "drones">;
}): Bill {
  const { "repair-drone": loose = 0, ...goods } = stock,
    drones = bay?.drones ?? [],
    all: Bill = {};
  addBill(all, goods);
  addBill(all, bench.job?.escrow ?? {});
  const recipe = REPAIR_RECIPES["repair-drone"];
  for (const [id, units] of Object.entries(recipe.inputs)) {
    const count = Math.floor((units * (loose + drones.length)) / recipe.output);
    if (count) addBill(all, { [id]: count });
  }
  addBill(all, {
    [REPAIR_PATCH_KIT_ITEM_ID]: drones.reduce(
      (n, drone) => n + droneCarriedKits(drone),
      0,
    ),
  });
  return all;
}
export function loadDrone(
  bay: RepairBay,
  stock: Bill,
  roll?: { quality: string; itemLevel: number },
) {
  if (bay.drones.length >= bay.slots) throw Error("No free drone cradle");
  reserveMaterials(stock, { "repair-drone": 1 });
  bay.drones.push({
    ...(roll && { quality: roll.quality, itemLevel: roll.itemLevel }),
    slot: bay.drones.length,
    phase: "docked",
    position: [...bay.origin],
    workMs: 0,
    carryingPatch: false,
  });
}
const distance = (a: Point, b: Point) =>
  Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
function fly(drone: RepairDrone, to: Point, seconds: number) {
  const d = distance(drone.position, to);
  if (d <= seconds * 6) {
    drone.position = [...to];
    return true;
  }
  for (let i = 0; i < 3; i++)
    drone.position[i] += ((to[i] - drone.position[i]) * seconds * 6) / d;
  return false;
}
function recall(d: RepairDrone) {
  d.phase = "return";
  delete d.target;
  delete d.targetRevision;
  d.workMs = 0;
}
export function stepRepairBay(
  bay: RepairBay,
  ship: Structure,
  stock: Bill,
  ms: number,
  powerKw: number,
  enabled: boolean,
  assigned = new Set<string>(),
  dispatch = true,
  /** What goes before the rest, the lowest first. */
  rank: (
    id: string,
    cell: Structure["damage"][string]["cell"],
  ) => number = () => 0,
  perCell = REPAIR_DEFAULTS.cell,
) {
  if (
    !Number.isSafeInteger(ms) ||
    ms < 1 ||
    ms > 1000 ||
    !Number.isFinite(powerKw)
  )
    throw Error("Invalid bay step");
  if (powerKw < bay.activeKw) return 0;
  for (const d of bay.drones) if (d.target) assigned.add(d.target);
  let active = false;
  for (const d of bay.drones) {
    if (d.phase === "docked") {
      if (
        !dispatch ||
        !enabled ||
        !((stock[REPAIR_PATCH_KIT_ITEM_ID] ?? 0) >= REPAIR_PATCH_KITS_PER_CELL)
      )
        continue;
      const available = stock[REPAIR_PATCH_KIT_ITEM_ID] ?? 0;
      const kitsFor = (f: Structure["damage"][string]) =>
        typeof f.kits === "number" && Number.isSafeInteger(f.kits) && f.kits > 0
          ? f.kits
          : repairPatchKitsForIntegrity(Math.max(0.01, 1 - f.hp), perCell);
      const candidate = Object.entries(ship.damage)
        .filter(
          ([id, f]) =>
            !assigned.has(id) &&
            available >= kitsFor(f) &&
            distance(bay.origin, voxelToMetresCenter(f.cell)) <= bay.rangeM,
        )
        .sort(
          (a, b) =>
            rank(a[0], a[1].cell) - rank(b[0], b[1].cell) ||
            a[1].hp - b[1].hp ||
            a[1].revision - b[1].revision,
        )[0];
      if (!candidate) continue;
      const [id, f] = candidate;
      const kits = kitsFor(f);
      if (!((stock[REPAIR_PATCH_KIT_ITEM_ID] ?? 0) >= kits)) continue;
      reserveMaterials(stock, { [REPAIR_PATCH_KIT_ITEM_ID]: kits });
      assigned.add(id);
      d.phase = "launch";
      d.target = id;
      d.targetRevision = f.revision;
      d.carryingPatch = true;
      d.carriedKits = kits;
    }
    active = true;
    const flaw = d.target ? ship.damage[d.target] : undefined;
    if (!enabled || !flaw || flaw.revision !== d.targetRevision) recall(d);
    if (d.phase === "return") {
      if (fly(d, bay.origin, ms / 1000)) {
        const refund = droneCarriedKits(d);
        if (refund > 0)
          stock[REPAIR_PATCH_KIT_ITEM_ID] =
            (stock[REPAIR_PATCH_KIT_ITEM_ID] ?? 0) + refund;
        d.carryingPatch = false;
        delete d.carriedKits;
        d.phase = "docked";
      }
      continue;
    }
    if (d.phase === "launch") {
      const [x, y, z] = bay.origin;
      if (fly(d, [x, y, z + 1.5], ms / 1000)) d.phase = "outbound";
    } else if (d.phase === "outbound") {
      const [x, y, z] = voxelToMetresCenter(flaw!.cell);
      if (fly(d, [x, y, z + 0.65], ms / 1000)) d.phase = "welding";
    } else if (d.phase === "welding") {
      d.workMs += ms;
      if (d.workMs >= (flaw!.hp === 0 ? 6000 : 3000)) {
        delete ship.damage[d.target!];
        d.carryingPatch = false;
        delete d.carriedKits;
        recall(d);
      }
    }
  }
  return active ? bay.activeKw * ms : 0;
}
