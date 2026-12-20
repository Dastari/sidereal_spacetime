import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import {
  REPAIR_RECIPES,
  FACILITIES,
  type Bill,
} from "@sidereal/content/industry-core";
import type { ShipSystemsInput } from "@sidereal/sim/ship-systems";
import type { PowerDevice } from "@sidereal/sim/ship-power";
import { emptyStructure } from "@sidereal/sim/structure-strike";
import { metresToVoxel } from "@sidereal/sim/ship-voxel-damage";
import {
  installRepairBay,
  loadDrone,
  stepRepairBay,
  type RepairBay,
} from "@sidereal/sim/repair-drones";
import {
  queueRepairBatch,
  runBatch,
  type Workcell,
} from "@sidereal/sim/manufacturing";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type State = { stock: Bill; bench: Workcell; bay?: RepairBay };
type Row = NonNullable<
  ReturnType<Context["db"]["shipRepairBay"]["deviceId"]["find"]>
>;
const unpack = (row: Row): State => JSON.parse(row.stateJson);

// Only the range operator can supply test parts until the cargo/industry bridge
// exists. No completed drones, immediate repairs, client counts or free refills.
export function supplyRepairBay(
  ctx: Context,
  args: { deviceId: string; operationId: string },
) {
  requireShipOperator(ctx);
  const { deviceId, operationId } = args,
    { db } = ctx;
  const kind = "supply-repair-bay",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, operationId, kind, request)) return;
  const device = db.shipPowerDevice.id.find(deviceId);
  const size = device?.definition.match(/\/drone-bay\.(md|lg)@/)?.[1];
  if (!device || !size) throw new SenderError("Installed repair bay required");
  const { shipId, mountId } = device;
  const old = db.shipRepairBay.deviceId.find(deviceId);
  const state: State = old
    ? unpack(old)
    : { stock: {}, bench: { facility: "fabricator_sm" } };
  const slots = size === "md" ? 2 : 4;
  if (
    state.bench.job ||
    state.bay?.drones.some((d) => d.phase !== "docked") ||
    Object.values(state.stock).some((n) => n > 0)
  )
    throw new SenderError("Use remaining repair supplies first");
  const stock = state.stock;
  for (const [id, recipe] of Object.entries(REPAIR_RECIPES)) {
    const batches =
      id === "repair-drone"
        ? slots - (state.bay?.drones.length ?? 0)
        : slots * 2;
    for (const [part, n] of Object.entries(recipe.inputs))
      stock[part] = (stock[part] ?? 0) + batches * n;
  }
  const row = {
    deviceId,
    shipId,
    mountId,
    enabled: old?.enabled ?? true,
    revision: (old?.revision ?? 0n) + 1n,
    stateJson: JSON.stringify(state),
  };
  if (old) db.shipRepairBay.deviceId.update(row);
  else db.shipRepairBay.insert(row);
  db.shipOperatorOperation.insert({
    operationId,
    kind,
    request,
    principal: ctx.sender,
    summaryJson: archiveJson({ shipId, mountId, stock }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

export function setRepairBay(
  ctx: Context,
  args: { deviceId: string; enabled: boolean; expectedRevision: bigint },
) {
  const { db, sender } = ctx;
  const actor = activeCharacterFor(db, sender);
  const row = db.shipRepairBay.deviceId.find(args.deviceId);
  if (
    !row ||
    !actor?.connected ||
    actor.shipId !== row.shipId ||
    db.evaBody.characterId.find(actor.id) ||
    !db.ship.id.find(row.shipId)?.owner.isEqual(sender) ||
    db.shipPowerDevice.id.find(args.deviceId)?.shipId !== row.shipId
  )
    throw new SenderError("Current ship owner aboard required");
  if (row.revision !== args.expectedRevision)
    throw new SenderError("Repair bay settings changed");
  if (row.enabled !== args.enabled)
    db.shipRepairBay.deviceId.update({
      ...row,
      enabled: args.enabled,
      revision: row.revision + 1n,
    });
}

export const repairBayProjection = t.row("RepairBayStatus", {
  deviceId: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  enabled: t.bool(),
  revision: t.u64(),
  componentId: t.string(),
  manufacturing: t.string(),
  remainingMs: t.u32(),
  patches: t.u32(),
  dronesJson: t.string(),
});
export function ownRepairBays(ctx: Read) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (
    !actor?.connected ||
    !ctx.db.ship.id.find(actor.shipId)?.owner.isEqual(ctx.sender)
  )
    return [];
  return [...ctx.db.shipRepairBay.by_ship.filter(actor.shipId)].map((row) => {
    const { deviceId, shipId, mountId, enabled, revision } = row;
    const { stock, bench, bay } = unpack(row);
    return {
      deviceId,
      shipId,
      mountId,
      enabled,
      revision,
      componentId:
        ctx.db.shipPowerDevice.id
          .find(deviceId)
          ?.definition.split("/")
          .at(-1)
          ?.split("@")[0] ?? "",
      manufacturing: bench.job?.product ?? "",
      remainingMs: bench.job?.remainingMs ?? 0,
      patches: stock["patch-kit"] ?? 0,
      dronesJson: JSON.stringify(
        bay?.drones.map(({ slot, phase, position, workMs, carryingPatch }) => ({
          slot,
          phase,
          position,
          workMs,
          carryingPatch,
        })) ?? [],
      ),
    };
  });
}

function repairMount(
  ctx: Context,
  shipId: string,
  id: string,
  objectId: string,
) {
  const db = ctx.db;
  db.shipComponentDamage.id.delete(id);
  const binding = db.constructionFlightBinding.shipId.find(shipId);
  if (binding) {
    const mount = "mount-" + objectId.slice("mount:".length);
    for (const f of db.constructionFlightFitting.by_ship.filter(shipId)) {
      if (
        !f.installed ||
        f.sourceDeviceId.split("#")[0] !== mount ||
        (f.kind !== "actuator" && f.kind !== "computer")
      )
        continue;
      db.constructionFlightFitting.id.update({
        ...f,
        availability: 1,
        revision: f.revision + 1n,
      });
    }
    db.constructionFlightBinding.shipId.update({
      ...binding,
      revision: binding.revision + 1n,
    });
    markShipFlightDirty(ctx, shipId);
  }
  markShipSystemsDirty(ctx, shipId, "damage");
}

// A row can be removed and created again at revision 1. Include its write
// timestamp to invalidate a welding pass even after manual repair and re-hit.
function targets(
  ctx: Context,
  shipId: string,
  input: ShipSystemsInput,
  claimed: Set<string>,
  scan: boolean,
) {
  // Read only in-flight reservations on normal ticks. A scan shares one
  // candidate list between all bays and never sorts a ship's full damage log.
  const readClaimed = <T>(
    prefix: string,
    find: (id: string) => T | null | undefined,
  ) => {
    const rows: T[] = [];
    for (const key of claimed) {
      if (!key.startsWith(prefix)) continue;
      const row = find(
        key.slice(2, key.lastIndexOf("/", key.lastIndexOf("/") - 1)),
      );
      if (row) rows.push(row);
    }
    return rows;
  };
  const ship = emptyStructure(),
    finish = new Map<string, () => void>();
  const voxels = ctx.db.shipVoxelDamage,
    components = ctx.db.shipComponentDamage;
  const assignedVoxels = readClaimed("v/", (id) => voxels.id.find(id));
  if (scan)
    for (const row of voxels.by_ship.filter(shipId)) {
      assignedVoxels.push(row);
      if (assignedVoxels.length >= 64 + claimed.size) break;
    }
  for (const r of assignedVoxels) {
    const key = "v/" + r.id + "/" + r.updatedMicros + "/" + r.revision;
    ship.damage[key] = {
      cell: { vx: r.vx, vy: r.vy, vz: r.vz, deckIndex: r.deckIndex },
      layer: "hull",
      hp: r.integrity,
      revision: 1,
    };
    finish.set(key, () => ctx.db.shipVoxelDamage.id.delete(r.id));
  }
  for (const r of scan
    ? components.by_ship.filter(shipId)
    : readClaimed("m/", (id) => components.id.find(id))) {
    const mount = input.components.find(
      (p) => p.id === r.objectId && p.componentId === r.componentId,
    );
    if (!mount || !r.objectId.startsWith("mount:")) continue;
    const key = "m/" + r.id + "/" + r.updatedMicros + "/" + r.revision;
    const [vx, vy, vz] = mount.position.map(metresToVoxel);
    ship.damage[key] = {
      cell: { vx, vy, vz, deckIndex: 0 },
      layer: "hull",
      hp: r.hp / r.maxHp,
      revision: 1,
    };
    finish.set(key, () => repairMount(ctx, shipId, r.id, r.objectId));
  }
  return { ship, finish };
}

// Prepare before the bus solve and commit only after service-route losses.
// A ship with no bays never reads the maintenance tables.
export function prepareRepairBays(
  ctx: Context,
  shipId: string,
  input: ShipSystemsInput,
  devices: PowerDevice[],
  isolated: ReadonlySet<string>,
  transit: boolean,
) {
  if (!devices.some((d) => d.definition.startsWith("drone-bay."))) return;
  const rows = [...ctx.db.shipRepairBay.by_ship.filter(shipId)].map((row) => ({
    row,
    state: unpack(row),
  }));
  const claimed = new Set<string>();
  for (const { state } of rows)
    for (const d of state.bay?.drones ?? [])
      if (d.target) claimed.add(d.target);
  const operations: ((supply: Readonly<Record<string, number>>) => void)[] = [];
  let shared: ReturnType<typeof targets> | undefined;
  const dispatchTick =
    (ctx.timestamp.microsSinceUnixEpoch / 50000n) % 10n === 0n;
  for (const d of devices) {
    if (
      !d.definition.startsWith("drone-bay.") ||
      isolated.has(d.id) ||
      !d.alive
    )
      continue;
    d.demandW = d.idleW;
    if (transit || (input.performance?.[d.id] ?? 1) < 1) continue;
    const record = rows.find(({ row }) => row.mountId === d.id);
    if (!record) continue;
    const { row, state } = record;
    const device = ctx.db.shipPowerDevice.id.find(row.deviceId);
    const mount = input.components.find((p) => p.id === d.id);
    const definition = input.catalog.components.find(
      (c) => c.id === mount?.componentId,
    );
    if (
      !device ||
      device.shipId !== shipId ||
      device.mountId !== d.id ||
      !mount ||
      definition?.tool?.kind !== "drone-bay" ||
      !device.definition.endsWith("/" + d.definition)
    )
      continue;
    const bay = (state.bay ??= installRepairBay(definition, [
      ...mount.position,
    ]));
    bay.origin = [...mount.position];
    const { bench, stock } = state;
    const build =
      row.enabled &&
      !bench.job &&
      (["repair-drone", "patch-kit"] as const).find(
        (id) =>
          (id !== "repair-drone" || bay.drones.length < bay.slots) &&
          Object.entries(REPAIR_RECIPES[id].inputs).every(
            ([key, n]) => stock[key] >= n,
          ),
      );
    const crafting = row.enabled && (bench.job || build);
    const airborne = bay.drones.some((drone) => drone.phase !== "docked");
    const scan =
      row.enabled &&
      stock["patch-kit"] > 0 &&
      bay.drones.some((drone) => drone.phase === "docked") &&
      dispatchTick;
    if (!airborne && !crafting && !scan) continue;
    if (
      scan &&
      !airborne &&
      !crafting &&
      !(shared ??= targets(ctx, shipId, input, claimed, dispatchTick)).finish
        .size
    )
      continue;
    d.demandW = bay.activeKw * 1000;
    operations.push((supply) => {
      if (!((supply[d.id] ?? 0) >= 1)) return;
      if (airborne || scan) {
        const { ship, finish } = (shared ??= targets(
          ctx,
          shipId,
          input,
          claimed,
          dispatchTick,
        ));
        const previous = bay.drones.map((drone) => drone.target);
        stepRepairBay(
          bay,
          ship,
          stock,
          50,
          bay.activeKw,
          row.enabled,
          claimed,
          scan,
        );
        for (const key of previous)
          if (key && !ship.damage[key]) {
            finish.get(key)?.();
            finish.delete(key);
          }
      }
      if (crafting) {
        if (build) queueRepairBatch(bench, stock, build);
        runBatch(bench, stock, 50, FACILITIES.fabricator_sm[0] * 50);
        if (stock["repair-drone"] > 0) loadDrone(bay, stock);
      }
      const stateJson = JSON.stringify(state);
      if (stateJson !== row.stateJson)
        ctx.db.shipRepairBay.deviceId.update({ ...row, stateJson });
    });
  }
  return (supply: Readonly<Record<string, number>>) => {
    for (const commit of operations) commit(supply);
  };
}
