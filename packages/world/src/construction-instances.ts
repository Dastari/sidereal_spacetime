import { clearSurfaceDamage } from "./surface-damage";
import { layoutOf } from "./factory-floor-space";
import { walksOf } from "@sidereal/sim/factory-overhead";
import type { StationRect } from "@sidereal/content/station-plan";
import { holdTread, gantryModel, onGantry } from "@sidereal/sim/gantry";
import { updatePart } from "./ship-parts-kept";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { saveCharacter, saveWalkStep, supportedBody } from "./character-place";
import { activeCharacterFor } from "./active-character";
import { furnishingState } from "./ship-furnishings-tables";
import { visitorShell } from "./visitor-ship";
import { openStations } from "./own-station";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import {
  acceptedStationVisitorAccess,
  stationVisitorPositionAllowed,
} from "./station-hosting";
import { insertInstance, saveInstance } from "./construction-instance-head";
import { recordSpawn } from "./lifecycle";
import {
  commitFlightCharacter,
  commitWalkingCharacter,
} from "./construction-flight-dirty";
import { installNativeAirlock } from "./construction-airlock";
import {
  bindNativeAirlockPlan,
  readNativeAirlockDocument,
} from "@sidereal/sim/construction-airlock-document";
import { compilePublishedNativeExternalAirlock } from "@sidereal/sim/construction-airlock-published";
import {
  ownedGameShipAccess,
  GAME_OWNED_TEMPLATE_NAMESPACE,
} from "./game-ship-access-authority";
import type { StepOver } from "./crew-stance";
import {
  createConstructionStandingSupport,
  shipServiceWalk,
} from "./construction-standing-support";
import { installNativePressure } from "./construction-native-pressure";
import {
  compilePublishedNativePressureRoom,
  NATIVE_PRESSURE_FLOW_POLICY,
} from "@sidereal/sim/construction-native-room-published";
import { validateNativePressureRoomDocument } from "@sidereal/sim/construction-pressure-document";
import { FLOOR_GOODS_WAITING, floorGoodsOnDeck } from "./cargo-in-beam";
import { installDoors, constructionCollision } from "./construction-doors";
import {
  SenderError,
  t,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import { planConstructionInstance } from "@sidereal/sim/construction-instance";
import { assertPrefabSizeClass } from "@sidereal/sim/prefab-size-class";
import {
  isPrefabConstruction,
  restorePrefabSourceIdentities,
} from "@sidereal/sim/prefab-construction";
import {
  requireGrant,
  operation,
  receipt,
  requireShipLivery,
} from "./construction";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Construction test instances are static until approved physical definitions exist.
 * No laboratory engines, inventory seed or Wayfarer geometry is implicitly installed. */
export function spawnBlueprint(
  ctx: Context,
  args: {
    blueprintId: string;
    expectedSha256: string;
    sourceDeckId: string;
    operationId: string;
  },
) {
  const blueprint = ctx.db.constructionBlueprint.id.find(args.blueprintId);
  if (!blueprint)
    throw new SenderError("Accessible published blueprint required");
  requireGrant(ctx, blueprint.workspaceId, "draft.read");
  requireGrant(ctx, blueprint.workspaceId, "instance.spawn");
  if (blueprint.sha256 !== args.expectedSha256)
    throw new SenderError("Blueprint SHA mismatch");
  requireShipLivery(ctx, blueprint.canonical);
  const op = operation(
    ctx,
    args.operationId,
    { kind: "spawn", ...args },
    blueprint.sourceRevision,
    blueprint.sourceRevision,
  );
  if (op.replay) return;
  if ([...ctx.db.constructionInstance.by_owner.filter(ctx.sender)].length >= 16)
    throw new SenderError("Construction test instance limit reached");
  const legacyNativeBoundaries =
    (JSON.parse(blueprint.canonical) as ConstructionDocument).boundaryKit
      ?.revision === "r001";
  let plan;
  try {
    const snapshot = compileConstruction(blueprint.canonical);
    plan = planConstructionInstance(
      snapshot,
      {
        blueprintRevisionId: blueprint.id,
        expectedBlueprintSha256: args.expectedSha256,
        sourceDeckId: args.sourceDeckId,
        bodyRadiusM: 0.3,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: legacyNativeBoundaries ? 0.0625 : 0,
        partitionHalfWidthM: legacyNativeBoundaries ? 0.0625 : 0,
        objectCollisionBindings: [],
      },
      () => ctx.newUuidV4().toString(),
    );
  } catch (e) {
    throw new SenderError(String(e));
  }
  // Zero-thickness nominal boundary blocking is a walking review contract only;
  // it is not evidence of wall physical strength, pressure sealing or damage support.
  insertInstance(ctx, {
    id: plan.instanceId,
    owner: ctx.sender,
    workspaceId: blueprint.workspaceId,
    blueprintId: blueprint.id,
    blueprintSha256: blueprint.sha256,
    name: plan.document.layout.name,
    revision: 1n,
    documentJson: JSON.stringify(plan.document),
    idMapJson: JSON.stringify(plan.mappings),
    spawnDeckId: plan.spawn.deckId,
    spawnX: plan.spawn.positionM[0],
    spawnY: plan.spawn.positionM[1],
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  const spawner = activeCharacterFor(ctx.db, ctx.sender)?.id;
  recordSpawn(
    ctx,
    {
      objectId: plan.instanceId,
      objectKind: "ship",
      definitionRef: blueprint.id,
      frameId: plan.instanceId,
    },
    {
      causationId: `spawn:${plan.instanceId}:${args.operationId}`,
      actorId: spawner,
    },
    {
      blueprintSha256: blueprint.sha256,
      decks: plan.document.layout.decks.length,
    },
  );
  for (const deck of plan.document.layout.decks) {
    const source = plan.mappings.decks.find((m) => m.instanceId === deck.id)!;
    ctx.db.constructionDeck.insert({
      id: deck.id,
      instanceId: plan.instanceId,
      sourceDeckId: source.sourceId,
      name: deck.name,
      elevation: deck.elevation / 32,
      ceiling: deck.ceiling / 32,
    });
  }
  installDoors(ctx, plan.instanceId, plan.document);
  if (plan.document.airlockRoom) {
    const native = bindNativeAirlockPlan(
      readNativeAirlockDocument(JSON.stringify(plan.document)),
      compilePublishedNativeExternalAirlock,
      plan.instanceId,
    );
    installNativeAirlock(
      ctx,
      plan.instanceId,
      native.installation,
      compilePublishedNativeExternalAirlock,
    );
  }
  if (plan.document.pressureRoom) {
    const ids = validateNativePressureRoomDocument(plan.document);
    const native = compilePublishedNativePressureRoom({
      instanceId: plan.instanceId,
      ...ids,
      apertureFraction: 0,
      sealRetraction: 0,
      flowPolicy: NATIVE_PRESSURE_FLOW_POLICY,
    });
    installNativePressure(
      ctx,
      {
        instanceId: plan.instanceId,
        deckId: ids.deckId,
        doorId: ids.openingId,
        actualParts: native.installation,
      },
      compilePublishedNativePressureRoom,
    );
  }
  receipt(ctx, op.key, op.request, plan.instanceId, 1n);
}
const validCaptureDraftId = (v: string) => /^[a-zA-Z0-9:_./-]{1,160}$/.test(v);

function stripInstanceToSourceDocument(instance: {
  id: string;
  documentJson: string;
  idMapJson: string;
}): ConstructionDocument {
  const parsed = JSON.parse(instance.documentJson) as ConstructionDocument & {
    prefab?: { identities?: unknown };
  };
  if (isPrefabConstruction(parsed)) {
    const identities = (parsed.prefab as { identities?: unknown }).identities;
    if (identities !== undefined)
      return restorePrefabSourceIdentities(parsed, identities);
    const stripped = JSON.parse(JSON.stringify(parsed)) as ConstructionDocument;
    stripped.layout.source = null;
    return stripped;
  }
  const mappings = JSON.parse(instance.idMapJson) as Record<
    string,
    { sourceId: string; instanceId: string }[]
  >;
  const back = new Map<string, string>();
  for (const list of Object.values(mappings))
    if (Array.isArray(list))
      for (const entry of list)
        if (entry?.instanceId && entry?.sourceId)
          back.set(entry.instanceId, entry.sourceId);
  const src = (id: string) => back.get(id) ?? id;
  const restored = JSON.parse(JSON.stringify(parsed)) as ConstructionDocument;
  const layout = restored.layout;
  layout.id =
    layout.source?.blueprintId && layout.id === instance.id
      ? `captured.${instance.id.slice(0, 12)}`
      : src(layout.id);
  layout.source = null;
  layout.playableDeckId = src(layout.playableDeckId);
  for (const deck of layout.decks) {
    deck.id = src(deck.id);
    for (const hole of deck.holes) hole.id = src(hole.id);
  }
  for (const entries of [
    layout.tiles,
    layout.fittings,
    layout.partitions,
    layout.openings,
    layout.rooms,
    layout.nodes,
    layout.routes,
  ])
    for (const entity of entries) {
      entity.id = src(entity.id);
      entity.deckId = src(entity.deckId);
    }
  for (const opening of layout.openings)
    opening.partitionId = src(opening.partitionId);
  for (const room of layout.rooms) {
    room.boundaryIds = room.boundaryIds.map(src);
    if (room.tileIds) room.tileIds = room.tileIds.map(src);
  }
  for (const route of layout.routes) {
    route.from = src(route.from);
    route.to = src(route.to);
  }
  for (const fitting of layout.fittings)
    if (fitting.container) fitting.container.contents = [];
  for (const part of layout.assembly?.parts ?? []) part.id = src(part.id);
  for (const floor of restored.floors) {
    floor.id = src(floor.id);
    floor.deckId = src(floor.deckId);
  }
  return restored;
}

/**
 * Capture a live or review construction instance into an immutable published blueprint.
 * Validates `instance.capture` + `blueprint.publish` grants, expected instance revision and
 * operationId, strips runtime/instance IDs and container contents, and re-compiles canonically.
 */
export function captureBlueprint(
  ctx: Context,
  args: {
    instanceId: string;
    workspaceId: string;
    draftId: string;
    expectedInstanceRevision: bigint;
    operationId: string;
  },
) {
  requireGrant(ctx, args.workspaceId, "instance.capture");
  requireGrant(ctx, args.workspaceId, "blueprint.publish");
  requireGrant(ctx, args.workspaceId, "draft.read");
  if (!validCaptureDraftId(args.draftId))
    throw new SenderError("Invalid draft ID");
  const instance = ctx.db.constructionInstance.id.find(args.instanceId);
  if (!instance || !instance.owner.isEqual(ctx.sender))
    throw new SenderError("Owned construction instance required");
  if (instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE)
    requireGrant(ctx, instance.workspaceId, "draft.read");
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "capture",
      ...args,
      expectedInstanceRevision: args.expectedInstanceRevision.toString(),
    },
    args.expectedInstanceRevision,
    instance.revision,
  );
  if (op.replay) return;
  if (
    [...ctx.db.constructionBlueprint.by_workspace.filter(args.workspaceId)]
      .length >= 256
  )
    throw new SenderError("Workspace publication limit reached");
  let snapshot;
  try {
    const sourceDoc = stripInstanceToSourceDocument(instance);
    snapshot = compileConstruction(JSON.stringify(sourceDoc));
    assertPrefabSizeClass(
      JSON.parse(snapshot.canonical),
      undefined,
      args.draftId,
    );
  } catch (e) {
    throw new SenderError(String(e));
  }
  const id = ctx.newUuidV4().toString();
  ctx.db.constructionBlueprint.insert({
    id,
    workspaceId: args.workspaceId,
    draftId: args.draftId,
    sourceRevision: instance.revision,
    canonical: snapshot.canonical,
    sha256: snapshot.sha256,
    readinessJson: JSON.stringify(snapshot.readiness),
    publishedBy: ctx.sender,
  });
  receipt(ctx, op.key, op.request, id, instance.revision);
}

/**
 * Atomic in-place refit of an owned construction review instance to a validated target blueprint.
 * Enforces `instance.refit`, exact target SHA, CAS instance revision, operationId idempotency,
 * fixed prefab size class, safety preconditions (unoccupied, nobody seated),
 * and preserves the instance ID and matching deck UUIDs while rebuilding decks and doors.
 */
export function refitInstance(
  ctx: Context,
  args: {
    instanceId: string;
    blueprintId: string;
    expectedBlueprintSha256: string;
    expectedInstanceRevision: bigint;
    sourceDeckId: string;
    operationId: string;
  },
) {
  const instance = ctx.db.constructionInstance.id.find(args.instanceId);
  if (!instance || !instance.owner.isEqual(ctx.sender))
    throw new SenderError("Owned construction instance required");
  if (instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE)
    throw new SenderError(
      "Live game ship refit requires dedicated shipyard bay authority",
    );
  requireGrant(ctx, instance.workspaceId, "instance.refit");
  const blueprint = ctx.db.constructionBlueprint.id.find(args.blueprintId);
  if (!blueprint)
    throw new SenderError("Accessible published blueprint required");
  requireGrant(ctx, blueprint.workspaceId, "draft.read");
  if (blueprint.sha256 !== args.expectedBlueprintSha256)
    throw new SenderError("Blueprint SHA mismatch");
  requireShipLivery(ctx, blueprint.canonical);
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "refit",
      ...args,
      expectedInstanceRevision: args.expectedInstanceRevision.toString(),
    },
    args.expectedInstanceRevision,
    instance.revision,
  );
  if (op.replay) return;

  // Fail closed when any unsafe runtime attachment or non-owner occupancy is present.
  const currentDoc = JSON.parse(instance.documentJson) as ConstructionDocument;
  if (currentDoc.airlockRoom || currentDoc.pressureRoom)
    throw new SenderError(
      "Cannot hot-refit native fixture rooms with active hardware bindings",
    );
  const visitors = [
    ...ctx.db.constructionLocation.by_instance.filter(instance.id),
  ];
  for (const loc of visitors) {
    const occupant = ctx.db.character.id.find(loc.characterId);
    if (!occupant || !occupant.owner.isEqual(ctx.sender))
      throw new SenderError("Cannot refit while another character is aboard");
    if (
      ctx.db.couchSeat.characterId.find(loc.characterId) ||
      ctx.db.constructionPilotSeat.characterId.find(loc.characterId) ||
      ctx.db.constructionFlightReview.characterId.find(loc.characterId)
    )
      throw new SenderError("Stand up before refitting instance");
  }
  if (
    [...ctx.db.constructionCargoAssembly.by_instance.filter(instance.id)].length
  )
    throw new SenderError("Unload cargo assembly before refitting instance");
  if (floorGoodsOnDeck(ctx.db, instance.id).length)
    throw new SenderError(FLOOR_GOODS_WAITING);

  const existingDecksBySource = new Map<string, string>();
  const existingDecks = [
    ...ctx.db.constructionDeck.by_instance.filter(instance.id),
  ];
  for (const d of existingDecks)
    existingDecksBySource.set(d.sourceDeckId, d.id);

  let plan;
  try {
    const snapshot = compileConstruction(blueprint.canonical);
    const targetDoc = JSON.parse(snapshot.canonical) as ConstructionDocument;
    if (targetDoc.airlockRoom || targetDoc.pressureRoom)
      throw Error("Refit target cannot install native fixture room bindings");
    assertPrefabSizeClass(targetDoc, currentDoc);
    const legacyNativeBoundaries = targetDoc.boundaryKit?.revision === "r001";
    const usedIds = new Set<string>();
    plan = planConstructionInstance(
      snapshot,
      {
        blueprintRevisionId: blueprint.id,
        expectedBlueprintSha256: args.expectedBlueprintSha256,
        sourceDeckId: args.sourceDeckId,
        bodyRadiusM: 0.3,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: legacyNativeBoundaries ? 0.0625 : 0,
        partitionHalfWidthM: legacyNativeBoundaries ? 0.0625 : 0,
        objectCollisionBindings: [],
      },
      (kind, sourceId) => {
        if (kind === "instance" && !usedIds.has(instance.id)) {
          usedIds.add(instance.id);
          return instance.id;
        }
        if (kind === "deck") {
          const kept = existingDecksBySource.get(sourceId);
          if (kept && !usedIds.has(kept)) {
            usedIds.add(kept);
            return kept;
          }
        }
        const fresh = ctx.newUuidV4().toString();
        usedIds.add(fresh);
        return fresh;
      },
    );
  } catch (e) {
    throw new SenderError(String(e));
  }

  const nextRevision = instance.revision + 1n;
  const nextInstance = {
    ...instance,
    blueprintId: blueprint.id,
    blueprintSha256: blueprint.sha256,
    name: plan.document.layout.name,
    revision: nextRevision,
    documentJson: JSON.stringify(plan.document),
    idMapJson: JSON.stringify(plan.mappings),
    spawnDeckId: plan.spawn.deckId,
    spawnX: plan.spawn.positionM[0],
    spawnY: plan.spawn.positionM[1],
  };
  clearSurfaceDamage(ctx.db, instance.id);
  saveInstance(ctx, nextInstance);
  if (ctx.db.shipSystemsState?.shipId.find(instance.id))
    markShipSystemsDirty(ctx, instance.id, "refit");
  // It belongs to the old revision, with which nobody may fly any more (construction-flight-resolver.ts).
  const flight = ctx.db.constructionFlightBinding?.shipId.find(instance.id);
  if (flight?.lifecycle === "active")
    updatePart(ctx.db, "constructionFlightBinding", {
      ...flight,
      lifecycle: "refitted",
    });

  // Sync decks atomically (keep stable deck UUIDs for matching source decks).
  const nextDeckIds = new Set<string>();
  for (const deck of plan.document.layout.decks) {
    nextDeckIds.add(deck.id);
    const source = plan.mappings.decks.find((m) => m.instanceId === deck.id)!;
    const row = {
      id: deck.id,
      instanceId: instance.id,
      sourceDeckId: source.sourceId,
      name: deck.name,
      elevation: deck.elevation / 32,
      ceiling: deck.ceiling / 32,
    };
    if (ctx.db.constructionDeck.id.find(deck.id))
      ctx.db.constructionDeck.id.update(row);
    else ctx.db.constructionDeck.insert(row);
  }
  for (const oldDeck of existingDecks)
    if (!nextDeckIds.has(oldDeck.id))
      ctx.db.constructionDeck.id.delete(oldDeck.id);

  // Rebuild doors for the updated geometry.
  for (const door of [
    ...ctx.db.constructionDoor.by_instance.filter(instance.id),
  ])
    ctx.db.constructionDoor.id.delete(door.id);
  installDoors(ctx, instance.id, plan.document);

  // Keep any visiting owner actor standing on valid geometry after the refit.
  for (const loc of visitors) {
    const actor = ctx.db.character.id.find(loc.characterId);
    if (!actor) continue;
    const deckKept = nextDeckIds.has(loc.deckId);
    let safeOnCurrent = false;
    if (deckKept) {
      const frame = constructionCollision(ctx, nextInstance, loc.deckId);
      safeOnCurrent = canOccupyDeck(
        frame,
        {
          shipId: instance.id,
          deckId: loc.deckId,
          position: [actor.localX, actor.localY],
        },
        0.3,
      );
    }
    if (!safeOnCurrent) {
      ctx.db.constructionLocation.characterId.update({
        ...loc,
        deckId: nextInstance.spawnDeckId,
        revision: loc.revision + 1n,
      });
      commitFlightCharacter(
        ctx,
        {
          ...actor,
          localX: nextInstance.spawnX,
          localY: nextInstance.spawnY,
          sprinting: false,
        },
        (row) => saveCharacter(ctx, row),
      );
      clearControls(ctx, actor.id);
    }
  }
  receipt(ctx, op.key, op.request, instance.id, nextRevision);
}
export const instanceProjection = t.row("ConstructionInstanceStatus", {
  id: t.string().primaryKey(),
  workspaceId: t.string(),
  blueprintId: t.string(),
  blueprintSha256: t.string(),
  name: t.string(),
  revision: t.u64(),
  documentJson: t.string(),
  spawnDeckId: t.string(),
  furnishingRevision: t.u64(),
  furnishingsJson: t.string(),
});
/** The owner of a station and whoever has a pass for it get its plan before they are there, so that its
 * rooms can be drawn as soon as they step through the lock. A guest gets the shell only: what stands in
 * the rooms comes when they see them. Somebody ashore or in EVA keeps the plan of their own ship for
 * the same reason, also after the page was loaded anew. */
