import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import type { Bill } from "@sidereal/content/manufacturing";
import { voxelToMetresCenter } from "./ship-voxel-damage";
import { reserveMaterials } from "./manufacturing";
import type { Structure } from "./structure-strike";

type Point = [number, number, number];
/** Item definition ID consumed by repair drones and hand hull repairs. */
export const REPAIR_PATCH_KIT_ITEM_ID = "patch-kit";
/** Patch kits required to mend one damaged voxel cell (integrity delta in `(0, 1]`). */
export const REPAIR_PATCH_KITS_PER_CELL = 1;

/**
 * Patch kits spent to restore `repairedIntegrity` (in `(0, 1]`) of a damaged hull voxel.
 * Shared by repair drones and manual `repairShipVoxel` so both spend the same amount.
 */
export function repairPatchKitsForIntegrity(repairedIntegrity: number): number {
  if (!Number.isFinite(repairedIntegrity) || repairedIntegrity <= 0) return 0;
  return Math.max(1, Math.ceil(repairedIntegrity * REPAIR_PATCH_KITS_PER_CELL));
}
export interface RepairDrone {
  slot: number;
  position: Point;
  phase: "docked" | "launch" | "outbound" | "welding" | "return";
  target?: string;
  targetRevision?: number;
  workMs: number;
  carryingPatch: boolean;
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
export function loadDrone(bay: RepairBay, stock: Bill) {
  if (bay.drones.length >= bay.slots) throw Error("No free drone cradle");
  reserveMaterials(stock, { "repair-drone": 1 });
  bay.drones.push({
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
      const candidate = Object.entries(ship.damage)
        .filter(
          ([id, f]) =>
            !assigned.has(id) &&
            distance(bay.origin, voxelToMetresCenter(f.cell)) <= bay.rangeM,
        )
        .sort((a, b) => a[1].hp - b[1].hp || a[1].revision - b[1].revision)[0];
      if (!candidate) continue;
      const [id, f] = candidate;
      const kits = repairPatchKitsForIntegrity(Math.max(0.01, 1 - f.hp));
      if (!((stock[REPAIR_PATCH_KIT_ITEM_ID] ?? 0) >= kits)) continue;
      reserveMaterials(stock, { [REPAIR_PATCH_KIT_ITEM_ID]: kits });
      assigned.add(id);
      d.phase = "launch";
      d.target = id;
      d.targetRevision = f.revision;
      d.carryingPatch = true;
    }
    active = true;
    const flaw = d.target ? ship.damage[d.target] : undefined;
    if (!enabled || !flaw || flaw.revision !== d.targetRevision) recall(d);
    if (d.phase === "return") {
      if (fly(d, bay.origin, ms / 1000)) {
        if (d.carryingPatch)
          stock[REPAIR_PATCH_KIT_ITEM_ID] =
            (stock[REPAIR_PATCH_KIT_ITEM_ID] ?? 0) + REPAIR_PATCH_KITS_PER_CELL;
        d.carryingPatch = false;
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
        recall(d);
      }
    }
  }
  return active ? bay.activeKw * ms : 0;
}
