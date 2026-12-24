/**
 * Client service helpers for hand hull repair (`repairShipVoxel`) and mount
 * fitting (`installMountFrame`, `socketShipComponent`, `unsocketShipComponent`)
 * (#534). Reads only server-filtered views; all rules are re-checked on server.
 */
import type {
  ComponentDirectory,
  MountBagPart,
} from "@sidereal/canvas-ui/ship-systems";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { ShipComponentCatalog } from "@sidereal/content/ship-components";
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import type { DbConnection } from "@sidereal/net";
import { worldToShip } from "@sidereal/sim/eva";
import {
  MOUNT_FRAME_SPECS,
  isValidMountFrameKind,
  resolveShipComponentIdForItem,
  validateComponentForMountFrame,
} from "@sidereal/sim/ship-mounts";
import {
  VOXEL_REPAIR_REACH_M,
  voxelCellKey,
  voxelRepairDistanceM,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import { createOperationId } from "./operation-id";

let cachedDefaultCatalog: ShipComponentCatalog | undefined;
function defaultCatalog() {
  return (cachedDefaultCatalog ??= buildShipComponentCatalog());
}

function actorShipLocalPos(db: DbConnection["db"], shipId: string) {
  const actor = [...(db.ownCharacters?.iter() ?? [])].find((c) => c.connected);
  if (!actor) return undefined;
  const eva = [...(db.ownEvaBody?.iter() ?? [])].find(
    (b) => b.characterId === actor.id,
  );
  if (eva) {
    if (
      (eva.phase === "local" || eva.phase === "maglocked") &&
      eva.anchorShipId === shipId
    ) {
      return { x: eva.localX, y: eva.localY, actor };
    }
    const motion = [...(db.visibleShipMotion?.iter() ?? [])].find(
      (m) => m.shipId === shipId,
    );
    if (!motion) return undefined;
    const [lx, ly] = worldToShip(motion, [eva.x, eva.y]);
    return { x: lx, y: ly, actor };
  }
  if (actor.shipId !== shipId) return undefined;
  return { x: actor.localX, y: actor.localY, actor };
}

/** Build `Hull` tab directory entries from `ownShipVoxelDamage` for `shipId`. */
export function hullDamageDirectoryEntries(
  db: DbConnection["db"],
  shipId: string,
): ComponentDirectory {
  const pos = actorShipLocalPos(db, shipId);
  const rows = [...(db.ownShipVoxelDamage?.iter() ?? [])].filter(
    (r) => r.shipId === shipId && r.integrity < 1,
  );
  const entries = rows.map((row) => {
    const [cx, cy, cz] = voxelToMetresCenter(row);
    const distanceM = pos
      ? voxelRepairDistanceM(pos.x, pos.y, row)
      : Number.POSITIVE_INFINITY;
    const inReach = distanceM <= VOXEL_REPAIR_REACH_M + 1e-6;
    const pct = Math.round(row.integrity * 100);
    return {
      id: `hull:${row.id}`,
      group: "Hull" as const,
      name: `Hull Deck ${row.deckIndex + 1} (${cx.toFixed(1)}, ${cy.toFixed(1)})`,
      status: `${pct}% integrity · ${Number.isFinite(distanceM) ? distanceM.toFixed(1) + " m" : "Out of reach"}`,
      details: [
        `Cell ${voxelCellKey(row)} at (${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)}) m`,
      ],
      links: [],
      ports: [],
      hullRepair: {
        spotId: row.id,
        deckIndex: row.deckIndex,
        integrity: row.integrity,
        distanceM: Number.isFinite(distanceM) ? distanceM : 999,
        reachM: VOXEL_REPAIR_REACH_M,
        inReach,
        refusal: inReach
          ? undefined
          : `Move within ${VOXEL_REPAIR_REACH_M.toFixed(1)} m of this damaged hull spot`,
        materialNote: "No materials required (server rule pending)",
      },
    };
  });
  entries.sort((a, b) => a.hullRepair.distanceM - b.hullRepair.distanceM);
  return entries;
}

function defaultFrameForMount(
  definitionId: string | undefined,
  catalog: ShipComponentCatalog,
): string {
  const comp = definitionId
    ? catalog.components.find((c) => c.id === definitionId)
    : undefined;
  const size = comp?.sizeClass.toLowerCase() ?? "sm";
  const socket = comp?.mount.sockets[0] ?? "interior";
  const candidate =
    socket === "top"
      ? `roof.fixed.${size}`
      : socket === "rear"
        ? `hull.rear.${size}`
        : socket === "face"
          ? `hull.face.${size}`
          : socket === "edge"
            ? `hull.edge.${size}`
            : socket === "bottom"
              ? `hull.bottom.${size}`
              : `interior.${size}`;
  return isValidMountFrameKind(candidate) ? candidate : "interior.sm";
}

/** Attach fitting controls and bag-item compatibility to `Mounts` entries. */
export function enrichMountDirectoryEntries(
  entries: ComponentDirectory,
  db: DbConnection["db"],
  shipId: string,
  defaultDeckId: string,
  canEdit: boolean,
  catalog: ShipComponentCatalog = defaultCatalog(),
): ComponentDirectory {
  const slots = new Map(
    [...(db.ownShipMountSlots?.iter() ?? [])]
      .filter((s) => s.shipId === shipId)
      .map((s) => [s.mountId, s]),
  );
  const carriedIds = new Set(
    [...(db.ownInventoryContainers?.iter() ?? [])]
      .filter((c) => c.carried && c.kind === "grid")
      .map((c) => c.id),
  );
  const bagItems = [...(db.ownInventoryItems?.iter() ?? [])].filter(
    (item) => carriedIds.has(item.containerId) && !item.equipmentSlot,
  );
  const componentBagItems = bagItems.filter((item) => {
    const cid = resolveShipComponentIdForItem(item.definitionId);
    return catalog.components.some((c) => c.id === cid);
  });

  return entries.map((entry) => {
    if (entry.group !== "Mounts") return entry;
    const mountId = entry.id.startsWith("mount:")
      ? entry.id.slice("mount:".length)
      : entry.id;
    const slot = slots.get(mountId);
    const frameKind =
      slot?.frameKind ?? defaultFrameForMount(entry.definition, catalog);
    const frameSpec = isValidMountFrameKind(frameKind)
      ? MOUNT_FRAME_SPECS[frameKind]
      : undefined;
    const deckId = slot?.deckId || defaultDeckId;
    const bagParts: MountBagPart[] = componentBagItems.map((item) => {
      const def = itemDefinitionOf(item);
      const compId = resolveShipComponentIdForItem(item.definitionId);
      const comp = catalog.components.find((c) => c.id === compId);
      const name = comp?.name ?? def?.name ?? item.definitionId;
      if ((item.quantity ?? 1) !== 1) {
        return {
          itemId: item.id,
          name,
          compatible: false,
          refusal: "Split stack to 1 before fitting",
        };
      }
      const compat = validateComponentForMountFrame(
        frameKind,
        item.definitionId,
        catalog,
      );
      return {
        itemId: item.id,
        name,
        compatible: compat.ok,
        refusal: compat.reason ?? undefined,
      };
    });
    const socketedComp = slot?.componentDefinitionId
      ? catalog.components.find((c) => c.id === slot.componentDefinitionId)
      : undefined;
    return {
      ...entry,
      mountFit: {
        mountId,
        deckId,
        frameKind,
        frameInstalled: Boolean(slot),
        socketedItemId: slot?.socketedItemId || undefined,
        socketedName:
          socketedComp?.name ?? slot?.componentDefinitionId ?? undefined,
        canEdit,
        refusal: !canEdit
          ? "Own this ship and stand aboard to refit mounts"
          : !deckId && !slot
            ? "Deck unavailable for mount frame installation"
            : !frameSpec
              ? `Unsupported frame kind: ${frameKind}`
              : undefined,
        bagParts,
      },
    };
  });
}

export async function runRepairShipVoxel(
  c: DbConnection,
  spotId: string,
  amount: number,
) {
  const row = [...(c.db.ownShipVoxelDamage?.iter() ?? [])].find(
    (r) => r.id === spotId,
  );
  if (!row) throw new Error("Damaged hull spot is already intact.");
  await c.reducers.repairShipVoxel({
    shipId: row.shipId,
    deckIndex: row.deckIndex,
    vx: row.vx,
    vy: row.vy,
    vz: row.vz,
    amount: Math.min(1, Math.max(0.01, amount)),
    expectedRevision: row.revision,
    operationId: createOperationId(),
  });
}

export async function runInstallMountFrame(
  c: DbConnection,
  input: { shipId: string; mountId: string; deckId: string; frameKind: string },
) {
  const existing = [...(c.db.ownShipMountSlots?.iter() ?? [])].find(
    (s) => s.shipId === input.shipId && s.mountId === input.mountId,
  );
  await c.reducers.installMountFrame({
    shipId: input.shipId,
    mountId: input.mountId,
    deckId: input.deckId,
    frameKind: input.frameKind,
    expectedRevision: existing?.revision ?? 0n,
    operationId: createOperationId(),
  });
}

export async function runSocketShipComponent(
  c: DbConnection,
  input: { shipId: string; mountId: string; itemId: string },
) {
  const slot = [...(c.db.ownShipMountSlots?.iter() ?? [])].find(
    (s) => s.shipId === input.shipId && s.mountId === input.mountId,
  );
  if (!slot) throw new Error("Install mount frame first.");
  await c.reducers.socketShipComponent({
    shipId: input.shipId,
    mountId: input.mountId,
    itemId: input.itemId,
    expectedRevision: slot.revision,
    operationId: createOperationId(),
  });
}

export async function runUnsocketShipComponent(
  c: DbConnection,
  input: { shipId: string; mountId: string },
) {
  const slot = [...(c.db.ownShipMountSlots?.iter() ?? [])].find(
    (s) => s.shipId === input.shipId && s.mountId === input.mountId,
  );
  if (!slot) throw new Error("Mount slot not found.");
  const target = [...(c.db.ownInventoryContainers?.iter() ?? [])]
    .filter((row) => row.carried && row.kind === "grid")
    .sort((a, b) => Number(!a.parentItemId) - Number(!b.parentItemId))[0];
  if (!target)
    throw new Error(
      "Carry a backpack or pockets container to store the removed part.",
    );
  await c.reducers.unsocketShipComponent({
    shipId: input.shipId,
    mountId: input.mountId,
    targetContainerId: target.id,
    expectedRevision: slot.revision,
    operationId: createOperationId(),
  });
}