function withOpenStations(ctx: ReadContext) {
  const readable = readableInstances(ctx),
    actor = ctx.db.ownStation && actorFor(ctx),
    ashore = actor && ctx.db.stationVisit?.characterId.find(actor.id),
    eva = actor && ctx.db.evaBody?.characterId.find(actor.id),
    ownReturnShipId =
      ashore?.returnShipId ??
      (eva ? actor.shipId || eva.exitShipId : undefined);
  if (ownReturnShipId && !readable.some(({ id }) => id === ownReturnShipId)) {
    const ship = ctx.db.constructionInstance.id.find(ownReturnShipId);
    if (ship?.owner.isEqual(ctx.sender)) readable.push(ship);
  }
  if (actor)
    for (const shipId of openStations(ctx, actor.id)) {
      const station = ctx.db.constructionInstance.id.find(shipId);
      if (
        station &&
        (station.owner.isEqual(ctx.sender) || visitorShell(station)) &&
        !readable.some(({ id }) => id === shipId)
      )
        readable.push(station);
    }
  return readable;
}
export function ownInstances(ctx: ReadContext) {
  return withOpenStations(ctx).map((instance) => {
    const {
        id,
        workspaceId,
        blueprintId,
        blueprintSha256,
        name,
        revision,
        documentJson,
        spawnDeckId,
      } = instance,
      row = {
        id,
        workspaceId,
        blueprintId,
        blueprintSha256,
        name,
        revision,
        documentJson,
        spawnDeckId,
      },
      shell = !instance.owner.isEqual(ctx.sender) && visitorShell(instance);
    if (shell) return { ...row, ...shell };
    const furnishings = furnishingState(ctx.db, id);
    return {
      ...row,
      furnishingRevision: furnishings.revision,
      furnishingsJson: furnishings.overridesJson,
    };
  });
}
export const deckProjection = t.row("ConstructionDeckStatus", {
  id: t.string().primaryKey(),
  instanceId: t.string(),
  sourceDeckId: t.string(),
  name: t.string(),
  elevation: t.f64(),
  ceiling: t.f64(),
});
export function ownDecks(ctx: ReadContext) {
  return readableInstances(ctx).flatMap((i) => [
    ...ctx.db.constructionDeck.by_instance.filter(i.id),
  ]);
}

