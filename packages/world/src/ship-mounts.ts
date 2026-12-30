/**
 * Server authority for frame-and-socket item-backed ship mounts (`ship_mount_slot`, issue #188).
 *
 * - `installMountFrame`: installs or updates an empty mount frame on an owned ship deck.
 * - `socketShipComponent`: validates ship & physical `inventory_item` ownership/reach,
 *   detaches the item from its container (clearing `inventory_item_membership` and setting
 *   `containerId = ""`), binds its exact preserved UUID to `ship_mount_slot.socketedItemId`,
 *   marks `construction_flight_dirty` and `ship_systems_dirty`, and emits `"object.updated"`.
 * - `unsocketShipComponent`: moves the exact preserved physical item UUID back into a valid
 *   reachable container owned by actor/ship (validating grid fit & payload limits), clears
 *   `socketedItemId`, marks `construction_flight_dirty` and `ship_systems_dirty`, and emits
 *   `"object.updated"`.
 * - All validation denials throw `SenderError`, enforce CAS `expectedRevision`, and record
 *   bounded idempotent receipts in `ship_mount_receipt`.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { repairMount } from "./ship-mount-repair";
import { noOrigins } from "./goods-origin";
import { forgetShed } from "./scrap";
import { carryLimitOf } from "./ability-state";
import type world from "./index";
import { makeRoomForReceipt } from "./receipt-limits";
import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import { canReadGame } from "./auth";
import { requireAlive, prefabBindingOf } from "./combat-damage";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { recordLifecycleEvent } from "./lifecycle";
import { itemDefinitions } from "./item-definitions";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { validateMount } from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISION,
} from "@sidereal/content/ship-components-source";
import {
  shipComponentCatalogFor,
  type PersistedMountSlotInput,
} from "@sidereal/sim/prefab-ship-systems";
import { worldToShip } from "@sidereal/sim/eva";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import {
  SHIP_MOUNT_LIMITS,
  assertValidMountDeckId,
  assertValidMountFrameKind,
  assertValidMountId,
  assertValidMountOperationId,
  componentGridFootprint,
  mountReceiptKey,
  mountSlotKey,
  resolveShipComponentIdForItem,
  validateComponentForMountFrame,
} from "@sidereal/sim/ship-mounts";
import {
  ammoBoxes,
  markEmpty,
  roundsIn,
  settleAmmoStores,
} from "./ship-ammo-stores";
import { returnMaterials } from "./ship-build-queue";
import { shipMotionOf } from "./ship-motion";
import { guestSight } from "./visitor-ship";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];

const DEFAULT_CATALOG_REVISION = `${SHIP_COMPONENT_CATALOG_ID}@${SHIP_COMPONENT_CATALOG_REVISION}`;
const ITEM_ID_RE = /^[a-zA-Z0-9:_./-]{1,128}$/;

function fail(message: string): never {
  throw new SenderError(message);
}

function assertPure<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

/** Collect ship IDs the principal owns or is admitted aboard as an accepted passenger. */
function readableMountShipIds(ctx: ReadContext): Set<string> {
  const shipIds = new Set<string>();
  let count = 0;
  for (const ship of ctx.db.ship.by_owner.filter(ctx.sender)) {
    if (++count > 64) break;
    shipIds.add(ship.id);
  }
  if (ctx.db.constructionInstance?.by_owner) {
    let instCount = 0;
    for (const inst of ctx.db.constructionInstance.by_owner.filter(
      ctx.sender,
    )) {
      if (++instCount > 64) break;
      shipIds.add(inst.id);
    }
  }
  let actors = 0;
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    if (++actors > 4) break;
    const visit = ctx.db.constructionPassengerVisit?.characterId.find(actor.id);
    if (
      visit &&
      visit.shipId === actor.shipId &&
      acceptedPassengerAccess(ctx, actor.id).readInterior
    ) {
      shipIds.add(actor.shipId);
    }
  }
  return shipIds;
}

/** Public filtered view (`own_ship_mount_slots`): all of it for the owner and the crew, for a guest
 * the parts in sight. */
