import { furnitureName } from "@sidereal/content/furniture-names";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { requireGame } from "./auth";
import {
  FLOOR_GOODS_WAITING,
  floorGoodsBlockedOnFrame,
} from "./cargo-in-beam";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import {
  furnishingState,
  emptyFurnishingStorage,
} from "./ship-furnishings-tables";
import { operation, receipt } from "./construction";
import { constructionCollision } from "./construction-doors";
import { markShipFlightDirty } from "./construction-flight-dirty";
import {
  planCrateEdit,
  planFurnishingEdit,
  validateFurnishingPlacement,
  furnishingAccessPoint,
  type FurnishingEdit,
} from "@sidereal/sim/ship-furnishings";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { issueEmptySocketStorage } from "./ship-cargo-operator";
import { hasClearCargoApproachToFootprint } from "@sidereal/sim/cargo-containers";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import { readFurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import { prefabOrigin, readShipPrefab } from "@sidereal/content/ship-prefab";
import {
  assertWayfarerPrefabContract,
  isWayfarerGameplay,
  WAYFARER_STORAGE_OBJECTS,
} from "@sidereal/content/wayfarer-authored-gameplay";
import { furnishingRestriction } from "@sidereal/content/wayfarer-furnishings";
type Context = ReducerCtx<InferSchema<typeof world>>;
function fail(message: string): never {
  throw new SenderError(message);
}
/** Pure furnishing rules use plain Error for a rejected proposal. Only adapt
 * qualification calls; error subclasses (such as TypeError) and database writes
 * still fail normally instead of becoming editable placement rejections. */
function qualify<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof Error && error.constructor === Error)
      fail(error.message);
    throw error;
  }
}
export function editShipFurnishing(
  ctx: Context,
  args: FurnishingEdit & {
    instanceId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireGame(ctx);
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const instance = ctx.db.constructionInstance.id.find(args.instanceId);
  const visit = actor && ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !actor?.connected ||
    !instance ||
    !instance.owner.isEqual(ctx.sender) ||
    !visit ||
    visit.instanceId !== instance.id ||
    visit.deckId !== instance.spawnDeckId ||
    actor.shipId !== instance.id ||
    !ownedGameShipAccess(
      ctx,
      instance.id,
      visit.deckId,
      ctx.timestamp.microsSinceUnixEpoch,
    ).useObjects
  )
    fail("Stand aboard your admitted ship to edit furniture");
  const document = JSON.parse(instance.documentJson) as {
    prefab?: { document?: unknown; catalog?: string };
  };
  if (!document.prefab?.catalog)
    fail("Trusted authored furniture source required");
  const doc = readShipPrefab(document.prefab.document);
  if (isWayfarerGameplay(doc)) assertWayfarerPrefabContract(doc);
  const catalog = prefabComponentCatalogFor(document.prefab.catalog),
    state = furnishingState(ctx.db, instance.id);
  if (
    ![args.dx, args.dy, args.yaw].every(Number.isFinite) ||
    Math.abs(args.dx) > 32 ||
    Math.abs(args.dy) > 32 ||
    Math.abs(args.yaw) > Math.PI * 2 ||
    typeof args.snap !== "boolean" ||
    !["move", "delete", "snap", "open"].includes(args.action)
  )
    fail("Invalid furnishing edit");
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "ship-furnishing",
      sourceInstanceRevision: instance.revision.toString(),
      sourceBlueprintSha256: instance.blueprintSha256,
      ...args,
      expectedRevision: args.expectedRevision.toString(),
    },
    args.expectedRevision,
    state.revision,
  );
  // Receipt is checked before looking for a deleted object or reapplying the change.
  if (op.replay) return;
  // Canonical combat authority treats absent vitals as a fresh undamaged character.
  // Existing malformed/dead rows cannot use that implicit fresh state.
  const vitals = ctx.db.characterVitals.characterId.find(actor.id);
  if (
    (vitals &&
      (vitals.state !== "active" ||
        !Number.isFinite(vitals.health) ||
        !Number.isFinite(vitals.maxHealth) ||
        vitals.health <= 0 ||
        vitals.maxHealth <= 0 ||
        vitals.health > vitals.maxHealth)) ||
    ctx.db.couchSeat.characterId.find(actor.id) ||
    ctx.db.constructionPilotSeat.characterId.find(actor.id) ||
    ctx.db.evaBody.characterId.find(actor.id)
  )
    fail("A living standing crew member is required");
  const objects = prefabShipObjects(doc, catalog, state.overrides);
  const object = objects.find(
    (row) => row.sourceId === args.sourceObjectId && row.kind === "furniture",
  );
  const crate =
    (args.action === "move" || !isWayfarerGameplay(doc)) &&
    object?.designId === "cargo.standard.medium" &&
    (!isWayfarerGameplay(doc) ||
      args.sourceObjectId.startsWith("Cargo_crate_"));
  const restriction = furnishingRestriction(args.sourceObjectId);
  if (args.action !== "open" && !crate && restriction) fail(restriction);
  if (!isWayfarerGameplay(doc) && args.action !== "open" && !crate)
    fail("Only deck crates can be moved");
  if (!object) fail("This furniture has been deleted");
  if (
    args.action === "delete" &&
    object.designId === "cargo.standard.medium" &&
    objects.some(
      (o) =>
        o.designId === object.designId &&
        o.min[2] > object.min[2] + 0.001 &&
        Math.hypot(
          o.min[0] + o.max[0] - object.min[0] - object.max[0],
          o.min[1] + o.max[1] - object.min[1] - object.max[1],
        ) < 0.002,
    )
  )
    fail("Move the top crate first");
  const [ox, oy] = prefabOrigin(doc);
  const px = actor.localY + ox,
    py = -actor.localX + oy,
    dx = Math.max(object.min[0] - px, 0, px - object.max[0]),
    dy = Math.max(object.min[1] - py, 0, py - object.max[1]);
  if (Math.hypot(dx, dy) > 3) fail("Move within 3 m of this furniture");
  const before = constructionCollision(ctx, instance, visit.deckId);
  if (
    !canOccupyDeck(
      before,
      {
        shipId: instance.id,
        deckId: visit.deckId,
        position: [actor.localX, actor.localY],
      },
      0.3,
    )
  )
    fail("Stand on clear supported deck before editing");
  const keyFor = (s: { sourceId?: string; key: string }) =>
    (s.sourceId ?? s.key) === args.sourceObjectId;
  const currentSocket = prefabCargoSockets(
    doc,
    0,
    catalog,
    state.overrides,
  ).find(keyFor);
  if (crate || args.action === "open") {
    if (!currentSocket) fail("Select a storage socket");
    const ignored = objects
      .filter(
        (o) =>
          o.id === object.id ||
          // An arm goes over the bench that the tool case lies on, and what touches it.
          (object.min[2] > 0.3 &&
            [0, 1].every(
              (i) => o.min[i]! < object.max[i]! && object.min[i]! < o.max[i]!,
            )) ||
          (crate &&
            o.designId === object.designId &&
            Math.hypot(o.min[0] - object.min[0], o.min[1] - object.min[1]) <
              0.001),
      )
      .map((o) => "prefab-" + o.id);
    if (
      !hasClearCargoApproachToFootprint(
        before,
        [actor.localX, actor.localY],
        currentSocket.centreM,
        ignored,
      )
    )
      fail("Move to the clear side of the storage");
    if (args.action === "open") {
      if (Math.hypot(dx, dy) > SCOPED_INVENTORY_LIMITS.reachM)
        fail("Move within reach of storage");
      const id = issueEmptySocketStorage(
        ctx,
        instance.id,
        currentSocket.key,
        furnitureName(currentSocket.designId),
      )!;
      const access = ctx.db.inventoryContainerScope.containerId.find(id);
      if (
        !access ||
        access.instanceId !== instance.id ||
        access.deckId !== visit.deckId ||
        access.instanceRevision !== instance.revision ||
        access.lifecycle !== "active"
      )
        fail("Current storage binding required");
      const approach = currentSocket.approachesM
        .filter(
          ([x, y]) =>
            Math.hypot(x - actor.localX, y - actor.localY) <=
              SCOPED_INVENTORY_LIMITS.reachM &&
            canOccupyDeck(
              before,
              { shipId: instance.id, deckId: visit.deckId, position: [x, y] },
              0.3,
            ) &&
            hasClearCargoApproachToFootprint(
              before,
              [x, y],
              currentSocket.centreM,
              ignored,
            ) &&
            hasClearCargoApproachToFootprint(
              before,
              [actor.localX, actor.localY],
              [x, y],
            ),
        )
        .sort(
          ([x, y], [u, v]) =>
            Math.hypot(x - actor.localX, y - actor.localY) -
            Math.hypot(u - actor.localX, v - actor.localY),
        )[0];
      if (!approach) fail("No clear approach to this storage");
      if (access.accessX !== approach[0] || access.accessY !== approach[1])
        ctx.db.inventoryContainerScope.containerId.update({
          ...access,
          accessX: approach[0],
          accessY: approach[1],
          revision: access.revision + 1n,
        });
      receipt(ctx, op.key, op.request, id, state.revision);
      return;
    }
  }
  const overrides = qualify(() =>
    crate
      ? planCrateEdit(doc, catalog, state.overrides, args)
      : planFurnishingEdit(doc, state.overrides, args),
  );
  qualify(() => readFurnishingOverrides(JSON.stringify(overrides)));
  const seatId = `${instance.id}:seat:prefab:socket:${args.sourceObjectId}`,
    seatBinding = ctx.db.constructionInteractionBinding.objectId.find(seatId);
  if (
    args.action !== "snap" &&
    // A sofa has places of its own after the first, and a bed has two on its edge.
    (["", ":2", ":3", ":edge-1", ":edge-2"].some((place) =>
      ctx.db.couchSeat.objectId.find(seatId + place),
    ) ||
      seatBinding?.recoveryRequested)
  )
    fail("Stand from this occupied seat before moving or deleting it");
  const placedObjectId = `${instance.id}:${visit.deckId}:${currentSocket?.key ?? args.sourceObjectId}`,
    binding =
      ctx.db.instanceInventoryBinding.placedObjectId.find(placedObjectId);
  const root =
      binding && ctx.db.inventoryContainer.id.find(binding.containerId),
    scope =
      binding &&
      ctx.db.inventoryContainerScope.containerId.find(binding.containerId);
  if (
    binding &&
    (!root ||
      !scope ||
      binding.instanceId !== instance.id ||
      binding.deckId !== visit.deckId ||
      scope.lifecycle !== "active" ||
      scope.rootContainerId !== root.id ||
      scope.rootKind !== "instance" ||
      scope.instanceRevision !== instance.revision ||
      scope.placedObjectId !== binding.placedObjectId)
  )
    fail("Current qualified storage binding required");
  if (
    args.action === "delete" &&
    binding &&
    !emptyFurnishingStorage(ctx.db, binding.containerId)
  )
    fail(
      "Empty this storage, including nested items and liquids, before deleting it",
    );
  const after = constructionCollision(ctx, instance, visit.deckId, {
    revision: state.revision + 1n,
    overrides,
  });
  const crew = [...ctx.db.character.by_ship.filter(instance.id)]
    .filter(
      (a) =>
        ctx.db.constructionLocation.characterId.find(a.id)?.deckId ===
        visit.deckId,
    )
    .map((a) => [a.localX, a.localY] as [number, number]);
  if (crew.length > 128)
    fail("Furnishing edit crew validation budget exceeded");
  const newSockets = prefabCargoSockets(doc, 0, catalog, overrides);
  if (
    args.action !== "delete" &&
    floorGoodsBlockedOnFrame(ctx.db, instance.id, visit.deckId, after)
  )
    fail(FLOOR_GOODS_WAITING);
  if (args.action !== "snap")
    qualify(() =>
      validateFurnishingPlacement(
        args.sourceObjectId,
        overrides,
        after,
        crew,
        doc,
        crate ? catalog : undefined,
      ),
    );
  const socket = newSockets.find(keyFor);
  if (crate && socket) {
    const ignored = newSockets
      .filter(
        (s) =>
          s.designId === socket.designId &&
          Math.hypot(
            s.centreM[0] - socket.centreM[0],
            s.centreM[1] - socket.centreM[1],
          ) < 0.001,
      )
      .map((s) => "prefab-socket:" + (s.sourceId ?? s.key));
    if (
      Math.hypot(
        actor.localX - socket.centreM[0],
        actor.localY - socket.centreM[1],
      ) > 3.75 ||
      !hasClearCargoApproachToFootprint(
        after,
        [actor.localX, actor.localY],
        socket.centreM,
        ignored,
      )
    )
      fail("Keep the destination within clear reach");
  }
  let approach: [number, number] | undefined;
  if (binding && args.action !== "delete") {
    if (!socket) fail("Current furnishing storage socket required");
    approach = qualify(() => furnishingAccessPoint(after, socket.approachesM));
    if (!approach) fail("Current furnishing storage source approach required");
  }
  // Every qualification precedes these atomic writes. UUIDs and payload rows stay intact.
  const row = {
    shipId: instance.id,
    revision: state.revision + 1n,
    overridesJson: JSON.stringify(overrides),
  };
  if (ctx.db.shipFurnishingState.shipId.find(instance.id))
    ctx.db.shipFurnishingState.shipId.update(row);
  else ctx.db.shipFurnishingState.insert(row);
  if (root && scope && binding && args.action !== "snap") {
    if (args.action === "delete")
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        lifecycle: "retired",
        revision: scope.revision + 1n,
      });
    else {
      ctx.db.inventoryContainer.id.update({
        ...root,
        localX: socket!.centreM[0],
        localY: socket!.centreM[1],
      });
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        accessX: approach![0],
        accessY: approach![1],
        revision: scope.revision + 1n,
      });
    }
    markShipFlightDirty(ctx, instance.id);
  }
  if (seatBinding && args.action !== "snap") {
    const interaction = ctx.db.interactionObject.id.find(seatId);
    if (interaction)
      ctx.db.interactionObject.id.update({
        ...interaction,
        enabled: args.action !== "delete",
        revision: interaction.revision + 1n,
      });
  }
  receipt(
    ctx,
    op.key,
    op.request,
    `${instance.id}:furnishing:${args.sourceObjectId}`,
    row.revision,
  );
}