import {
  canOccupyDeck,
  sweepDeckCircle,
  withoutPenetratedObstacles,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import type { ConstructionDocument } from "@sidereal/content/construction";
import {
  WALK_SPEED_MPS,
  SPRINT_SPEED_MPS,
  MAGLOCK_DECK_SPEED_MPS,
  FLOAT_DECK_SPEED_MPS,
} from "@sidereal/sim";
import { maglockBootsActive } from "@sidereal/sim/eva";
import { clearAim } from "./combat";
import { equippedBootsId, shipDeckGravityOn } from "./eva";
import { shipPlan } from "./ship-parts-kept";
const actorFor = (ctx: ReadContext) => activeCharacterFor(ctx.db, ctx.sender);
function clearControls(ctx: Context, characterId: string) {
  const input = ctx.db.input.characterId.find(characterId);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      dx: 0,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
      brake: false,
      updatedMicros: 0n,
    });
  clearAim(ctx, characterId);
}
export const locationProjection = t.row("ConstructionLocationStatus", {
  characterId: t.string().primaryKey(),
  visitId: t.string(),
  instanceId: t.string(),
  deckId: t.string(),
  revision: t.u64(),
  standingElevationM: t.f64(),
});
const standingSupport = createConstructionStandingSupport();
export function ownLocation(ctx: ReadContext) {
  const actor = actorFor(ctx),
    location = actor && ctx.db.constructionLocation.characterId.find(actor.id);
  if (!actor || !location) return [];
  const instance = ctx.db.constructionInstance.id.find(location.instanceId),
    deck = ctx.db.constructionDeck.id.find(location.deckId);
  if (!instance || !deck) return [];
  const passenger = !instance.owner.isEqual(ctx.sender);
  if (
    passenger &&
    !acceptedPassengerAccess(ctx, actor.id).readInterior &&
    !acceptedStationVisitorAccess(ctx, actor.id).readInterior
  )
    return [];
  if (
    instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE &&
    !passenger &&
    !ownedGameShipAccess(ctx, instance.id, deck.id).readInterior
  )
    return [];
  try {
    const standingElevationM = standingSupport({
      actor: supportedBody(actor, location.gantryVisit),
      location,
      instance,
      deck,
    });
    return [
      {
        characterId: location.characterId,
        visitId: location.visitId,
        instanceId: location.instanceId,
        deckId: location.deckId,
        revision: location.revision,
        standingElevationM,
      },
    ];
  } catch {
    // A mismatched visit, modified source or missing proof cannot fall back to
    // an invented support height or expose another instance's private geometry.
    return [];
  }
}
/** What does not change while one walk is cut into short steps: whether its walker may walk here, what is
 * solid, and whether their feet hold. Nothing else runs between those steps (#616). */
