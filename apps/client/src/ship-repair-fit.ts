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
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { DbConnection } from "@sidereal/net";
import { worldToShip } from "@sidereal/sim/eva";
import { REPAIRS } from "@sidereal/content/industry-core";
import {
  HAND_REPAIR_REACH_M,
  boxDistanceM,
  holePatchPlan,
  partRepairPlan,
} from "@sidereal/sim/hand-repair";
import {
  planRectToShip,
  prefabComponentDefinition,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import {
  REPAIR_PATCH_KIT_ITEM_ID,
  repairPatchKitsForIntegrity,
} from "@sidereal/sim/repair-drones";
import {
  parseAndValidateRouteWaypoints,
  routeIntersectsCircle,
} from "@sidereal/sim/ship-service-routes";
import {
  MOUNT_FRAME_SPECS,
  isValidMountFrameKind,
  resolveShipComponentIdForItem,
  validateComponentForMountFrame,
} from "@sidereal/sim/ship-mounts";
import {
  VOXEL_REPAIR_REACH_M,
  VOXEL_SIZE_M,
  isVoxelBreached,
  voxelRepairDistanceM,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import { planDeckOf, standsOnCargoGrid } from "@sidereal/sim/grid-storage";
import { aboardRights } from "./aboard-rights";
import { createOperationId } from "./operation-id";

let cachedDefaultCatalog: ShipComponentCatalog | undefined;
function defaultCatalog() {
  return (cachedDefaultCatalog ??= buildShipComponentCatalog());
}

/** Where the connected character is in the frame of a ship, aboard or outside on its hull. */
export function actorShipLocalPos(db: DbConnection["db"], shipId: string) {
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

/** Patch kits that the server would take for a repair by this player: from their bag, and with the
 * right to the cargo also from the repair bays and the open crates on the cargo grid. */
export function availablePatchKits(
  db: DbConnection["db"],
  shipId: string,
  /** Tells which crates stand on the grid. Without it all of them count. */
  doc?: ShipPrefabDocumentV1,
): number {
  const rights = aboardRights(db),
    stock =
      [...(db.ownShips?.iter() ?? [])].some((s) => s.id === shipId) ||
      (rights.shipId === shipId && rights.may("cargo")),
    deckAt = new Map(
      [...(db.ownConstructionDecks?.iter() ?? [])].map((d) => [
        d.id,
        planDeckOf(d.elevation),
      ]),
    );
  const containers = [...(db.ownInventoryContainers?.iter() ?? [])];
  const byId = new Map(containers.map((c) => [c.id, c]));
  const ownItems = [...(db.ownInventoryItems?.iter() ?? [])];
  const itemById = new Map(ownItems.map((i) => [i.id, i]));

  const isCarried = (containerId: string): boolean => {
    let cur = byId.get(containerId);
    for (let depth = 0; depth < 6 && cur; depth++) {
      if (!cur.parentItemId) return Boolean(cur.carried);
      const parent = itemById.get(cur.parentItemId);
      if (!parent) return false;
      if (parent.equipmentSlot) return true;
      cur = byId.get(parent.containerId);
    }
    return false;
  };

  const carriedIds = new Set(
    containers
      .filter((c) => c.kind === "grid" && isCarried(c.id))
      .map((c) => c.id),
  );
  const shipCrateIds = new Set(
    [...((stock && db.ownShipCargoContainers?.iter()) || [])]
      .filter(
        (c) =>
          c.shipId === shipId &&
          !c.sealed &&
          !c.lift &&
          (!doc || standsOnCargoGrid(doc, deckAt.get(c.deckId) ?? 0, c)),
      )
      .map((c) => c.id),
  );

  const countedItemIds = new Set<string>();
  let total = 0;
  for (const item of ownItems) {
    if (
      item.definitionId === REPAIR_PATCH_KIT_ITEM_ID &&
      !item.equipmentSlot &&
      (carriedIds.has(item.containerId) || shipCrateIds.has(item.containerId))
    ) {
      countedItemIds.add(item.id);
      total += Math.max(0, item.quantity ?? 1);
    }
  }
  for (const item of db.ownReachableCargoItems?.iter() ?? []) {
    if (
      !countedItemIds.has(item.id) &&
      item.definitionId === REPAIR_PATCH_KIT_ITEM_ID &&
      shipCrateIds.has(item.containerId)
    ) {
      countedItemIds.add(item.id);
      total += Math.max(0, item.quantity ?? 1);
    }
  }
  for (const bay of (stock && db.ownRepairBays?.iter()) || []) {
    if (bay.shipId === shipId) total += Math.max(0, bay.patches ?? 0);
  }
  return total;
}

const SIZE_WORDS: Readonly<Record<string, string>> = {
  sm: "small",
  md: "medium",
  lg: "large",
  xl: "extra-large",
  xxl: "capital",
};

/** Plain-word description of a mount frame kind (never exposes raw `interior.sm` tokens). */
export function describeFrameKind(frameKind: string): string {
  const parts = frameKind.split(".");
  const size = SIZE_WORDS[parts.at(-1) ?? ""] ?? "";
  const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
  if (parts[0] === "interior") return cap(`${size} interior mount`.trim());
  if (parts[0] === "roof") {
    const style = parts[1] === "turret" ? "turret" : "fixed";
    return cap(`${size} ${style} roof mount`.trim());
  }
  if (parts[0] === "hull") {
    const place =
      parts[1] === "rear"
        ? "stern"
        : parts[1] === "bottom"
          ? "ventral"
          : parts[1] === "edge"
            ? "hull edge"
            : "hull side";
    return cap(`${size} ${place} mount`.trim());
  }
  return cap(`${size} mount`.trim());
}

export function shipSideLabel(cx: number, cy: number): string {
  if (Math.abs(cx) >= 0.4) return cx < 0 ? "port side" : "starboard side";
  if (cy >= 0.4) return "bow";
  if (cy <= -0.4) return "stern";
  return "midships";
}

/** The room of a prefab that a place in the ship belongs to, or the closest one. */
export function nearestRoom(
  cx: number,
  cy: number,
  deckIndex: number,
  doc: ShipPrefabDocumentV1 | undefined,
) {
  if (!doc?.rooms?.length) return undefined;
  const [ox, oy] = prefabOrigin(doc);
  const tx = cy + ox;
  const ty = oy - cx;
  const onDeck = doc.rooms.filter((r) => r.deck === deckIndex);
  const pool = onDeck.length ? onDeck : doc.rooms;
  let best: (typeof pool)[number] | undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const room of pool) {
    const [x0, y0, x1, y1] = room.rect;
    const dx = Math.max(x0 - tx, 0, tx - x1);
    const dy = Math.max(y0 - ty, 0, ty - y1);
    const d = Math.hypot(dx, dy);
    if (d < bestDist) {
      bestDist = d;
      best = room;
    }
  }
  return best;
}

/** Plain-word hull location from nearest room and ship side (e.g. "Hull, bridge, port side"). */
export function hullSpotBaseName(
  cx: number,
  cy: number,
  deckIndex: number,
  doc?: ShipPrefabDocumentV1,
): string {
  const side = shipSideLabel(cx, cy);
  const room = nearestRoom(cx, cy, deckIndex, doc)?.label?.trim();
  if (room) {
    const clean = room.replace(/^the\s+/i, "").toLowerCase();
    return `Hull, ${clean}, ${side}`;
  }
  return `Hull, deck ${deckIndex + 1}, ${side}`;
}

/** Build `Hull` tab directory entries from `ownShipVoxelDamage` for `shipId`. */
export function hullDamageDirectoryEntries(
  db: DbConnection["db"],
  shipId: string,
  doc?: ShipPrefabDocumentV1,
): ComponentDirectory {
  const pos = actorShipLocalPos(db, shipId);
  const kitsHave = availablePatchKits(db, shipId, doc);
  const rows = [...(db.ownShipVoxelDamage?.iter() ?? [])].filter(
    (r) => r.shipId === shipId && r.integrity < 1,
  );
  const raw = rows.map((row) => {
    const [cx, cy] = voxelToMetresCenter(row);
    const distanceM = pos
      ? voxelRepairDistanceM(pos.x, pos.y, row)
      : Number.POSITIVE_INFINITY;
    const inReach = distanceM <= VOXEL_REPAIR_REACH_M + 1e-6;
    const kitsNeeded = repairPatchKitsForIntegrity(
      Math.max(0.01, 1 - row.integrity),
      REPAIRS.cell,
    );
    const hasKits = kitsHave >= kitsNeeded;
    const baseName = hullSpotBaseName(cx, cy, row.deckIndex, doc);
    return {
      baseName,
      entry: {
        id: `hull:${row.id}`,
        group: "Hull" as const,
        name: baseName,
        status: Number.isFinite(distanceM)
          ? `${distanceM.toFixed(1)} m`
          : "Out of reach",
        details: [],
        links: [],
        ports: [],
        hullRepair: {
          spotId: row.id,
          deckIndex: row.deckIndex,
          integrity: row.integrity,
          distanceM: Number.isFinite(distanceM) ? distanceM : 999,
          reachM: VOXEL_REPAIR_REACH_M,
          inReach,
          refusal: !inReach
            ? `Move within ${VOXEL_REPAIR_REACH_M.toFixed(1)} m of this damaged hull spot`
            : !hasKits
              ? "No patch kit in your bag or aboard"
              : undefined,
          materialNote: `${kitsNeeded} ${kitsNeeded === 1 ? "PATCH KIT" : "PATCH KITS"} · YOU HAVE ${kitsHave}`,
          ...(isVoxelBreached(row.integrity) && {
            patchS: holePatchPlan(REPAIRS).ms / 1000,
          }),
        },
      },
    };
  });
  raw.sort(
    (a, b) => a.entry.hullRepair.distanceM - b.entry.hullRepair.distanceM,
  );
  const counts = new Map<string, number>();
  for (const item of raw)
    counts.set(item.baseName, (counts.get(item.baseName) ?? 0) + 1);
  const seen = new Map<string, number>();
  return raw.map(({ baseName, entry }) => {
    if ((counts.get(baseName) ?? 0) <= 1) return entry;
    const n = (seen.get(baseName) ?? 0) + 1;
    seen.set(baseName, n);
    return { ...entry, name: `${baseName} ${n}` };
  });
}

/** `Hull` tab entries for damaged parts, broken ones first: patch or repair them by hand. */
export function partDamageDirectoryEntries(
  db: DbConnection["db"],
  shipId: string,
  doc: ShipPrefabDocumentV1 | undefined,
  catalog: PrefabComponentCatalog,
): ComponentDirectory {
  const rows = [...(db.ownShipComponentDamage?.iter() ?? [])].filter(
    (r) => r.shipId === shipId && r.hp < r.maxHp,
  );
  if (!doc || !rows.length) return [];
  const objects = new Map(
      prefabShipObjects(doc, catalog).map((o) => [o.id, o]),
    ),
    at = actorShipLocalPos(db, shipId),
    kitsHave = availablePatchKits(db, shipId, doc),
    strips =
      [...(db.ownTalents?.iter() ?? [])].some(
        (r) => r.node === "cannibalise",
      ) && [...(db.ownShips?.iter() ?? [])].some((r) => r.id === shipId);
  const bays = [...(db.ownRepairBays?.iter() ?? [])].filter(
      (bay) => bay.shipId === shipId,
    ),
    sendsDrones =
      bays.length > 0 &&
      [...(db.ownTalents?.iter() ?? [])].some(
        (r) => r.node === "drone-foreman",
      );
  const healthOf = new Map(rows.map((r) => [r.objectId, r.hp / r.maxHp]));
  const donorsFor = (row: (typeof rows)[number]) =>
    strips
      ? partsNamed(doc, catalog, row.componentId)
          .filter(({ id }) => id !== row.objectId)
          .map((part) => ({ ...part, condition: healthOf.get(part.id) ?? 1 }))
          .filter(({ condition }) => condition > 0)
          .sort((a, b) => a.condition - b.condition)
          .slice(0, MOST_DONORS)
      : [];
  return rows
    .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)
    .flatMap((row) => {
      const object = objects.get(row.objectId),
        repair = partRepairPlan(row.hp, row.maxHp, true, REPAIRS);
      if (!object || typeof repair === "string") return [];
      const distanceM = at ? partDistanceM(at, doc, object) : Infinity;
      return {
        id: `part:${row.objectId}`,
        group: "Hull" as const,
        name:
          prefabComponentDefinition(row.componentId, catalog.revision)?.name ??
          "Part",
        status:
          row.state === "detached"
            ? "Gone · Fit a new part"
            : `${row.hp > 0 ? "Damaged" : "Broken"}${Number.isFinite(distanceM) ? ` · ${distanceM.toFixed(1)} m` : ""}`,
        details: [],
        links: [],
        ports: [],
        partRepair:
          row.state === "detached"
            ? undefined
            : {
                targetId: row.objectId,
                condition: row.hp / row.maxHp,
                distanceM,
                reachM: HAND_REPAIR_REACH_M,
                kitsNeeded: repair.kits,
                kitsHave,
                patchS: REPAIRS.patchPart,
                repairS: repair.ms / 1000,
                donors: donorsFor(row),
                ...(sendsDrones && {
                  dronesFirst: bays.some((bay) => bay.focus === row.objectId),
                }),
              },
      };
    });
}
const MOST_DONORS = 4;
/** Every part of one kind in a ship, with a number when there are several. */
function partsNamed(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  componentId: string,
) {
  const name =
      prefabComponentDefinition(componentId, catalog.revision)?.name ?? "Part",
    same = doc.mounts.filter((m) => m.component === componentId);
  return same.map((m, n) => ({
    id: "mount:" + m.id,
    name: same.length > 1 ? `${name} ${n + 1}` : name,
  }));
}

/** From a place in the ship to the nearest side of a part (m). */
export function partDistanceM(
  { x, y }: { x: number; y: number },
  doc: ShipPrefabDocumentV1,
  { min, max }: { min: readonly number[]; max: readonly number[] },
) {
  const [low, , high] = planRectToShip(doc, [
    min[0]!,
    min[1]!,
    max[0]!,
    max[1]!,
  ]) as [number, number][];
  return boxDistanceM([x, y], low!, high!);
}

const NETWORK_LABELS: Readonly<Record<string, string>> = {
  power: "Power",
  coolant: "Coolant",
  data: "Data",
  propellant: "Propellant",
  atmosphere: "Atmosphere",
};

export function networkLabelOf(kind: string): string {
  return (
    NETWORK_LABELS[kind] ??
    (kind ? kind[0]!.toUpperCase() + kind.slice(1) : "Service")
  );
}

/** Build `Hull` tab directory entries for severed under-floor service conduits on `shipId`. */
export function severedRouteDirectoryEntries(
  db: DbConnection["db"],
  shipId: string,
): ComponentDirectory {
  const routes = [...(db.ownShipServiceRoutes?.iter() ?? [])].filter(
    (r) => r.shipId === shipId && r.severed,
  );
  if (!routes.length) return [];
  const kitsHave = availablePatchKits(db, shipId);
  const kitsNeeded = REPAIRS.splice;
  const hasKits = kitsHave >= kitsNeeded;
  const breaches = [...(db.ownShipVoxelDamage?.iter() ?? [])].filter(
    (v) => v.shipId === shipId && isVoxelBreached(v.integrity),
  );
  const decks = [...(db.ownConstructionDecks?.iter() ?? [])].filter(
    (d) => d.instanceId === shipId,
  );
  const sameDeck = (routeDeckId: string, breachDeckIndex: number) => {
    const source = `deck-${breachDeckIndex}`;
    if (routeDeckId === source) return true;
    const deck = decks.find((d) => d.id === routeDeckId);
    return deck?.sourceDeckId === source;
  };
  const blockedByBreach = (route: (typeof routes)[number]) => {
    if (!breaches.length) return false;
    let waypoints;
    try {
      waypoints = parseAndValidateRouteWaypoints(route.waypointsJson);
    } catch {
      return false;
    }
    return breaches.some((b) => {
      if (!sameDeck(route.deckId, b.deckIndex)) return false;
      const [cx, cy] = voxelToMetresCenter(b);
      return routeIntersectsCircle(waypoints, cx, cy, VOXEL_SIZE_M);
    });
  };
  const raw = routes
    .slice()
    .sort((a, b) => a.routeId.localeCompare(b.routeId))
    .map((route) => {
      const networkLabel = networkLabelOf(route.networkKind);
      const baseName = `Severed ${networkLabel.toLowerCase()} conduit`;
      const blocked = blockedByBreach(route);
      return {
        baseName,
        entry: {
          id: `route:${route.routeId}`,
          group: "Hull" as const,
          name: baseName,
          status: "Severed",
          details: [],
          links: [],
          ports: [],
          routeRepair: {
            routeId: route.routeId,
            networkLabel: `${networkLabel} conduit`,
            refusal: blocked
              ? "Repair breached hull structure along this conduit first"
              : !hasKits
                ? "No patch kit in your bag or aboard"
                : undefined,
            materialNote: `${kitsNeeded} ${kitsNeeded === 1 ? "PATCH KIT" : "PATCH KITS"} · YOU HAVE ${kitsHave}`,
          },
        },
      };
    });
  const counts = new Map<string, number>();
  for (const item of raw)
    counts.set(item.baseName, (counts.get(item.baseName) ?? 0) + 1);
  const seen = new Map<string, number>();
  return raw.map(({ baseName, entry }) => {
    if ((counts.get(baseName) ?? 0) <= 1) return entry;
    const n = (seen.get(baseName) ?? 0) + 1;
    seen.set(baseName, n);
    return { ...entry, name: `${baseName} ${n}` };
  });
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

/** Attach the state of each drone bay to its entry: on the roof nobody aboard can point at it. */
export function withRepairBays(
  entries: ComponentDirectory,
  db: DbConnection["db"],
  shipId: string,
): ComponentDirectory {
  const bays = new Map(
    [...(db.ownRepairBays?.iter() ?? [])]
      .filter((b) => b.shipId === shipId)
      .map((b) => [b.mountId, b]),
  );
  if (!bays.size) return entries;
  return entries.map((entry) => {
    const bay = entry.group === "Mounts" ? bays.get(entry.id) : undefined;
    if (!bay) return entry;
    const { deviceId, enabled, patches, canTransfer } = bay;
    return {
      ...entry,
      repairBay: { deviceId, enabled, patches, inReach: canTransfer },
    };
  });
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
    // A part of the ship's plan: a frame here would only take it out.
    if (!slot && entry.definition) return entry;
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
    const frameLabel = describeFrameKind(frameKind);
    return {
      ...entry,
      mountFit: {
        mountId,
        deckId,
        frameKind,
        frameLabel,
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
              ? "Unsupported mount frame"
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

export async function runRepairShipServiceRoute(
  c: DbConnection,
  shipId: string,
  routeId: string,
) {
  const row = [...(c.db.ownShipServiceRoutes?.iter() ?? [])].find(
    (r) => r.shipId === shipId && r.routeId === routeId,
  );
  if (!row || !row.severed)
    throw new Error("Service conduit is already intact.");
  await c.reducers.repairShipServiceRoute({
    shipId,
    routeId,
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