export function ownShipMountSlots(ctx: ReadContext) {
  if (
    ctx.db.authSession &&
    ctx.db.retiredIdentity &&
    ctx.db.componentCatalogSnapshot &&
    !canReadGame(ctx)
  )
    return [];
  const rows = [];
  for (const shipId of readableMountShipIds(ctx)) {
    let guest: ReturnType<typeof guestSight> | null = null;
    for (const slot of ctx.db.shipMountSlot.by_ship.filter(shipId)) {
      if (guest === null) guest = guestSight(ctx, shipId);
      if (guest && !guest.mount(`mount:${slot.mountId}`)) continue;
      rows.push({
        key: slot.key,
        shipId: slot.shipId,
        mountId: slot.mountId,
        deckId: slot.deckId,
        frameKind: slot.frameKind,
        socketedItemId: slot.socketedItemId,
        componentDefinitionId: slot.componentDefinitionId,
        installedMicros: slot.installedMicros,
        revision: slot.revision,
      });
    }
  }
  return rows;
}

/** Read persisted mount slots for a ship (for ship-systems / ship-power compilation). */
export function persistedMountSlotsOf(
  db: Partial<Pick<Db, "shipMountSlot">>,
  shipId: string,
): PersistedMountSlotInput[] {
  if (!db.shipMountSlot) return [];
  const out: PersistedMountSlotInput[] = [];
  for (const row of db.shipMountSlot.by_ship.filter(shipId)) {
    if (out.length >= SHIP_MOUNT_LIMITS.maxSlotsPerShip) break;
    out.push({
      mountId: row.mountId,
      deckId: row.deckId,
      frameKind: row.frameKind,
      socketedItemId: row.socketedItemId,
      componentDefinitionId: row.componentDefinitionId,
    });
  }
  return out;
}

function catalogForShip(ctx: Pick<Context, "db">, shipId: string) {
  const instance = ctx.db.constructionInstance?.id.find(shipId);
  const binding = instance ? prefabBindingOf(instance) : undefined;
  const revision = binding?.catalog ?? DEFAULT_CATALOG_REVISION;
  try {
    return shipComponentCatalogFor(revision);
  } catch {
    return shipComponentCatalogFor(DEFAULT_CATALOG_REVISION);
  }
}

export function requireAuthorizedShipActor(ctx: Context, shipId: string) {
  if (typeof shipId !== "string" || !shipId.trim()) fail("Ship ID is required");
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Connected character required");
  requireAlive(ctx);

  const ship = ctx.db.ship.id.find(shipId);
  const instance = ctx.db.constructionInstance?.id.find(shipId);
  if (!ship && !instance) fail("Unknown ship");

  const ownsShip =
    (!!ship && ship.owner.isEqual(ctx.sender)) ||
    (!!instance && instance.owner.isEqual(ctx.sender));
  if (!ownsShip) fail("Ship ownership required for mount refits");

  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  const location = ctx.db.constructionLocation?.characterId.find(actor.id);
  const occupiesShip =
    !eva && (actor.shipId === shipId || location?.instanceId === shipId);

  if (!occupiesShip) {
    if (!eva) fail("Stand aboard or EVA near your ship to refit mounts");
    let distM = Infinity;
    if (
      (eva.phase === "local" || eva.phase === "maglocked") &&
      eva.anchorShipId === shipId
    ) {
      distM = 0;
    } else {
      const motion = shipMotionOf(ctx.db, shipId);
      const pose = motion ?? ship;
      if (
        pose &&
        (!motion?.systemId || !eva.systemId || motion.systemId === eva.systemId)
      ) {
        const [lx, ly] = worldToShip(
          {
            x: pose.x,
            y: pose.y,
            vx: pose.vx,
            vy: pose.vy,
            heading: pose.heading,
            omega: pose.omega,
          },
          [eva.x, eva.y],
        );
        distM = Math.hypot(lx, ly);
      }
    }
    if (distM > 64) fail("Out of reach of ship mounts");
  }

  return { actor, ship, instance };
}

function checkDeckOnShip(ctx: Context, shipId: string, deckId: string) {
  if (!ctx.db.constructionDeck?.by_instance) return;
  const decks = [...ctx.db.constructionDeck.by_instance.filter(shipId)];
  if (decks.length === 0) return;
  const ok = decks.some((d) => d.id === deckId || d.sourceDeckId === deckId);
  if (!ok) fail(`Deck '${deckId}' does not exist on ship '${shipId}'`);
}

function checkReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  canonicalRequest: string,
): { replay: boolean; key: string } {
  const key = assertPure(() => mountReceiptKey(actorId, operationId));
  const prior = ctx.db.shipMountReceipt.key.find(key);
  if (prior) {
    if (prior.requestJson !== canonicalRequest)
      fail("Operation ID reused with different request");
    return { replay: true, key };
  }
  return { replay: false, key };
}

function writeReceipt(
  ctx: Context,
  actorId: string,
  key: string,
  requestJson: string,
  revision: bigint,
) {
  const table = ctx.db.shipMountReceipt;
  makeRoomForReceipt(table.by_actor.filter(actorId), (r) =>
    table.key.delete(r.key),
  );
  table.insert({
    ...{ key, actorId, requestJson, revision },
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function isContainerCarriedByActor(
  ctx: Context,
  actorId: string,
  containerId: string,
  depth = 0,
): boolean {
  if (depth > 6) return false;
  const container = ctx.db.inventoryContainer.id.find(containerId);
  if (!container) return false;
  if (!container.parentItemId) {
    return container.carried && container.characterId === actorId;
  }
  const parent = ctx.db.inventoryItem.id.find(container.parentItemId);
  if (!parent || parent.characterId !== actorId) return false;
  if (parent.equipmentSlot) return true;
  return (
    !!parent.containerId &&
    isContainerCarriedByActor(ctx, actorId, parent.containerId, depth + 1)
  );
}

function resolveOwnedReachableContainer(
  ctx: Context,
  actorId: string,
  shipId: string,
  containerId: string,
) {
  if (!containerId || !ITEM_ID_RE.test(containerId))
    fail("Valid container ID required");
  const container = ctx.db.inventoryContainer.id.find(containerId);
  if (!container || container.kind !== "grid")
    fail("Target container unavailable or not a grid container");
  const scope = ctx.db.inventoryContainerScope?.containerId.find(containerId);
  if (scope && scope.lifecycle !== "active")
    fail("Container is no longer active");

  const carriedByActor = isContainerCarriedByActor(ctx, actorId, containerId);
  const personalShipContainer =
    container.characterId === actorId &&
    (!container.shipId || container.shipId === shipId);
  const ownedInstanceContainer =
    scope?.rootKind === "instance" && scope.instanceId === shipId;
  const ownedShipContainer =
    container.shipId === shipId &&
    (container.characterId === "" || container.characterId === actorId);

  if (
    !carriedByActor &&
    !personalShipContainer &&
    !ownedInstanceContainer &&
    !ownedShipContainer
  )
    fail("Container is not owned or reachable on this ship");

  return { container, scope, carriedByActor };
}

function hasChildContainer(
  ctx: Context,
  actorId: string,
  shipId: string,
  itemId: string,
): boolean {
  for (const c of ctx.db.inventoryContainer.by_character.filter(actorId)) {
    if (c.parentItemId === itemId) return true;
  }
  for (const c of ctx.db.inventoryContainer.by_ship.filter(shipId)) {
    if (c.parentItemId === itemId) return true;
  }
  return false;
}

function resolveItemGridSpec(
  ctx: Context,
  shipId: string,
  item: { id: string; definitionId: string },
): { width: number; height: number; massKg: number } {
  if (
    ctx.db.inventoryItemPin &&
    ctx.db.contentDefinition &&
    ctx.db.contentDefinitionHead
  ) {
    const def = itemDefinitions(ctx).find(item);
    if (def)
      return { width: def.width, height: def.height, massKg: def.massKg };
  }
  const catalog = catalogForShip(ctx, shipId);
  const compId = resolveShipComponentIdForItem(item.definitionId);
  const comp = catalog.components.find((c) => c.id === compId);
  if (comp) return componentGridFootprint(comp);
  return { width: 1, height: 1, massKg: 1 };
}

function itemsInContainer(ctx: Context, containerId: string, actorId: string) {
  const byId = new Map<
    string,
    NonNullable<ReturnType<Db["inventoryItem"]["id"]["find"]>>
  >();
  if (ctx.db.inventoryItemMembership?.by_container) {
    for (const m of ctx.db.inventoryItemMembership.by_container.filter(
      containerId,
    )) {
      const row = ctx.db.inventoryItem.id.find(m.itemId);
      if (row && row.containerId === containerId) byId.set(row.id, row);
    }
  }
  for (const row of ctx.db.inventoryItem.by_character.filter(actorId)) {
    if (row.containerId === containerId) byId.set(row.id, row);
  }
  if (ctx.db.inventoryItem.by_character) {
    for (const row of ctx.db.inventoryItem.by_character.filter("")) {
      if (row.containerId === containerId) byId.set(row.id, row);
    }
  }
  return [...byId.values()];
}

function findGridPlacement(
  ctx: Context,
  shipId: string,
  actorId: string,
  container: NonNullable<ReturnType<Db["inventoryContainer"]["id"]["find"]>>,
  item: { id: string; definitionId: string; quantity?: number },
  carriedByActor: boolean,
): { x: number; y: number; rotated: boolean } {
  const existing = itemsInContainer(ctx, container.id, actorId).filter(
    (r) => r.id !== item.id,
  );
  const spec = resolveItemGridSpec(ctx, shipId, item);
  const itemMass = spec.massKg * (item.quantity ?? 1);

  let containerMassKg = 0;
  const occupied = existing.map((other) => {
    const oSpec = resolveItemGridSpec(ctx, shipId, other);
    containerMassKg += oSpec.massKg * (other.quantity ?? 1);
    const w = other.rotated ? oSpec.height : oSpec.width;
    const h = other.rotated ? oSpec.width : oSpec.height;
    return { x: other.x, y: other.y, w, h };
  });

  if (containerMassKg + itemMass > container.maxMassKg + 1e-8)
    fail("Target container payload mass limit exceeded");

  if (carriedByActor) {
    let carriedMass = itemMass;
    for (const other of ctx.db.inventoryItem.by_character.filter(actorId)) {
      if (other.id === item.id) continue;
      if (
        other.equipmentSlot ||
        (other.containerId &&
          isContainerCarriedByActor(ctx, actorId, other.containerId))
      ) {
        const oSpec = resolveItemGridSpec(ctx, shipId, other);
        carriedMass += oSpec.massKg * (other.quantity ?? 1);
      }
    }
    for (const c of ctx.db.inventoryContainer.by_character.filter(actorId)) {
      if (
        c.kind === "liquid" &&
        c.parentItemId &&
        isContainerCarriedByActor(ctx, actorId, c.id)
      ) {
        carriedMass +=
          c.amountLitres * (LIQUID_DENSITY_KG_PER_LITRE[c.liquidType] ?? 0);
      }
    }
    if (carriedMass > carryLimitOf(ctx.db, actorId) + 1e-8)
      fail("Character carry mass limit exceeded");
  }

  for (const rotated of [false, true]) {
    const w = rotated ? spec.height : spec.width;
    const h = rotated ? spec.width : spec.height;
    for (let y = 0; y <= container.height - h; y++) {
      for (let x = 0; x <= container.width - w; x++) {
        const overlaps = occupied.some(
          (o) => x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y,
        );
        if (!overlaps) return { x, y, rotated };
      }
    }
  }
  fail("Target container has no free grid space for component");
}

function recordMountLifecycle(
  ctx: Context,
  ref: Parameters<typeof recordLifecycleEvent>[1],
  cause: Parameters<typeof recordLifecycleEvent>[3],
  payload: Parameters<typeof recordLifecycleEvent>[4],
) {
  if (!ctx.db.objectLifecycle) return;
  recordLifecycleEvent(ctx, ref, "object.updated", cause, payload);
}

/**
 * Authoritative reducer: install or reconfigure an empty mount frame on an owned ship deck.
 */
export function installMountFrame(
  ctx: Context,
  args: {
    shipId: string;
    mountId: string;
    deckId: string;
    frameKind: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const mountId = assertPure(() => assertValidMountId(args.mountId));
  const deckId = assertPure(() => assertValidMountDeckId(args.deckId));
  const frameKind = assertPure(() => assertValidMountFrameKind(args.frameKind));
  const operationId = assertPure(() =>
    assertValidMountOperationId(args.operationId),
  );
  if (args.expectedRevision < 0n) fail("Invalid expected revision");

  const { actor } = requireAuthorizedShipActor(ctx, args.shipId);
  checkDeckOnShip(ctx, args.shipId, deckId);

  const canonicalRequest = stableStringify({
    op: "installMountFrame",
    shipId: args.shipId,
    mountId,
    deckId,
    frameKind,
    expectedRevision: args.expectedRevision.toString(),
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const key = assertPure(() => mountSlotKey(args.shipId, mountId));
  const existing = ctx.db.shipMountSlot.key.find(key);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let nextRevision: bigint;

  if (existing) {
    if (existing.revision !== args.expectedRevision)
      fail("Mount slot revision conflict");
    if (existing.socketedItemId)
      fail("Unsocket the installed component before changing mount frame");
    nextRevision = existing.revision + 1n;
    ctx.db.shipMountSlot.key.update({
      ...existing,
      deckId,
      frameKind,
      revision: nextRevision,
    });
  } else {
    if (args.expectedRevision !== 0n) fail("Mount slot revision conflict");
    // An empty frame stands in for the part of the ship's plan, so it would take that part away.
    const instance = ctx.db.constructionInstance?.id.find(args.shipId);
    const plan = instance && prefabBindingOf(instance)?.doc;
    if (plan?.mounts.some((mount) => mount.id === mountId))
      fail("A part of the ship already stands here");
    const count = [...ctx.db.shipMountSlot.by_ship.filter(args.shipId)].length;
    if (count >= SHIP_MOUNT_LIMITS.maxSlotsPerShip)
      fail("Ship mount slot capacity reached");
    nextRevision = 1n;
    ctx.db.shipMountSlot.insert({
      key,
      shipId: args.shipId,
      mountId,
      deckId,
      frameKind,
      socketedItemId: "",
      componentDefinitionId: "",
      installedMicros: now,
      revision: nextRevision,
    });
  }

  writeReceipt(ctx, actor.id, op.key, canonicalRequest, nextRevision);

  if (ctx.db.constructionFlightBinding) markShipFlightDirty(ctx, args.shipId);
  if (ctx.db.shipSystemsDirty) markShipSystemsDirty(ctx, args.shipId, "refit");

  recordMountLifecycle(
    ctx,
    {
      objectId: key,
      objectKind: "component",
      definitionRef: frameKind,
      frameId: args.shipId,
      ownerId: args.shipId,
    },
    { causationId: `mount:${actor.id}:${operationId}`, actorId: actor.id },
    {
      action: "mount.frame_installed",
      shipId: args.shipId,
      mountId,
      deckId,
      frameKind,
      revision: nextRevision.toString(),
    },
  );
}

/**
 * Authoritative reducer: socket a physical inventory item into an empty ship mount frame,
 * preserving the item's exact UUID on `ship_mount_slot.socketedItemId`.
 */
export function socketShipComponent(
  ctx: Context,
  args: {
    shipId: string;
    mountId: string;
    itemId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const mountId = assertPure(() => assertValidMountId(args.mountId));
  const operationId = assertPure(() =>
    assertValidMountOperationId(args.operationId),
  );
  if (!args.itemId || !ITEM_ID_RE.test(args.itemId)) fail("Invalid item ID");
  if (args.expectedRevision < 0n) fail("Invalid expected revision");

  const { actor } = requireAuthorizedShipActor(ctx, args.shipId);

  const canonicalRequest = stableStringify({
    op: "socketShipComponent",
    shipId: args.shipId,
    mountId,
    itemId: args.itemId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const key = assertPure(() => mountSlotKey(args.shipId, mountId));
  const slot = ctx.db.shipMountSlot.key.find(key);
  if (!slot) fail("Mount frame not installed");
  if (slot.revision !== args.expectedRevision)
    fail("Mount slot revision conflict");
  if (slot.socketedItemId) fail("Mount slot already holds a component");

  const item = ctx.db.inventoryItem.id.find(args.itemId);
  if (!item) fail("Inventory item unavailable");
  if ([...ctx.db.shipMountSlot.by_item.filter(item.id)].length > 0)
    fail("Item is already socketed in a ship mount");
  if (item.equipmentSlot) fail("Unequip item before socketing into a mount");
  if ((item.quantity ?? 1) !== 1)
    fail("Split stacked items before socketing into a mount");
  if (hasChildContainer(ctx, actor.id, args.shipId, item.id))
    fail("Container or reservoir items cannot be socketed into a mount");
  if (!item.containerId)
    fail("Item must be in a reachable inventory container to socket");

  const { container, scope } = resolveOwnedReachableContainer(
    ctx,
    actor.id,
    args.shipId,
    item.containerId,
  );

  const catalog = catalogForShip(ctx, args.shipId);
  const compat = validateComponentForMountFrame(
    slot.frameKind,
    item.definitionId,
    catalog,
  );
  if (!compat.ok || !compat.componentDefinitionId)
    fail(compat.reason ?? "Item is incompatible with mount frame");

  // Side guns (#1056) must sit on whole tiles and have free barrel clearance in the ship design.
  if (compat.frame?.kind.startsWith("hull.gun.")) {
    const instance = ctx.db.constructionInstance?.id.find(args.shipId);
    const binding = instance ? prefabBindingOf(instance) : undefined;
    if (binding) {
      const baseMount = binding.doc.mounts.find((m) => m.id === mountId);
      if (baseMount) {
        const issues = validateMount(
          binding.doc,
          { ...baseMount, component: compat.componentDefinitionId! },
          prefabComponentCatalogFor(binding.catalog),
        );
        const sideIssue = issues.find(
          (issue) =>
            issue.code === "mount.face-grid" || issue.code === "mount.barrels",
        );
        if (sideIssue) fail(sideIssue.message);
      }
    }
  }

  // Detach physical item from its container while preserving its exact UUID row.
  const previousContainerId = item.containerId;
  const previousCharacterId = item.characterId;
  ctx.db.inventoryItem.id.update({
    ...item,
    characterId: "",
    containerId: "",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
  });

  if (ctx.db.inventoryItemMembership?.itemId.find(item.id)) {
    ctx.db.inventoryItemMembership.itemId.delete(item.id);
  }
  if (ctx.db.inventoryHotbar?.by_character) {
    for (const h of ctx.db.inventoryHotbar.by_character.filter(actor.id)) {
      if (h.itemId === item.id) {
        ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
      }
    }
  }
  if (scope) {
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: scope.revision + 1n,
    });
  }
  if (previousCharacterId === actor.id && ctx.db.inventoryState) {
    const invState = ctx.db.inventoryState.characterId.find(actor.id);
    if (invState) {
      ctx.db.inventoryState.characterId.update({
        ...invState,
        revision: invState.revision + 1n,
      });
    }
  }

  const nextRevision = slot.revision + 1n;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.shipMountSlot.key.update({
    ...slot,
    socketedItemId: item.id,
    componentDefinitionId: compat.componentDefinitionId,
    installedMicros: now,
    revision: nextRevision,
  });
  const lost = ctx.db.shipComponentDamage?.id.find(
    args.shipId + "|mount:" + mountId,
  );
  if (lost?.state === "detached") {
    repairMount(ctx, lost, Infinity, true);
    forgetShed(ctx.db, args.shipId, lost.objectId);
  }
  if (ctx.db.instanceInventoryBinding && ammoBoxes(ctx.db, args.shipId).size) {
    markEmpty(ctx.db, slot.key);
    settleAmmoStores(ctx, args.shipId, { gone: [mountId] });
  }

  writeReceipt(ctx, actor.id, op.key, canonicalRequest, nextRevision);

  if (ctx.db.constructionFlightBinding) markShipFlightDirty(ctx, args.shipId);
  if (ctx.db.shipSystemsDirty) markShipSystemsDirty(ctx, args.shipId, "refit");

  recordMountLifecycle(
    ctx,
    {
      objectId: item.id,
      objectKind: "item",
      definitionRef: item.definitionId,
      frameId: args.shipId,
      ownerId: args.shipId,
    },
    { causationId: `mount:${actor.id}:${operationId}`, actorId: actor.id },
    {
      action: "mount.socketed",
      shipId: args.shipId,
      mountId,
      slotKey: slot.key,
      frameKind: slot.frameKind,
      itemId: item.id,
      componentDefinitionId: compat.componentDefinitionId,
      fromContainerId: previousContainerId,
      fromContainerName: container.name,
      revision: nextRevision.toString(),
    },
  );
}

/**
 * Authoritative reducer: unsocket a mounted component back into a valid reachable container,
 * preserving its exact physical `inventory_item` UUID.
 */
export function unsocketShipComponent(
  ctx: Context,
  args: {
    shipId: string;
    mountId: string;
    targetContainerId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const mountId = assertPure(() => assertValidMountId(args.mountId));
  const operationId = assertPure(() =>
    assertValidMountOperationId(args.operationId),
  );
  if (!args.targetContainerId || !ITEM_ID_RE.test(args.targetContainerId))
    fail("Target container ID required");
  if (args.expectedRevision < 0n) fail("Invalid expected revision");

  const { actor } = requireAuthorizedShipActor(ctx, args.shipId);

  const canonicalRequest = stableStringify({
    op: "unsocketShipComponent",
    shipId: args.shipId,
    mountId,
    targetContainerId: args.targetContainerId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const key = assertPure(() => mountSlotKey(args.shipId, mountId));
  const slot = ctx.db.shipMountSlot.key.find(key);
  if (!slot) fail("Mount frame not installed");
  if (slot.revision !== args.expectedRevision)
    fail("Mount slot revision conflict");
  if (!slot.socketedItemId) fail("Mount slot has no socketed component");

  const item = ctx.db.inventoryItem.id.find(slot.socketedItemId);
  if (!item) fail("Socketed inventory item record missing");

  const { container, scope, carriedByActor } = resolveOwnedReachableContainer(
    ctx,
    actor.id,
    args.shipId,
    args.targetContainerId,
  );

  const placement = findGridPlacement(
    ctx,
    args.shipId,
    actor.id,
    container,
    item,
    carriedByActor,
  );

  const destIsInstance = scope?.rootKind === "instance";
  const destCharacterId = destIsInstance
    ? ""
    : container.characterId || actor.id;
  const destRootContainerId = scope?.rootContainerId ?? container.id;
  const destRootCharacterId = destIsInstance ? "" : destCharacterId;

  // Restore exact same physical item UUID into target container.
  ctx.db.inventoryItem.id.update({
    ...item,
    characterId: destCharacterId,
    containerId: container.id,
    equipmentSlot: "",
    x: placement.x,
    y: placement.y,
    rotated: placement.rotated,
  });

  if (ctx.db.inventoryItemMembership) {
    const oldMem = ctx.db.inventoryItemMembership.itemId.find(item.id);
    const memRow = {
      itemId: item.id,
      revision: (oldMem?.revision ?? 0n) + 1n,
      containerId: container.id,
      rootContainerId: destRootContainerId,
      rootCharacterId: destRootCharacterId,
    };
    if (oldMem) ctx.db.inventoryItemMembership.itemId.update(memRow);
    else ctx.db.inventoryItemMembership.insert(memRow);
  }
  if (scope) {
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: scope.revision + 1n,
    });
  }
  if (destCharacterId === actor.id && ctx.db.inventoryState) {
    const invState = ctx.db.inventoryState.characterId.find(actor.id);
    if (invState) {
      ctx.db.inventoryState.characterId.update({
        ...invState,
        revision: invState.revision + 1n,
      });
    }
  }

  const previousComponentId = slot.componentDefinitionId;
  const nextRevision = slot.revision + 1n;
  // Its rounds go into the crates of the ship, or it stays where it is.
  const boxes = ammoBoxes(ctx.db, args.shipId);
  const rounds: Record<string, number> = {};
  if (boxes.has(mountId))
    for (const r of roundsIn(ctx, args.shipId))
      if (r.mountId === mountId) rounds[r.definitionId] = r.quantity;
  if (Object.keys(rounds).length)
    returnMaterials(ctx, actor, args.shipId, "", rounds, noOrigins());
  ctx.db.shipMountSlot.key.update({
    ...slot,
    socketedItemId: "",
    componentDefinitionId: "",
    revision: nextRevision,
  });
  if (boxes.has(mountId))
    settleAmmoStores(ctx, args.shipId, { gone: [mountId] });

  writeReceipt(ctx, actor.id, op.key, canonicalRequest, nextRevision);

  if (ctx.db.constructionFlightBinding) markShipFlightDirty(ctx, args.shipId);
  if (ctx.db.shipSystemsDirty) markShipSystemsDirty(ctx, args.shipId, "refit");

  recordMountLifecycle(
    ctx,
    {
      objectId: item.id,
      objectKind: "item",
      definitionRef: item.definitionId,
      frameId: container.id,
      ownerId: destCharacterId || args.shipId,
    },
    { causationId: `mount:${actor.id}:${operationId}`, actorId: actor.id },
    {
      action: "mount.unsocketed",
      shipId: args.shipId,
      mountId,
      slotKey: slot.key,
      itemId: item.id,
      componentDefinitionId: previousComponentId,
      targetContainerId: container.id,
      x: placement.x,
      y: placement.y,
      rotated: placement.rotated,
      revision: nextRevision.toString(),
    },
  );
}