export interface WalkGround {
  on?: string;
  mayWalk?: boolean;
  onStation?: boolean;
  solid?: DeckCollisionFrame;
  walks?: ReturnType<typeof gantryModel>[];
  gravity?: boolean;
  maglocked?: boolean;
}
export function stepActor(
  ctx: Context,
  actor: NonNullable<ReturnType<typeof actorFor>>,
  command: { dx: number; dy: number; sprint: boolean },
  /** Server-derived walking time for this sweep; callers split longer intervals. */
  seconds = 0.05,
  /** World step whose power solve covers this time; a late step must not read as lost gravity. */
  poweredAt = ctx.timestamp,
  /** Asked instead of walking: a way over an obstacle. */
  over?: StepOver,
  /** The same object for all short steps of one walk. */
  ground: WalkGround = {},
) {
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (!location) return false;
  const instance = shipPlan(ctx.db, location.instanceId);
  if (!instance || actor.shipId !== instance.id) return true;
  // A retained review visit does not restore workspace interaction after revocation.
  const passenger = !instance.owner.isEqual(actor.owner);
  const on = `${location.visitId}/${location.revision}/${location.deckId}`;
  if (ground.on !== on) {
    for (const fact of Object.keys(ground) as (keyof WalkGround)[])
      delete ground[fact];
    ground.on = on;
  }
  const onStation = (ground.onStation ??= acceptedStationVisitorAccess(
    { ...ctx, sender: actor.owner },
    actor.id,
    ctx.timestamp.microsSinceUnixEpoch,
  ).walkDeck);
  const mayWalk = (ground.mayWalk ??= passenger
    ? acceptedPassengerAccess(
        { ...ctx, sender: actor.owner },
        actor.id,
        ctx.timestamp.microsSinceUnixEpoch,
      ).walkDeck || onStation
    : onStation ||
      (instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE &&
        ownedGameShipAccess(
          { ...ctx, sender: actor.owner },
          instance.id,
          location.deckId,
          ctx.timestamp.microsSinceUnixEpoch,
        ).walkDeck));
  if (!mayWalk) return true;
  const start = {
    shipId: instance.id,
    deckId: location.deckId,
    position: [actor.localX, actor.localY] as [number, number],
  };
  // A body already inside furniture (collision added after it stood there) may walk out of it.
  const base = (ground.solid ??= constructionCollision(
    ctx,
    instance,
    location.deckId,
  ));
  const walk = shipServiceWalk(instance);
  const raisedWalks = (ground.walks ??= [
    ...(ctx.db.factoryLine?.by_instance.filter(instance.id) ?? []),
  ].flatMap((line) => {
    if (line.deckId !== location.deckId) return [];
    const shift = ([l, b, r, t]: StationRect): StationRect => [
      l + line.x,
      b + line.y,
      r + line.x,
      t + line.y,
    ];
    return walksOf(layoutOf(line.layoutJson).layout).map((g) =>
      gantryModel({
        ...g,
        id: line.id + "#" + g.id,
        floors: g.floors.map(shift),
        stairs: g.stairs.map((s) => ({ ...s, rect: shift(s.rect) })),
      }),
    );
  }));
  const above =
    !!location.gantryVisit && location.gantryVisit === location.visitId;
  const current = raisedWalks.find(
    (g) =>
      location.gantryVisit ===
      location.visitId + "/walk/" + JSON.stringify(g.gantry),
  );
  const rails =
    current?.walk.segments ??
    (above
      ? (walk?.above ?? [])
      : [...(walk?.below ?? []), ...raisedWalks.flatMap((g) => g.ground)]);
  const frame = withoutPenetratedObstacles(
    rails.length
      ? {
          ...base,
          segments: current ? rails : [...base.segments, ...rails],
          ...((above || current) && { obstacles: [] }),
        }
      : base,
    start.position,
    0.3,
  );
  // Never abort the world tick on an unsupported start: the actor simply does not move.
  if (!canOccupyDeck(frame, start, 0.3)) return true;
  const gravity = (ground.gravity ??= shipDeckGravityOn(
    { db: ctx.db, timestamp: poweredAt },
    instance.id,
  ));
  const maglocked = (ground.maglocked ??=
    !gravity &&
    maglockBootsActive({
      aboard: true,
      boots: equippedBootsId(ctx, actor.id),
      gravity,
      enabled:
        ctx.db.evaSuit?.characterId.find(actor.id)?.maglockRequested ?? true,
    }));
  const speed = gravity
    ? command.sprint
      ? SPRINT_SPEED_MPS
      : WALK_SPEED_MPS
    : maglocked
      ? MAGLOCK_DECK_SPEED_MPS
      : FLOAT_DECK_SPEED_MPS;
  const norm = Math.max(1, Math.hypot(command.dx, command.dy)),
    distance = speed * seconds;
  // Going over something needs weight on the feet.
  const landing = over && gravity ? over(frame, start.position) : undefined;
  if (over && !landing) return true;
  let next = landing
    ? { position: [...landing] as [number, number] }
    : sweepDeckCircle(
        frame,
        start,
        [(command.dx / norm) * distance, (command.dy / norm) * distance],
        0.3,
      );
  if (
    onStation &&
    !stationVisitorPositionAllowed(
      ctx,
      actor.id,
      instance,
      location.deckId,
      next.position[0],
      next.position[1],
      actor.localX,
      actor.localY,
    )
  ) {
    // Allow sliding smoothly along a restricted room boundary on diagonal input.
    let slid: typeof next | undefined;
    if (command.dx !== 0 && command.dy !== 0) {
      for (const delta of [
        [(command.dx / norm) * distance, 0] as [number, number],
        [0, (command.dy / norm) * distance] as [number, number],
      ]) {
        const candidate = sweepDeckCircle(frame, start, delta, 0.3);
        if (
          (candidate.position[0] !== actor.localX ||
            candidate.position[1] !== actor.localY) &&
          stationVisitorPositionAllowed(
            ctx,
            actor.id,
            instance,
            location.deckId,
            candidate.position[0],
            candidate.position[1],
            actor.localX,
            actor.localY,
          )
        ) {
          slid = candidate;
          break;
        }
      }
    }
    if (!slid) return true;
    next = slid;
  }
  const moved =
    next.position[0] !== actor.localX || next.position[1] !== actor.localY;
  if ((walk || raisedWalks.length || location.gantryVisit) && moved) {
    const raised = walk && holdTread(...walk.plan(next.position), above) > 0;
    const onWalk = raisedWalks.find((g) =>
      onGantry(g, next.position[0], next.position[1], g === current),
    );
    const gantryVisit = onWalk
      ? location.visitId + "/walk/" + JSON.stringify(onWalk.gantry)
      : raised
        ? location.visitId
        : "";
    if (gantryVisit !== location.gantryVisit)
      ctx.db.constructionLocation.characterId.update({
        ...location,
        gantryVisit,
      });
  }
  const sprinting = gravity && command.sprint && moved;
  if (moved || actor.sprinting !== sprinting)
    commitWalkingCharacter(
      ctx,
      {
        ...actor,
        localX: next.position[0],
        localY: next.position[1],
        sprinting,
      },
      (row) => saveWalkStep(ctx, row),
    );
  return true;
}

/** View contexts have no clock; expiry is materialized by expireGrants. Reducers
 * still check the exact current timestamp before every use. */
export function readableInstances(ctx: ReadContext) {
  const workspaces = new Set(
    [...ctx.db.constructionGrant.by_principal.filter(ctx.sender)]
      .filter((g) => !g.revoked && g.capability === "draft.read")
      .map((g) => g.workspaceId),
  );
  const owned = [
    ...ctx.db.constructionInstance.by_owner.filter(ctx.sender),
  ].filter((instance) =>
    instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE
      ? ownedGameShipAccess(ctx, instance.id, instance.spawnDeckId).readInterior
      : workspaces.has(instance.workspaceId),
  );
  const a = actorFor(ctx);
  if (a && !owned.some((i) => i.id === a.shipId)) {
    const i = ctx.db.constructionInstance.id.find(a.shipId);
    if (
      i &&
      ((!i.owner.isEqual(ctx.sender) &&
        acceptedPassengerAccess(ctx, a.id).readInterior &&
        visitorShell(i)) ||
        acceptedStationVisitorAccess(ctx, a.id).readInterior)
    )
      owned.push(i);
  }
  return owned;
}
