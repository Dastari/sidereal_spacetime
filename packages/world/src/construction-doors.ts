import { openGaps } from "./surface-damage-tables";
import { headMarkOf, headMatches } from "./construction-instance-head";
import { withWindowSills } from "@sidereal/sim/surface-damage";
import { inSomeonesArms } from "./cargo-in-beam";
import { deckGeometryCache } from "./deck-geometry-cache";
import { activeCharacterFor } from "./active-character";
import { furnishingState } from "./ship-furnishings-tables";
import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import {
  prefabOrigin,
  sharedShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { cargoContainerCollision } from "@sidereal/sim/cargo-containers";
import { withLines } from "@sidereal/sim/factory-line-designs";
import {
  isQuantumTankSize,
  type QuantumTankSize,
} from "@sidereal/sim/jump-drive";
import { jumpDriveDeckObstacles } from "@sidereal/sim/jump-drive-place";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { factoryObstacles } from "./factory-floor-space";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { acceptedStationVisitorAccess } from "./construction-passenger-views";
import {
  isDoorVisible,
  resolveInteriorVisibility,
} from "./interior-visibility";
import { CONSTRUCTION_INSET_VISUAL_PIN } from "@sidereal/content/construction-inset-visuals";
import { planPinnedInsetBoundaries } from "@sidereal/sim/construction-inset-boundaries";
import { applyCargoCarrierCollision } from "@sidereal/sim/cargo-carrier-collision";
import { cargoCarriersOn } from "./construction-cargo-carriers";
import {
  requestNativeAirlockDoor,
  acceptedNativeAirlockCollision,
  ownNativeAirlocks,
} from "./construction-airlock";
import { compilePublishedNativeExternalAirlock } from "@sidereal/sim/construction-airlock-published";
import {
  validateNativePressureRoomDocument,
  nativePressureRoomCollision,
} from "@sidereal/sim/construction-pressure-document";
import { pinnedFamilyCollision } from "@sidereal/sim/construction-boundary-family";
import { prefabConstructionObstacles } from "@sidereal/sim/prefab-deck-objects";
import {
  SenderError,
  t,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import type { ConstructionDocument } from "@sidereal/content/construction";
import { planNativeBoundaries } from "@sidereal/sim/construction-boundaries";
import {
  compileDeckCollision,
  resolveDeckCollision,
  canReachOnDeck,
  type CompiledDeckCollision,
  type DeckCollisionFrame,
  type DeckObstacle,
} from "@sidereal/sim/construction-collision";
import {
  doorMotionStep,
  doorSweepOccupied,
  doorLeafObstacle,
  type HingedDoorFrame,
} from "@sidereal/sim/construction-door-motion";
import { transformPoint } from "@sidereal/content/ship-layout";
import { operation, receipt, requireGrant } from "./construction";
import { logicOpeningStates } from "./ship-logic";
import { shipPlan } from "./ship-parts-kept";
import { touchShipAtmosphere } from "./airlock-field";
import { wakeShipAir } from "./ship-rest";
import { remembers } from "./ship-place";
import { recordDoorChange } from "./lifecycle";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Explicit development review interaction constants, not inferred asset ratings. */
const REVIEW_DURATION_SECONDS = 1,
  REVIEW_REACH_METRES = 2.5,
  MAX_MOVING_DOORS = 256;
// Walking and nearby interactions use the same immutable plan. Keep its
// decoded origin with the static collision mesh, never the live door or cargo state.
type BaseCacheEntry = {
  source: string;
  blueprintId?: string;
  blueprintSha256?: string;
  base: CompiledDeckCollision;
  origin?: readonly [number, number];
  prefab?: {
    doc: ShipPrefabDocumentV1;
    catalog: PrefabComponentCatalog;
    deckOrder: number;
    jumpDrive: Partial<Record<QuantumTankSize, readonly DeckObstacle[]>>;
  };
  /** What is solid with the doors, crates and machines of `now`, as it was last asked for. */
  solid?: { now: string; frame: DeckCollisionFrame };
};
const baseCache = deckGeometryCache<BaseCacheEntry>((row) => row.source.length);
/** Drop cached deck collision (tests: fixtures mint the same instance ids for different ships). */
export function clearConstructionCollisionCache() {
  baseCache.clear();
}
export function installDoors(
  ctx: Context,
  instanceId: string,
  document: ConstructionDocument,
) {
  if (document.airlockRoom) return; // Exact two-door installation owns both frames.
  if (document.pressureRoom) {
    // Publication already validates the exact native room document. Its source
    // door is a full 2m module at this frame, not the narrower semantic aperture.
    validateNativePressureRoomDocument(document);
    const opening = document.layout.openings[0];
    ctx.db.constructionDoor.insert({
      id: opening.id,
      instanceId,
      deckId: opening.deckId,
      x: 2,
      y: 0,
      quarterTurns: 1,
      fraction: 0,
      targetOpen: false,
      blocked: false,
      moving: false,
      revision: 1n,
    });
    return;
  }
  if (
    !document.boundaryKit ||
    document.boundaryKit.revision === "r004" ||
    document.boundaryKit.id === CONSTRUCTION_INSET_VISUAL_PIN.id
  )
    return;
  for (const deck of document.layout.decks) {
    const plan = planNativeBoundaries(document.layout, deck.id, {
      floorTopUnits: 6,
    });
    for (const door of plan.doors)
      ctx.db.constructionDoor.insert({
        id: door.openingId,
        instanceId,
        deckId: deck.id,
        x: door.frameStartUnits[0] / 32,
        y: door.frameStartUnits[1] / 32,
        quarterTurns: door.quarterTurns,
        fraction: 0,
        targetOpen: false,
        blocked: false,
        moving: false,
        revision: 1n,
      });
  }
}
function safePrefabObstacles(
  document: {
    prefab?: unknown;
    layout?: { decks?: readonly { id: string; order: number }[] };
  },
  furnishings: FurnishingOverrides = {},
  deckId?: string,
) {
  try {
    return prefabConstructionObstacles(document, furnishings, deckId) ?? [];
  } catch {
    return [];
  }
}
function safePrefabOrigin(document: {
  prefab?: { document?: unknown; catalog?: unknown };
}): readonly [number, number] | undefined {
  if (!document.prefab?.document) return undefined;
  try {
    return prefabOrigin(
      sharedShipPrefab(
        document.prefab.document,
        String(document.prefab.catalog),
      ),
    );
  } catch {
    return undefined;
  }
}
function safePrefabJumpBinding(
  document: {
    prefab?: { document?: unknown; catalog?: unknown };
    layout?: { decks?: readonly { id: string; order: number }[] };
  },
  deckId: string,
) {
  if (!document.prefab?.document || !document.prefab.catalog) return undefined;
  try {
    const doc = sharedShipPrefab(
      document.prefab.document,
      String(document.prefab.catalog),
    );
    const catalog = prefabComponentCatalogFor(String(document.prefab.catalog));
    const deckOrder =
      document.layout?.decks?.find((d) => d.id === deckId)?.order ?? 0;
    return {
      doc,
      catalog,
      deckOrder,
      jumpDrive: {} as Partial<
        Record<QuantumTankSize, readonly DeckObstacle[]>
      >,
    };
  } catch {
    return undefined;
  }
}
const originCache = deckGeometryCache<{
  source: string;
  revision?: bigint;
  blueprintId?: string;
  blueprintSha256?: string;
  partsMark?: bigint;
  origin?: readonly [number, number];
}>((row) => row.source.length);
/** Prefab origin of an instance's stored plan, or undefined. The plan is a large text that changes
 * only at a refit, and walking asks for it at every step, so it is read once per text. */
export function instancePrefabOrigin(instance: {
  id: string;
  revision?: bigint;
  documentJson: string;
  blueprintId?: string;
  blueprintSha256?: string;
}) {
  let cached = originCache.get(instance.id);
  const headMatched =
    !!cached &&
    instance.revision !== undefined &&
    cached.revision === instance.revision &&
    headMatches(cached, instance);
  const sourceMatched =
    !headMatched && !!cached && cached.source === instance.documentJson;
  if (sourceMatched) cached!.partsMark = headMarkOf(instance);
  if (!headMatched && !sourceMatched) {
    const source = instance.documentJson;
    let origin: readonly [number, number] | undefined;
    try {
      origin = safePrefabOrigin(JSON.parse(source));
    } catch {
      origin = undefined;
    }
    cached = {
      source,
      revision: instance.revision,
      blueprintId: instance.blueprintId,
      blueprintSha256: instance.blueprintSha256,
      partsMark: headMarkOf(instance),
      origin,
    };
    originCache.set(instance.id, cached);
  }
  return cached!.origin;
}

export function shipCargoContainerCollision(
  ctx: Pick<ReadContext, "db">,
  instanceId: string,
  deckId: string,
  prefabOriginM: readonly [number, number] | undefined,
  frame: DeckCollisionFrame,
) {
  return cargoContainerCollision(
    frame,
    shipCratesOn(ctx, instanceId, deckId),
    prefabOriginM,
  );
}
const shipCratesOn = (
  ctx: Pick<ReadContext, "db">,
  instanceId: string,
  deckId: string,
) =>
  [...(ctx.db.shipCargoContainer?.by_ship.filter(instanceId) ?? [])].filter(
    (c) => c.deckId === deckId && !inSomeonesArms(ctx.db, c.id),
  );

/**
 * Doorway, airlock, and docking opening threshold segments on a deck (even while open),
 * used to prevent cargo containers from being placed across active transit apertures.
 */
export function constructionProtectedOpenings(
  instance: { id: string; documentJson: string },
  deckId: string,
  /** Open doorways without a leaf as well. */
  passages = false,
): readonly {
  id: string;
  a: [number, number];
  b: [number, number];
  halfWidthM: number;
}[] {
  const document = JSON.parse(instance.documentJson) as ConstructionDocument;
  if (document.airlockRoom) return [];
  try {
    const base = compileDeckCollision(document.layout, deckId, {
      shipId: instance.id,
      perimeterHalfWidthM: 0,
      partitionHalfWidthM: 0,
    });
    return base.openings
      .filter((o) => passages || o.kind === "door" || o.kind === "airlock")
      .map((o) => ({
        id: `opening:${o.id}`,
        a: [o.a[0], o.a[1]] as [number, number],
        b: [o.b[0], o.b[1]] as [number, number],
        halfWidthM: Math.max(0.25, o.halfWidthM),
      }));
  } catch {
    return [];
  }
}

/** What is solid on a deck now. The same doors, crates and machines give the same object, so what is
 * worked out from it (where its walls are, which seats are free) counts until one of them changes (#616).
 * All of them are read each time, so a view still runs again when one changes. */
export function constructionCollision(
  ctx: Pick<ReadContext, "db">,
  instance: {
    id: string;
    revision: bigint;
    documentJson: string;
    blueprintId?: string;
    blueprintSha256?: string;
  },
  deckId: string,
  previewFurnishings?: { revision: bigint; overrides: FurnishingOverrides },
) {
  const furnishing = previewFurnishings ?? furnishingState(ctx.db, instance.id);
  const key =
    instance.id +
    ":" +
    instance.revision +
    ":" +
    deckId +
    ":" +
    furnishing.revision;
  let cached = previewFurnishings ? undefined : baseCache.get(key);
  const headMatched =
    !!cached &&
    remembers(ctx.db) &&
    !!instance.blueprintSha256 &&
    cached.blueprintId === instance.blueprintId &&
    cached.blueprintSha256 === instance.blueprintSha256;
  if (!headMatched && cached?.source !== instance.documentJson) {
    const document = JSON.parse(instance.documentJson) as ConstructionDocument;
    if (document.airlockRoom)
      return acceptedNativeAirlockCollision(
        ctx,
        instance,
        deckId,
        compilePublishedNativeExternalAirlock,
      );
    const width = document.boundaryKit?.revision === "r001" ? 0.0625 : 0;
    const base = compileDeckCollision(document.layout, deckId, {
      shipId: instance.id,
      perimeterHalfWidthM: width,
      partitionHalfWidthM: document.pressureRoom ? 0.0625 : width,
      obstacles:
        "prefab" in document && document.prefab
          ? // Trusted prefab ships: furniture and modules from the embedded grammar + catalog.
            // An unreadable binding (e.g. a retired catalog revision) must never abort the
            // world tick; walls, floors and doors still apply.
            safePrefabObstacles(document, furnishing.overrides, deckId)
          : document.boundaryKit?.id === CONSTRUCTION_INSET_VISUAL_PIN.id
            ? planPinnedInsetBoundaries(document, deckId).obstacles
            : document.pressureRoom
              ? nativePressureRoomCollision(document, deckId)
              : document.boundaryKit?.revision === "r004"
                ? pinnedFamilyCollision(document.layout, deckId)
                : [],
    });
    cached = {
      source: instance.documentJson,
      blueprintId: instance.blueprintId,
      blueprintSha256: instance.blueprintSha256,
      base,
      origin: safePrefabOrigin(document as { prefab?: { document?: unknown } }),
      prefab: safePrefabJumpBinding(
        document as {
          prefab?: { document?: unknown; catalog?: unknown };
          layout?: { decks?: readonly { id: string; order: number }[] };
        },
        deckId,
      ),
    };
    if (!previewFurnishings) baseCache.set(key, cached);
  }
  return resolveCollisionFromBase(ctx, instance.id, deckId, cached!);
}

/** Active-ship fast path: look up `baseCache` via the short `constructionFlightBinding`
 * row before decoding the full 56 KB `constructionInstance` document (#616). */
export function constructionCollisionForShip(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  deckId: string,
): DeckCollisionFrame | undefined {
  const flight = ctx.db.constructionFlightBinding?.shipId.find(shipId);
  if (flight?.lifecycle === "active") {
    const furnishing = furnishingState(ctx.db, shipId);
    const key =
      shipId +
      ":" +
      flight.instanceRevision +
      ":" +
      deckId +
      ":" +
      furnishing.revision;
    const cached = baseCache.get(key);
    if (cached) return resolveCollisionFromBase(ctx, shipId, deckId, cached);
  }
  const instance = shipPlan(ctx.db, shipId);
  return instance ? constructionCollision(ctx, instance, deckId) : undefined;
}

function resolveCollisionFromBase(
  ctx: Pick<ReadContext, "db">,
  instanceId: string,
  deckId: string,
  cached: BaseCacheEntry,
): DeckCollisionFrame {
  const { base, origin, prefab } = cached;
  const drive = prefab && ctx.db.shipJumpDrive?.shipId.find(instanceId),
    tank = drive?.installed ? drive.tankSize : undefined,
    crates = shipCratesOn(ctx, instanceId, deckId),
    lines = factoryObstacles(ctx, instanceId, deckId);
  const doors = [...ctx.db.constructionDoor.by_deck.filter(deckId)].filter(
    (d) => d.instanceId === instanceId,
  );
  const native = new Set(doors.map((d) => d.id));
  // Prefab ships: doors actuated by ship logic (wiki Systems/Ship Logic) are walls while closed.
  const logic = logicOpeningStates(
    ctx.db,
    instanceId,
    new Set(base.openings.map((o) => o.id).filter((id) => !native.has(id))),
  );
  const broken = openGaps(ctx.db, instanceId, deckId);
  const carriers = cargoCarriersOn(ctx, instanceId, deckId);
  // Crates on carriers are only in review ships: with them everything is worked out each time.
  const now = carriers.length
    ? ""
    : JSON.stringify([
        doors.map((d) => [d.id, d.x, d.y, d.quarterTurns, d.fraction]),
        logic.map((l) => l.passable),
        broken.map((g) => g.targetId),
        crates.map((c) => [
          c.id,
          c.sizeClass,
          c.x,
          c.y,
          c.quarterTurns,
          c.baseZM,
        ]),
        tank,
        lines.map((l) => [l.id, l.vertices, l.topM, l.runs]),
      ]);
  if (now && cached.solid?.now === now) return cached.solid.frame;
  const frame = withWindowSills(
    resolveDeckCollision(base, [
      ...doors.map((d) => ({ openingId: d.id, passable: d.fraction === 1 })),
      ...logic,
    ]),
    broken,
  );
  const obstacles = doors.map((d) =>
    doorLeafObstacle(
      { id: d.id, origin: [d.x, d.y], quarterTurns: d.quarterTurns },
      d.fraction,
    ),
  );
  // Leaf collision persists when the aperture becomes passable; it does not vanish at90°.
  const withCarriers = applyCargoCarrierCollision(
    {
      ...frame,
      obstacles: [...frame.obstacles, ...obstacles],
      segments: [
        ...frame.segments,
        ...obstacles.flatMap((o) =>
          o.vertices.map((a, i) => ({
            id: o.id + ":" + i,
            a,
            b: o.vertices[(i + 1) % o.vertices.length],
            halfWidthM: 0,
          })),
        ),
      ],
    },
    carriers,
  );
  const driveObstacles =
    prefab && tank !== undefined && isQuantumTankSize(tank)
      ? (prefab.jumpDrive[tank] ??= jumpDriveDeckObstacles(
          prefab.doc,
          prefab.catalog,
          tank,
          prefab.deckOrder,
        ))
      : [];
  const solid = withLines(
    cargoContainerCollision(withCarriers, crates, origin),
    driveObstacles.length ? [...lines, ...driveObstacles] : lines,
  );
  if (now) cached.solid = { now, frame: solid };
  return solid;
}
export function requestDoor(
  ctx: Context,
  args: {
    openingId: string;
    expectedVisitId: string;
    expectedRevision: bigint;
    open: boolean;
    operationId: string;
  },
) {
  if (
    requestNativeAirlockDoor(ctx, args, compilePublishedNativeExternalAirlock)
  )
    return;
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    visit = actor && ctx.db.constructionLocation.characterId.find(actor.id),
    door = ctx.db.constructionDoor.id.find(args.openingId);
  const instance = door && ctx.db.constructionInstance.id.find(door.instanceId);
  if (
    !actor?.connected ||
    !visit ||
    visit.visitId !== args.expectedVisitId ||
    !door ||
    visit.instanceId !== door.instanceId ||
    visit.deckId !== door.deckId ||
    actor.shipId !== door.instanceId ||
    !instance?.owner.isEqual(ctx.sender)
  )
    throw new SenderError(
      "Door requires a character in this owned instance and deck",
    );
  requireGrant(ctx, instance.workspaceId, "instance.spawn");
  const nativePressure = ctx.db.constructionNativePressure.id.find(instance.id);
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "construction-door",
      ...args,
      expectedRevision: args.expectedRevision.toString(),
    },
    args.expectedRevision,
    door.revision,
  );
  if (op.replay) return;
  const frame = constructionCollision(ctx, instance, door.deckId),
    local = transformPoint(
      [actor.localX - door.x, actor.localY - door.y],
      (4 - door.quarterTurns) % 4,
    );
  const handle = transformPoint(
    [1, local[1] < 0 ? -0.2 : 0.2],
    door.quarterTurns,
  );
  if (
    !canReachOnDeck(
      frame,
      {
        shipId: instance.id,
        deckId: door.deckId,
        position: [actor.localX, actor.localY],
      },
      {
        shipId: instance.id,
        deckId: door.deckId,
        position: [door.x + handle[0], door.y + handle[1]],
      },
      REVIEW_REACH_METRES,
    )
  )
    throw new SenderError("Move within reach on the same side of the door");
  if (
    !door.moving &&
    [...ctx.db.constructionDoor.by_moving.filter(true)].length >=
      MAX_MOVING_DOORS
  )
    throw new SenderError("Door motion budget occupied");
  const requested = {
    ...door,
    targetOpen: args.open,
    blocked: false,
    moving:
      door.fraction !== (args.open ? 1 : 0) ||
      (nativePressure?.doorId === door.id &&
        nativePressure.sealRetraction !== (args.open ? 1 : 0)),
    revision: door.revision + 1n,
  };
  ctx.db.constructionDoor.id.update(requested);
  if (requested.moving) {
    if (args.open) touchShipAtmosphere(ctx, door.instanceId);
    else wakeShipAir(ctx.db, door.instanceId);
  }
  recordDoorChange(ctx, door, requested, {
    causationId: `${actor.id}:${args.operationId}`,
    actorId: actor.id,
  });
  receipt(ctx, op.key, op.request, door.id, door.revision + 1n);
}
export function stepDoors(ctx: Context) {
  for (const door of ctx.db.constructionDoor.by_moving.filter(true)) {
    if (ctx.db.constructionAirlock.id.find(door.instanceId)) continue;
    // This controller cannot move a native pressure leaf through a deployed gasket.
    if (
      ctx.db.constructionNativePressure.id.find(door.instanceId)?.doorId ===
      door.id
    )
      continue;
    const bodies = [
      ...ctx.db.constructionLocation.by_instance.filter(door.instanceId),
    ]
      .filter((l) => l.deckId === door.deckId)
      .map((l) => ctx.db.character.id.find(l.characterId))
      .filter((a) => a?.shipId === door.instanceId)
      .map((a) => ({
        position: [a!.localX, a!.localY] as [number, number],
        radius: 0.3,
      }));
    const frame: HingedDoorFrame = {
      id: door.id,
      origin: [door.x, door.y],
      quarterTurns: door.quarterTurns,
    };
    const next = doorMotionStep(
      door,
      0.05,
      REVIEW_DURATION_SECONDS,
      doorSweepOccupied(frame, bodies),
    );
    if (next.fraction === door.fraction && next.blocked === door.blocked)
      continue;
    ctx.db.constructionDoor.id.update({
      ...door,
      ...next,
      moving: next.fraction !== (next.targetOpen ? 1 : 0),
      revision: door.revision + 1n,
    });
    if (next.fraction !== door.fraction) wakeShipAir(ctx.db, door.instanceId);
    recordDoorChange(ctx, door, next, {
      causationId: `door:${door.id}@${door.revision + 1n}`,
    });
  }
}
export const doorProjection = t.row("ConstructionDoorStatus", {
  id: t.string().primaryKey(),
  instanceId: t.string(),
  deckId: t.string(),
  fraction: t.f64(),
  targetOpen: t.bool(),
  blocked: t.bool(),
  moving: t.bool(),
  revision: t.u64(),
});
export function ownDoors(ctx: ReadContext) {
  const acceptedAirlocks = new Set(ownNativeAirlocks(ctx).map((a) => a.id));
  const instances = [
    ...ctx.db.constructionInstance.by_owner.filter(ctx.sender),
  ];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (actor && !instances.some((i) => i.id === actor.shipId)) {
    const i = ctx.db.constructionInstance.id.find(actor.shipId);
    if (
      i &&
      !i.owner.isEqual(ctx.sender) &&
      (acceptedPassengerAccess(ctx, actor.id).readInterior ||
        acceptedStationVisitorAccess(ctx, actor.id).readInterior)
    )
      instances.push(i);
  }
  const actorLocation =
    actor && ctx.db.constructionLocation?.characterId?.find(actor.id);
  return instances
    .filter(
      (i) =>
        !ctx.db.constructionAirlock.id.find(i.id) || acceptedAirlocks.has(i.id),
    )
    .flatMap((i) => {
      const doors = [...ctx.db.constructionDoor.by_instance.filter(i.id)];
      if (i.owner.isEqual(ctx.sender)) {
        return doors.map(
          ({
            id,
            instanceId,
            deckId,
            fraction,
            targetOpen,
            blocked,
            moving,
            revision,
          }) => ({
            id,
            instanceId,
            deckId,
            fraction,
            targetOpen,
            blocked,
            moving,
            revision,
          }),
        );
      }
      if (!actor || !actorLocation || actorLocation.instanceId !== i.id)
        return [];
      const deck = ctx.db.constructionDeck?.id?.find(actorLocation.deckId);
      if (!deck || deck.instanceId !== i.id) return [];
      const visibility = resolveInteriorVisibility(ctx, actor, i, deck);
      return doors
        .filter(
          (door) =>
            door.deckId === actorLocation.deckId &&
            isDoorVisible(visibility, i, deck, door),
        )
        .map(
          ({
            id,
            instanceId,
            deckId,
            fraction,
            targetOpen,
            blocked,
            moving,
            revision,
          }) => ({
            id,
            instanceId,
            deckId,
            fraction,
            targetOpen,
            blocked,
            moving,
            revision,
          }),
        );
    });
}
