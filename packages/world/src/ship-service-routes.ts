import { mayAboard } from "./ship-crew-access";
import { REPAIRS } from "@sidereal/content/industry-core";
/**
 * Server authority for persisted under-floor service routes & multi-deck feedthroughs,
 * including atomic validated graph commits, endpoint/deck-bounds validation, structural
 * voxel-breach damage protection, and rolling receipt pruning (issues #188, #279).
 *
 * - `commitShipServiceGraph`: atomically validates and replaces a ship's complete service
 *   routing graph under a monotonic ship-level graph revision CAS.
 * - `editShipServiceRoute`: creates, updates, or deletes an orthogonal under-floor service
 *   conduit on a ship deck, marking `ship_systems_dirty`.
 * - `editShipServiceFeedthrough`: creates, updates, or deletes a multi-deck riser between two
 *   distinct ship decks, marking `ship_systems_dirty`.
 * - `repairShipServiceRoute`: restores a severed route after structural breaches along the
 *   conduit have been repaired, marking `ship_systems_dirty`.
 * - `severRoutesAtWorldCell`: internal server authority hook invoked from `ship-voxel-damage.ts`
 *   whenever structural voxel damage intersects a persisted route segment or feedthrough.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";

import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import { canReadGame } from "./auth";
import { addOrigins, readOrigins, takeLot } from "./goods-origin";
import { consumePatchKits } from "./patch-kits";
import { prefabBindingOf, requireAlive } from "./combat-damage";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { takeMaterials, returnMaterials } from "./ship-build-queue";
import { berthClaimOf } from "./station-berths";
import { persistedMountSlotsOf } from "./ship-mounts";
import { bytesToHex } from "@noble/hashes/utils.js";
import { lastingSecret } from "./lasting-secret";
import { guestSight } from "./visitor-ship";
import { recordLifecycleEvent } from "./lifecycle";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import {
  costChange,
  lineEndsMeet,
  linesCost,
} from "@sidereal/sim/service-laying";
import {
  isVoxelBreached,
  metresToVoxel,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import {
  SHIP_SERVICE_ROUTE_LIMITS,
  assertFeedthroughWithinDeckBounds,
  assertRouteWithinDeckBounds,
  assertValidFeedthroughCoords,
  assertValidFeedthroughId,
  assertValidServiceDeckId,
  assertValidServiceNetworkKind,
  assertValidServiceNodeId,
  assertValidServiceOperationId,
  assertValidServiceRouteId,
  deriveDefaultPrefabServiceGraph,
  derivePrefabServiceEndpoints,
  feedthroughIntersectsCircle,
  isValidServiceNetworkKind,
  parseAndValidateRouteWaypoints,
  routeIntersectsCircle,
  serviceFeedthroughKey,
  serviceRouteKey,
  serviceRouteReceiptKey,
  validateServiceRouteNodeEndpoint,
  validateShipServiceGraph,
  type PersistedServiceFeedthroughInput,
  type PersistedServiceRouteInput,
  type PrefabServiceEndpoint,
  type RouteWaypoint2D,
  type ServiceDeckBounds,
  type ServiceFeedthroughDraftInput,
  type ServiceRouteDraftInput,
  type ServiceRouteNetworkKind,
} from "@sidereal/sim/ship-service-routes";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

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

/** Collect ship IDs owned by the principal or occupied as an accepted passenger. */
function readableRouteShipIds(ctx: ReadContext): Set<string> {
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

type Guest = NonNullable<ReturnType<typeof guestSight>>;
const onGuestDeck = (
  ctx: ReadContext,
  guest: Guest,
  shipId: string,
  deckId: string,
) => !!guest.deck && sameShipDeck(ctx.db, shipId, deckId, guest.deck.id);
/** Where a line was cut, if this guest sees that place. Then they may mend it. */
function seesCut(ctx: ReadContext, guest: Guest, shipId: string, json: string) {
  if (!json) return false;
  const { deckId, x, y } = JSON.parse(json) as {
    deckId: string;
    x: number;
    y: number;
  };
  return onGuestDeck(ctx, guest, shipId, deckId) && guest.point(x, y);
}

// Authored line ids often describe the equipment at both ends. A visible cut is
// enough to mend a line, but is not permission to learn those names.
function guestRoute(
  ctx: ReadContext,
  guest: Guest,
  r: NonNullable<
    ReturnType<ReadContext["db"]["shipServiceRoute"]["key"]["find"]>
  >,
) {
  const whole = guest.mount(r.fromNodeId) && guest.mount(r.toNodeId);
  if (
    !whole &&
    !(r.severed && seesCut(ctx, guest, r.shipId, r.severedByCellJson))
  )
    return;
  const bytes = lastingSecret(
    ctx.db,
    "visitor-repair",
    JSON.stringify([ctx.sender.toHexString(), r.key, String(r.revision)]),
  );
  if (bytes)
    return { whole, routeId: "cut-" + bytesToHex(bytes.subarray(0, 16)) };
}

/** Public filtered view (`own_ship_service_routes`): all lines for the owner and the crew. A guest
 * reads a line between two parts in sight, and of any other cut in sight only that it is there. */
export function ownShipServiceRoutes(ctx: ReadContext) {
  if (
    ctx.db.authSession &&
    ctx.db.retiredIdentity &&
    ctx.db.componentCatalogSnapshot &&
    !canReadGame(ctx)
  )
    return [];
  const rows = [];
  for (const shipId of readableRouteShipIds(ctx)) {
    let guest: ReturnType<typeof guestSight> | null = null;
    for (const r of ctx.db.shipServiceRoute.by_ship.filter(shipId)) {
      if (guest === null) guest = guestSight(ctx, shipId);
      const line = guest
        ? guestRoute(ctx, guest, r)
        : { whole: true, routeId: r.routeId };
      if (!line) continue;
      const { whole, routeId } = line;
      rows.push({
        key: guest ? serviceRouteKey(shipId, routeId) : r.key,
        shipId: r.shipId,
        routeId,
        deckId: r.deckId,
        networkKind: r.networkKind,
        fromNodeId: whole ? r.fromNodeId : "",
        toNodeId: whole ? r.toNodeId : "",
        waypointsJson: whole ? r.waypointsJson : "[]",
        severed: r.severed,
        severedByCellJson: r.severedByCellJson,
        revision: r.revision,
      });
    }
  }
  return rows;
}

/** Public filtered view (`own_ship_service_feedthroughs`): for a guest those in sight. */
export function ownShipServiceFeedthroughs(ctx: ReadContext) {
  if (
    ctx.db.authSession &&
    ctx.db.retiredIdentity &&
    ctx.db.componentCatalogSnapshot &&
    !canReadGame(ctx)
  )
    return [];
  const rows = [];
  for (const shipId of readableRouteShipIds(ctx)) {
    let guest: ReturnType<typeof guestSight> | null = null;
    for (const ft of ctx.db.shipServiceFeedthrough.by_ship.filter(shipId)) {
      if (guest === null) guest = guestSight(ctx, shipId);
      const g = guest;
      if (
        g &&
        !(
          g.point(ft.x, ft.y) &&
          [ft.fromDeckId, ft.toDeckId].some((id) =>
            onGuestDeck(ctx, g, shipId, id),
          )
        )
      )
        continue;
      rows.push({
        key: ft.key,
        shipId: ft.shipId,
        feedthroughId: ft.feedthroughId,
        fromDeckId: ft.fromDeckId,
        toDeckId: ft.toDeckId,
        x: ft.x,
        y: ft.y,
        networkKind: ft.networkKind,
        severed: ft.severed,
        revision: ft.revision,
      });
    }
  }
  return rows;
}

/** Public filtered view (`own_ship_service_graph_state`): what the lines cost is for the owner and
 * the crew. */
export function ownShipServiceGraphState(ctx: ReadContext) {
  if (
    ctx.db.authSession &&
    ctx.db.retiredIdentity &&
    ctx.db.componentCatalogSnapshot &&
    !canReadGame(ctx)
  )
    return [];
  if (!ctx.db.shipServiceGraphState) return [];
  const rows = [];
  for (const shipId of readableRouteShipIds(ctx)) {
    if (guestSight(ctx, shipId)) continue;
    const state = ctx.db.shipServiceGraphState.shipId.find(shipId);
    if (state) {
      rows.push({
        shipId: state.shipId,
        revision: state.revision,
        updatedMicros: state.updatedMicros,
        paidJson: state.paidJson,
      });
    }
  }
  return rows;
}

/** Read persisted service routes for a ship (for live ship-systems / ship-power allocation). */
export function persistedServiceRoutesOf(
  db: Partial<Pick<Db, "shipServiceRoute">>,
  shipId: string,
): PersistedServiceRouteInput[] {
  if (!db.shipServiceRoute) return [];
  const out: PersistedServiceRouteInput[] = [];
  for (const row of db.shipServiceRoute.by_ship.filter(shipId)) {
    if (out.length >= SHIP_SERVICE_ROUTE_LIMITS.maxRoutesPerShip) break;
    if (!isValidServiceNetworkKind(row.networkKind)) continue;
    let waypoints: RouteWaypoint2D[];
    try {
      waypoints = parseAndValidateRouteWaypoints(row.waypointsJson);
    } catch {
      continue;
    }
    out.push({
      routeId: row.routeId,
      deckId: row.deckId,
      networkKind: row.networkKind,
      fromNodeId: row.fromNodeId,
      toNodeId: row.toNodeId,
      waypoints,
      severed: row.severed,
    });
  }
  return out;
}

/** Read persisted service feedthroughs for a ship (for live ship-systems / ship-power allocation). */
export function persistedServiceFeedthroughsOf(
  db: Partial<Pick<Db, "shipServiceFeedthrough">>,
  shipId: string,
): PersistedServiceFeedthroughInput[] {
  if (!db.shipServiceFeedthrough) return [];
  const out: PersistedServiceFeedthroughInput[] = [];
  for (const row of db.shipServiceFeedthrough.by_ship.filter(shipId)) {
    if (out.length >= SHIP_SERVICE_ROUTE_LIMITS.maxFeedthroughsPerShip) break;
    if (!isValidServiceNetworkKind(row.networkKind)) continue;
    out.push({
      feedthroughId: row.feedthroughId,
      fromDeckId: row.fromDeckId,
      toDeckId: row.toDeckId,
      x: row.x,
      y: row.y,
      networkKind: row.networkKind,
      severed: row.severed,
    });
  }
  return out;
}

function currentGraphRevision(
  db: Partial<Pick<Db, "shipServiceGraphState">>,
  shipId: string,
): bigint {
  return db.shipServiceGraphState?.shipId.find(shipId)?.revision ?? 0n;
}

export function bumpShipServiceGraphState(
  ctx: Pick<Context, "db" | "timestamp">,
  shipId: string,
): bigint {
  const table = ctx.db.shipServiceGraphState;
  if (!table) return 0n;
  const prev = table.shipId.find(shipId);
  const nextRevision = (prev?.revision ?? 0n) + 1n;
  const updatedMicros = ctx.timestamp.microsSinceUnixEpoch;
  if (prev) {
    table.shipId.update({
      ...prev,
      revision: nextRevision,
      updatedMicros,
    });
  } else {
    table.insert({
      shipId,
      revision: nextRevision,
      updatedMicros,
      paidJson: "{}",
      craftedJson: "[]",
    });
  }
  return nextRevision;
}

function resolveDeckIndex(
  db: Partial<Pick<ReadContext["db"], "constructionDeck">>,
  shipId: string,
  deckId: string,
): number | undefined {
  const direct = /^deck-(\d+)$/.exec(deckId);
  if (direct) return Number(direct[1]);
  if (db.constructionDeck?.id) {
    const row = db.constructionDeck.id.find(deckId);
    if (row && (!row.instanceId || row.instanceId === shipId)) {
      const m = /^deck-(\d+)$/.exec(row.sourceDeckId);
      if (m) return Number(m[1]);
    }
  }
  if (db.constructionDeck?.by_instance) {
    for (const d of db.constructionDeck.by_instance.filter(shipId)) {
      if (d.id === deckId || d.sourceDeckId === deckId) {
        const m = /^deck-(\d+)$/.exec(d.sourceDeckId);
        if (m) return Number(m[1]);
      }
    }
  }
  return undefined;
}

function sameShipDeck(
  db: Partial<Pick<ReadContext["db"], "constructionDeck">>,
  shipId: string,
  a: string,
  b: string,
): boolean {
  if (a === b) return true;
  const ia = resolveDeckIndex(db, shipId, a);
  const ib = resolveDeckIndex(db, shipId, b);
  return ia !== undefined && ib !== undefined && ia === ib;
}

interface ShipServiceValidationContext {
  isPrefab: boolean;
  deckIds?: string[];
  deckBoundsByDeck?: Record<string, ServiceDeckBounds>;
  deckAliases: Record<string, string>;
  endpoints?: PrefabServiceEndpoint[];
  endpointsByNodeId?: Map<string, PrefabServiceEndpoint>;
}

function resolveShipServiceValidationContext(
  ctx: Pick<Context, "db">,
  shipId: string,
): ShipServiceValidationContext {
  const instance = ctx.db.constructionInstance?.id.find(shipId);
  const binding = instance ? prefabBindingOf(instance) : undefined;
  const constructionDecks = ctx.db.constructionDeck?.by_instance
    ? [...ctx.db.constructionDeck.by_instance.filter(shipId)]
    : [];

  const deckAliases: Record<string, string> = {};
  for (const d of constructionDecks) {
    const canonical = d.sourceDeckId || d.id;
    deckAliases[d.id] = canonical;
    deckAliases[canonical] = canonical;
  }

  if (!binding) {
    const deckIdSet = new Set<string>();
    for (const d of constructionDecks) {
      if (d.id) deckIdSet.add(d.id);
      if (d.sourceDeckId) deckIdSet.add(d.sourceDeckId);
    }
    return {
      isPrefab: false,
      deckIds: deckIdSet.size > 0 ? [...deckIdSet] : undefined,
      deckBoundsByDeck: undefined,
      deckAliases,
      endpoints: undefined,
      endpointsByNodeId: undefined,
    };
  }

  const mountSlots = persistedMountSlotsOf(ctx.db, shipId);
  const derived = assertPure(() =>
    derivePrefabServiceEndpoints(binding.doc, binding.catalog, mountSlots),
  );
  const deckIdSet = new Set<string>(derived.deckIds);
  const deckBoundsByDeck: Record<string, ServiceDeckBounds> = {
    ...derived.deckBoundsByDeck,
  };
  const fallbackBounds =
    derived.deckBoundsByDeck["deck-0"] ??
    Object.values(derived.deckBoundsByDeck)[0];

  for (const d of constructionDecks) {
    const canonical = d.sourceDeckId || d.id;
    if (d.id) deckIdSet.add(d.id);
    if (d.sourceDeckId) deckIdSet.add(d.sourceDeckId);
    const bounds = derived.deckBoundsByDeck[canonical] ?? fallbackBounds;
    if (bounds) {
      deckBoundsByDeck[canonical] = bounds;
      if (d.id) deckBoundsByDeck[d.id] = bounds;
    }
  }

  const endpointsByNodeId = new Map(
    derived.endpoints.map((ep) => [ep.nodeId, ep]),
  );

  return {
    isPrefab: true,
    deckIds: [...deckIdSet],
    deckBoundsByDeck,
    deckAliases,
    endpoints: derived.endpoints,
    endpointsByNodeId,
  };
}

interface ActiveBreachedVoxel {
  deckIndex: number;
  cx: number;
  cy: number;
}

function collectActiveBreachedVoxels(
  db: Partial<Pick<Db, "shipVoxelDamage">>,
  shipId: string,
): ActiveBreachedVoxel[] {
  if (!db.shipVoxelDamage?.by_ship) return [];
  const out: ActiveBreachedVoxel[] = [];
  for (const v of db.shipVoxelDamage.by_ship.filter(shipId)) {
    if (!isVoxelBreached(v.integrity)) continue;
    const [cx, cy] = voxelToMetresCenter(v);
    out.push({ deckIndex: v.deckIndex, cx, cy });
  }
  return out;
}

function routeCrossesBreach(
  db: Partial<Pick<Db, "constructionDeck">>,
  shipId: string,
  deckId: string,
  waypoints: readonly RouteWaypoint2D[],
  breaches: readonly ActiveBreachedVoxel[],
): boolean {
  if (breaches.length === 0) return false;
  const deckIdx = resolveDeckIndex(db, shipId, deckId);
  for (const b of breaches) {
    if (deckIdx !== undefined && b.deckIndex !== deckIdx) continue;
    if (routeIntersectsCircle(waypoints, b.cx, b.cy, 0)) return true;
  }
  return false;
}

function feedthroughCrossesBreach(
  db: Partial<Pick<Db, "constructionDeck">>,
  shipId: string,
  fromDeckId: string,
  toDeckId: string,
  x: number,
  y: number,
  breaches: readonly ActiveBreachedVoxel[],
): boolean {
  if (breaches.length === 0) return false;
  const fromIdx = resolveDeckIndex(db, shipId, fromDeckId);
  const toIdx = resolveDeckIndex(db, shipId, toDeckId);
  for (const b of breaches) {
    if (
      fromIdx !== undefined &&
      toIdx !== undefined &&
      b.deckIndex !== fromIdx &&
      b.deckIndex !== toIdx
    )
      continue;
    if (feedthroughIntersectsCircle(x, y, b.cx, b.cy, 0)) return true;
  }
  return false;
}

function requireRouteActor(
  ctx: Context,
  shipId: string,
  allowOccupantRepair = false,
) {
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
  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  const location = ctx.db.constructionLocation?.characterId.find(actor.id);
  const visit = ctx.db.constructionPassengerVisit?.characterId.find(actor.id);
  const occupiesShip =
    !eva &&
    (actor.shipId === shipId ||
      location?.instanceId === shipId ||
      visit?.shipId === shipId);

  if (allowOccupantRepair) {
    if (
      !ownsShip &&
      (!occupiesShip ||
        !mayAboard(
          ctx,
          actor.id,
          shipId,
          "repair",
          ctx.timestamp.microsSinceUnixEpoch,
        ))
    )
      fail("Ship ownership or occupancy required to repair service routes");
  } else {
    if (!ownsShip) fail("Ship ownership required to edit service routes");
    if (ctx.db.shipBuildQueue?.shipId.find(shipId))
      fail("Drones are at work on this ship. Lay lines when they are done");
  }
  return { actor, ship, instance, ownsShip };
}

function checkDeckExistsOnShip(ctx: Context, shipId: string, deckId: string) {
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
  const key = assertPure(() => serviceRouteReceiptKey(actorId, operationId));
  const prior = ctx.db.shipServiceRouteReceipt.key.find(key);
  if (prior) {
    if (prior.requestJson !== canonicalRequest)
      fail("Operation ID reused with different request");
    return { replay: true, key };
  }
  return { replay: false, key };
}

/**
 * Record an operation receipt with bounded rolling FIFO pruning so an actor is never
 * permanently locked out once `maxReceiptsPerActor` is reached.
 */
function recordReceipt(
  ctx: Context,
  actorId: string,
  key: string,
  canonicalRequest: string,
) {
  const existing = [...ctx.db.shipServiceRouteReceipt.by_actor.filter(actorId)];
  let maxSeq = 0n;
  for (const r of existing) {
    if (r.revision > maxSeq) maxSeq = r.revision;
  }
  if (existing.length >= SHIP_SERVICE_ROUTE_LIMITS.maxReceiptsPerActor) {
    existing.sort((a, b) =>
      a.revision < b.revision
        ? -1
        : a.revision > b.revision
          ? 1
          : order(a.key, b.key),
    );
    const pruneCount =
      existing.length - SHIP_SERVICE_ROUTE_LIMITS.maxReceiptsPerActor + 1;
    for (let i = 0; i < pruneCount; i++) {
      ctx.db.shipServiceRouteReceipt.key.delete(existing[i].key);
    }
  }
  ctx.db.shipServiceRouteReceipt.insert({
    key,
    actorId,
    requestJson: canonicalRequest,
    revision: maxSeq + 1n,
  });
}

export function dirtySystemsAndFlight(
  ctx: Pick<Context, "db" | "timestamp">,
  shipId: string,
  reason: "damage" | "refit",
) {
  if (ctx.db.shipSystemsDirty) markShipSystemsDirty(ctx, shipId, reason);
  if (ctx.db.constructionFlightBinding) {
    markShipFlightDirty(ctx as Context, shipId);
  }
}

/** Takes the material for lines that somebody laid, or gives back in full what lines cost that are
 * gone. Runs after the lines are written: a refusal undoes them. */
function settleLineMaterial(
  ctx: Context,
  { id }: { id: string },
  shipId: string,
) {
  const actor = ctx.db.character.id.find(id)!,
    state = ctx.db.shipServiceGraphState.shipId.find(shipId),
    instance = ctx.db.constructionInstance?.id.find(shipId),
    binding = instance && prefabBindingOf(instance);
  if (!state || !binding) return;
  const paid = JSON.parse(state.paidJson) as Record<string, number>,
    origins = readOrigins(state.craftedJson, paid);
  const cost = linesCost(
    {
      routes: persistedServiceRoutesOf(ctx.db, shipId),
      feedthroughs: persistedServiceFeedthroughsOf(ctx.db, shipId),
    },
    assertPure(() =>
      deriveDefaultPrefabServiceGraph(binding.doc, binding.catalog, {
        mountSlots: persistedMountSlotsOf(ctx.db, shipId),
      }),
    ),
  );
  const { takes, back } = costChange(paid, cost);
  if (!Object.keys(takes).length && !Object.keys(back).length) return;
  const claim = berthClaimOf(ctx.db, shipId),
    stationId = claim?.phase === "docked" ? claim.stationId : "";
  if (Object.keys(back).length)
    returnMaterials(
      ctx,
      actor,
      shipId,
      stationId,
      back,
      takeLot(paid, origins, back),
    );
  if (Object.keys(takes).length)
    addOrigins(origins, takeMaterials(ctx, actor, shipId, stationId, takes));
  ctx.db.shipServiceGraphState.shipId.update({
    ...state,
    paidJson: JSON.stringify(cost),
    craftedJson: JSON.stringify(origins),
  });
}

/** A new or changed line lies where it says: a hit there must be able to cut it. */
function checkLineEnds(
  { endpointsByNodeId }: ReturnType<typeof resolveShipServiceValidationContext>,
  feedthroughs: Iterable<{ feedthroughId: string; x: number; y: number }>,
  line: {
    fromNodeId: string;
    toNodeId: string;
    waypoints: readonly RouteWaypoint2D[];
  },
) {
  const risers = [...feedthroughs];
  const placeOf = (nodeId: string) => {
    const at =
      endpointsByNodeId?.get(nodeId) ||
      risers.find(
        ({ feedthroughId: id }) =>
          nodeId === `feedthrough:${id}` ||
          nodeId.startsWith(`feedthrough:${id}@`),
      );
    return at ? ([at.x, at.y] as RouteWaypoint2D) : undefined;
  };
  if (
    !lineEndsMeet(
      line.waypoints,
      placeOf(line.fromNodeId),
      placeOf(line.toNodeId),
    )
  )
    fail("Service conduit does not reach the machines it joins");
}

/**
 * Authoritative reducer: atomically validate and commit a ship's complete service routing graph
 * (routes + multi-deck feedthroughs) under monotonic ship-level CAS (`expectedGraphRevision`).
 */
export function commitShipServiceGraph(
  ctx: Context,
  args: {
    shipId: string;
    routesJson: string;
    feedthroughsJson: string;
    expectedGraphRevision: bigint;
    operationId: string;
  },
) {
  const operationId = assertPure(() =>
    assertValidServiceOperationId(args.operationId),
  );
  if (args.expectedGraphRevision < 0n) fail("Invalid expected graph revision");
  if (
    typeof args.routesJson !== "string" ||
    args.routesJson.length > SHIP_SERVICE_ROUTE_LIMITS.maxGraphRoutesJsonBytes
  )
    fail("Invalid routes JSON");
  if (
    typeof args.feedthroughsJson !== "string" ||
    args.feedthroughsJson.length >
      SHIP_SERVICE_ROUTE_LIMITS.maxGraphFeedthroughsJsonBytes
  )
    fail("Invalid feedthroughs JSON");

  const { actor } = requireRouteActor(ctx, args.shipId, false);

  let parsedRoutes: unknown;
  try {
    parsedRoutes = JSON.parse(args.routesJson);
  } catch {
    fail("Routes must be valid JSON");
  }
  let parsedFeedthroughs: unknown;
  try {
    parsedFeedthroughs = JSON.parse(args.feedthroughsJson);
  } catch {
    fail("Feedthroughs must be valid JSON");
  }
  if (!Array.isArray(parsedRoutes)) fail("Routes must be an array");
  if (!Array.isArray(parsedFeedthroughs)) fail("Feedthroughs must be an array");

  const validationCtx = resolveShipServiceValidationContext(ctx, args.shipId);
  const normalized = assertPure(() =>
    validateShipServiceGraph({
      routes: parsedRoutes as ServiceRouteDraftInput[],
      feedthroughs: parsedFeedthroughs as ServiceFeedthroughDraftInput[],
      deckIds: validationCtx.deckIds,
      deckBoundsByDeck: validationCtx.deckBoundsByDeck,
      deckAliases: validationCtx.deckAliases,
      endpoints: validationCtx.endpoints,
    }),
  );

  const canonicalRequest = stableStringify({
    op: "commitShipServiceGraph",
    shipId: args.shipId,
    expectedGraphRevision: args.expectedGraphRevision.toString(),
    routes: normalized.routes,
    feedthroughs: normalized.feedthroughs,
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const currentRev = currentGraphRevision(ctx.db, args.shipId);
  if (currentRev !== args.expectedGraphRevision)
    fail("Service graph revision conflict");

  // Snapshot current rows for atomic diff & severed-damage preservation checks.
  const existingRoutes = [
    ...ctx.db.shipServiceRoute.by_ship.filter(args.shipId),
  ];
  const existingFeedthroughs = [
    ...ctx.db.shipServiceFeedthrough.by_ship.filter(args.shipId),
  ];
  const existingRouteById = new Map(existingRoutes.map((r) => [r.routeId, r]));
  const existingFtById = new Map(
    existingFeedthroughs.map((ft) => [ft.feedthroughId, ft]),
  );
  const incomingRouteById = new Map(
    normalized.routes.map((r) => [r.routeId, r]),
  );
  const incomingFtById = new Map(
    normalized.feedthroughs.map((ft) => [ft.feedthroughId, ft]),
  );

  // Protect severed conduits: players cannot wipe or delete severed conduits via graph commit;
  // they may keep severed conduits unchanged while adding intact bypass routes around breaches.
  for (const prev of existingRoutes) {
    if (!prev.severed) continue;
    const inc = incomingRouteById.get(prev.routeId);
    if (
      !inc ||
      prev.deckId !== inc.deckId ||
      prev.networkKind !== inc.networkKind ||
      prev.fromNodeId !== inc.fromNodeId ||
      prev.toNodeId !== inc.toNodeId ||
      prev.waypointsJson !== JSON.stringify(inc.waypoints)
    ) {
      fail(
        "Cannot modify or remove a severed service conduit before repairing it",
      );
    }
  }
  for (const prev of existingFeedthroughs) {
    if (!prev.severed) continue;
    const inc = incomingFtById.get(prev.feedthroughId);
    if (
      !inc ||
      prev.fromDeckId !== inc.fromDeckId ||
      prev.toDeckId !== inc.toDeckId ||
      prev.x !== inc.x ||
      prev.y !== inc.y ||
      prev.networkKind !== inc.networkKind
    ) {
      fail(
        "Cannot modify or remove a severed service conduit before repairing it",
      );
    }
  }

  for (const inc of normalized.routes) {
    const prev = existingRouteById.get(inc.routeId);
    if (
      prev?.waypointsJson === JSON.stringify(inc.waypoints) &&
      prev.fromNodeId === inc.fromNodeId &&
      prev.toNodeId === inc.toNodeId
    )
      continue;
    checkLineEnds(validationCtx, normalized.feedthroughs, inc);
  }

  // Reject any new or modified conduit passing through active breached hull voxels.
  const breaches = collectActiveBreachedVoxels(ctx.db, args.shipId);
  if (breaches.length > 0) {
    for (const inc of normalized.routes) {
      const prev = existingRouteById.get(inc.routeId);
      const wpJson = JSON.stringify(inc.waypoints);
      const unchanged =
        !!prev &&
        prev.deckId === inc.deckId &&
        prev.networkKind === inc.networkKind &&
        prev.fromNodeId === inc.fromNodeId &&
        prev.toNodeId === inc.toNodeId &&
        prev.waypointsJson === wpJson;
      if (unchanged) continue;
      if (
        routeCrossesBreach(
          ctx.db,
          args.shipId,
          inc.deckId,
          inc.waypoints,
          breaches,
        )
      ) {
        fail(
          "Service conduit crosses breached hull structure; repair hull or route around the breach",
        );
      }
    }
    for (const inc of normalized.feedthroughs) {
      const prev = existingFtById.get(inc.feedthroughId);
      const unchanged =
        !!prev &&
        prev.fromDeckId === inc.fromDeckId &&
        prev.toDeckId === inc.toDeckId &&
        prev.x === inc.x &&
        prev.y === inc.y &&
        prev.networkKind === inc.networkKind;
      if (unchanged) continue;
      if (
        feedthroughCrossesBreach(
          ctx.db,
          args.shipId,
          inc.fromDeckId,
          inc.toDeckId,
          inc.x,
          inc.y,
          breaches,
        )
      ) {
        fail(
          "Service conduit crosses breached hull structure; repair hull or route around the breach",
        );
      }
    }
  }

  // Apply atomic graph replacement with strictly monotonic per-row revisions.
  for (const prev of existingRoutes) {
    if (!incomingRouteById.has(prev.routeId)) {
      ctx.db.shipServiceRoute.key.delete(prev.key);
    }
  }
  for (const inc of normalized.routes) {
    const key = assertPure(() => serviceRouteKey(args.shipId, inc.routeId));
    const wpJson = JSON.stringify(inc.waypoints);
    const prev = existingRouteById.get(inc.routeId);
    if (prev) {
      const unchanged =
        prev.deckId === inc.deckId &&
        prev.networkKind === inc.networkKind &&
        prev.fromNodeId === inc.fromNodeId &&
        prev.toNodeId === inc.toNodeId &&
        prev.waypointsJson === wpJson;
      if (unchanged) continue;
      ctx.db.shipServiceRoute.key.update({
        ...prev,
        deckId: inc.deckId,
        networkKind: inc.networkKind,
        fromNodeId: inc.fromNodeId,
        toNodeId: inc.toNodeId,
        waypointsJson: wpJson,
        severed: false,
        severedByCellJson: "",
        revision: prev.revision + 1n,
      });
    } else {
      ctx.db.shipServiceRoute.insert({
        key,
        shipId: args.shipId,
        routeId: inc.routeId,
        deckId: inc.deckId,
        networkKind: inc.networkKind,
        fromNodeId: inc.fromNodeId,
        toNodeId: inc.toNodeId,
        waypointsJson: wpJson,
        severed: false,
        severedByCellJson: "",
        revision: 1n,
      });
    }
  }

  for (const prev of existingFeedthroughs) {
    if (!incomingFtById.has(prev.feedthroughId)) {
      ctx.db.shipServiceFeedthrough.key.delete(prev.key);
    }
  }
  for (const inc of normalized.feedthroughs) {
    const key = assertPure(() =>
      serviceFeedthroughKey(args.shipId, inc.feedthroughId),
    );
    const prev = existingFtById.get(inc.feedthroughId);
    if (prev) {
      const unchanged =
        prev.fromDeckId === inc.fromDeckId &&
        prev.toDeckId === inc.toDeckId &&
        prev.x === inc.x &&
        prev.y === inc.y &&
        prev.networkKind === inc.networkKind;
      if (unchanged) continue;
      ctx.db.shipServiceFeedthrough.key.update({
        ...prev,
        fromDeckId: inc.fromDeckId,
        toDeckId: inc.toDeckId,
        x: inc.x,
        y: inc.y,
        networkKind: inc.networkKind,
        severed: false,
        revision: prev.revision + 1n,
      });
    } else {
      ctx.db.shipServiceFeedthrough.insert({
        key,
        shipId: args.shipId,
        feedthroughId: inc.feedthroughId,
        fromDeckId: inc.fromDeckId,
        toDeckId: inc.toDeckId,
        x: inc.x,
        y: inc.y,
        networkKind: inc.networkKind,
        severed: false,
        revision: 1n,
      });
    }
  }

  const nextGraphRevision = bumpShipServiceGraphState(ctx, args.shipId);
  settleLineMaterial(ctx, actor, args.shipId);
  recordReceipt(ctx, actor.id, op.key, canonicalRequest);
  dirtySystemsAndFlight(ctx, args.shipId, "refit");

  if (ctx.db.objectLifecycle) {
    recordLifecycleEvent(
      ctx,
      {
        objectId: `${args.shipId}/service-graph`,
        objectKind: "component",
        definitionRef: "service-graph",
        frameId: args.shipId,
        ownerId: args.shipId,
      },
      "object.updated",
      {
        causationId: `route-graph:${actor.id}:${operationId}`,
        actorId: actor.id,
      },
      {
        action: "service_graph.committed",
        shipId: args.shipId,
        routeCount: normalized.routes.length,
        feedthroughCount: normalized.feedthroughs.length,
        graphRevision: nextGraphRevision.toString(),
      },
    );
  }
}

/**
 * Authoritative reducer: create, update, or remove a persisted under-floor service route.
 */
export function editShipServiceRoute(
  ctx: Context,
  args: {
    shipId: string;
    routeId: string;
    deckId: string;
    networkKind: string;
    fromNodeId: string;
    toNodeId: string;
    waypointsJson: string;
    remove: boolean;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const routeId = assertPure(() => assertValidServiceRouteId(args.routeId));
  const operationId = assertPure(() =>
    assertValidServiceOperationId(args.operationId),
  );
  if (typeof args.remove !== "boolean") fail("Invalid remove flag");
  if (args.expectedRevision < 0n) fail("Invalid expected revision");

  const { actor } = requireRouteActor(ctx, args.shipId, false);
  const validationCtx = resolveShipServiceValidationContext(ctx, args.shipId);

  let deckId = "";
  let networkKind: ServiceRouteNetworkKind | "" = "";
  let fromNodeId = "";
  let toNodeId = "";
  let waypoints: RouteWaypoint2D[] = [];
  let canonicalWaypointsJson = "[]";
  if (!args.remove) {
    deckId = assertPure(() => assertValidServiceDeckId(args.deckId));
    networkKind = assertPure(() =>
      assertValidServiceNetworkKind(args.networkKind),
    );
    checkDeckExistsOnShip(ctx, args.shipId, deckId);
    if (validationCtx.deckIds && !validationCtx.deckIds.includes(deckId)) {
      fail(`Deck '${deckId}' does not exist on ship '${args.shipId}'`);
    }
    waypoints = assertPure(() =>
      parseAndValidateRouteWaypoints(args.waypointsJson),
    );
    const deckBounds =
      validationCtx.deckBoundsByDeck?.[deckId] ??
      validationCtx.deckBoundsByDeck?.[
        validationCtx.deckAliases[deckId] ?? deckId
      ];
    if (deckBounds) {
      assertPure(() =>
        assertRouteWithinDeckBounds(waypoints, deckBounds, deckId),
      );
    }
    if (validationCtx.endpointsByNodeId) {
      const feedthroughsById = new Map<
        string,
        {
          feedthroughId: string;
          fromDeckId: string;
          toDeckId: string;
          networkKind: ServiceRouteNetworkKind;
        }
      >();
      for (const ft of ctx.db.shipServiceFeedthrough.by_ship.filter(
        args.shipId,
      )) {
        if (isValidServiceNetworkKind(ft.networkKind)) {
          feedthroughsById.set(ft.feedthroughId, {
            feedthroughId: ft.feedthroughId,
            fromDeckId: ft.fromDeckId,
            toDeckId: ft.toDeckId,
            networkKind: ft.networkKind,
          });
        }
      }
      const canonicalDeckId = (d: string) => validationCtx.deckAliases[d] ?? d;
      const validKind = networkKind;
      fromNodeId = assertPure(() =>
        validateServiceRouteNodeEndpoint({
          nodeId: args.fromNodeId,
          deckId,
          networkKind: validKind,
          endpointsByNodeId: validationCtx.endpointsByNodeId!,
          feedthroughsById,
          canonicalDeckId,
        }),
      );
      toNodeId = assertPure(() =>
        validateServiceRouteNodeEndpoint({
          nodeId: args.toNodeId,
          deckId,
          networkKind: validKind,
          endpointsByNodeId: validationCtx.endpointsByNodeId!,
          feedthroughsById,
          canonicalDeckId,
        }),
      );
    } else {
      fromNodeId = assertPure(() => assertValidServiceNodeId(args.fromNodeId));
      toNodeId = assertPure(() => assertValidServiceNodeId(args.toNodeId));
    }
    if (fromNodeId === toNodeId)
      fail("Service route endpoints must be distinct");
    canonicalWaypointsJson = JSON.stringify(waypoints);
  }

  const canonicalRequest = stableStringify({
    op: "editShipServiceRoute",
    shipId: args.shipId,
    routeId,
    deckId,
    networkKind,
    fromNodeId,
    toNodeId,
    waypointsJson: canonicalWaypointsJson,
    remove: args.remove,
    expectedRevision: args.expectedRevision.toString(),
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const key = assertPure(() => serviceRouteKey(args.shipId, routeId));
  const existing = ctx.db.shipServiceRoute.key.find(key);

  if (existing?.severed) {
    fail("Repair severed service conduit before modifying or removing it");
  }

  if (!args.remove) {
    if (validationCtx.isPrefab && networkKind === "power") {
      const hasPowerRoute = [
        ...ctx.db.shipServiceRoute.by_ship.filter(args.shipId),
      ].some((r) => r.networkKind === "power");
      if (!hasPowerRoute) {
        fail(
          "Use commit_ship_service_graph to initialize a complete validated power routing graph before editing individual routes",
        );
      }
    }
    checkLineEnds(
      validationCtx,
      ctx.db.shipServiceFeedthrough.by_ship.filter(args.shipId),
      { fromNodeId, toNodeId, waypoints },
    );
    const breaches = collectActiveBreachedVoxels(ctx.db, args.shipId);
    if (routeCrossesBreach(ctx.db, args.shipId, deckId, waypoints, breaches)) {
      fail(
        "Service conduit crosses breached hull structure; repair hull or route around the breach",
      );
    }
  }

  let nextRevision: bigint;

  if (args.remove) {
    if (!existing) fail("Service route not found");
    if (existing.revision !== args.expectedRevision)
      fail("Service route revision conflict");
    nextRevision = existing.revision + 1n;
    ctx.db.shipServiceRoute.key.delete(key);
  } else if (existing) {
    if (existing.revision !== args.expectedRevision)
      fail("Service route revision conflict");
    nextRevision = existing.revision + 1n;
    ctx.db.shipServiceRoute.key.update({
      ...existing,
      deckId,
      networkKind,
      fromNodeId,
      toNodeId,
      waypointsJson: canonicalWaypointsJson,
      severed: false,
      severedByCellJson: "",
      revision: nextRevision,
    });
  } else {
    if (args.expectedRevision !== 0n) fail("Service route revision conflict");
    const count = [...ctx.db.shipServiceRoute.by_ship.filter(args.shipId)]
      .length;
    if (count >= SHIP_SERVICE_ROUTE_LIMITS.maxRoutesPerShip)
      fail("Ship service route capacity reached");
    nextRevision = 1n;
    ctx.db.shipServiceRoute.insert({
      key,
      shipId: args.shipId,
      routeId,
      deckId,
      networkKind,
      fromNodeId,
      toNodeId,
      waypointsJson: canonicalWaypointsJson,
      severed: false,
      severedByCellJson: "",
      revision: nextRevision,
    });
  }

  bumpShipServiceGraphState(ctx, args.shipId);
  settleLineMaterial(ctx, actor, args.shipId);
  recordReceipt(ctx, actor.id, op.key, canonicalRequest);
  dirtySystemsAndFlight(ctx, args.shipId, "refit");

  if (ctx.db.objectLifecycle) {
    recordLifecycleEvent(
      ctx,
      {
        objectId: key,
        objectKind: "component",
        definitionRef: args.remove
          ? "service-route"
          : `service-route:${networkKind}`,
        frameId: args.shipId,
        ownerId: args.shipId,
      },
      "object.updated",
      { causationId: `route:${actor.id}:${operationId}`, actorId: actor.id },
      {
        action: args.remove ? "service_route.removed" : "service_route.edited",
        shipId: args.shipId,
        routeId,
        deckId,
        networkKind,
        revision: nextRevision.toString(),
      },
    );
  }
}

/**
 * Authoritative reducer: create, update, or remove a multi-deck service feedthrough riser.
 */
export function editShipServiceFeedthrough(
  ctx: Context,
  args: {
    shipId: string;
    feedthroughId: string;
    fromDeckId: string;
    toDeckId: string;
    x: number;
    y: number;
    networkKind: string;
    remove: boolean;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const feedthroughId = assertPure(() =>
    assertValidFeedthroughId(args.feedthroughId),
  );
  const operationId = assertPure(() =>
    assertValidServiceOperationId(args.operationId),
  );
  if (typeof args.remove !== "boolean") fail("Invalid remove flag");
  if (args.expectedRevision < 0n) fail("Invalid expected revision");

  const { actor } = requireRouteActor(ctx, args.shipId, false);
  const validationCtx = resolveShipServiceValidationContext(ctx, args.shipId);

  let fromDeckId = "";
  let toDeckId = "";
  let coords: RouteWaypoint2D = [0, 0];
  let networkKind = "";
  if (!args.remove) {
    fromDeckId = assertPure(() => assertValidServiceDeckId(args.fromDeckId));
    toDeckId = assertPure(() => assertValidServiceDeckId(args.toDeckId));
    if (sameShipDeck(ctx.db, args.shipId, fromDeckId, toDeckId))
      fail("Feedthrough must connect two distinct decks");
    checkDeckExistsOnShip(ctx, args.shipId, fromDeckId);
    checkDeckExistsOnShip(ctx, args.shipId, toDeckId);
    if (validationCtx.deckIds && !validationCtx.deckIds.includes(fromDeckId))
      fail(`Deck '${fromDeckId}' does not exist on ship '${args.shipId}'`);
    if (validationCtx.deckIds && !validationCtx.deckIds.includes(toDeckId))
      fail(`Deck '${toDeckId}' does not exist on ship '${args.shipId}'`);
    coords = assertPure(() => assertValidFeedthroughCoords(args.x, args.y));
    const fromBounds =
      validationCtx.deckBoundsByDeck?.[fromDeckId] ??
      validationCtx.deckBoundsByDeck?.[
        validationCtx.deckAliases[fromDeckId] ?? fromDeckId
      ];
    if (fromBounds) {
      assertPure(() =>
        assertFeedthroughWithinDeckBounds(
          coords[0],
          coords[1],
          fromBounds,
          fromDeckId,
        ),
      );
    }
    const toBounds =
      validationCtx.deckBoundsByDeck?.[toDeckId] ??
      validationCtx.deckBoundsByDeck?.[
        validationCtx.deckAliases[toDeckId] ?? toDeckId
      ];
    if (toBounds) {
      assertPure(() =>
        assertFeedthroughWithinDeckBounds(
          coords[0],
          coords[1],
          toBounds,
          toDeckId,
        ),
      );
    }
    networkKind = assertPure(() =>
      assertValidServiceNetworkKind(args.networkKind),
    );
  }

  const canonicalRequest = stableStringify({
    op: "editShipServiceFeedthrough",
    shipId: args.shipId,
    feedthroughId,
    fromDeckId,
    toDeckId,
    x: coords[0],
    y: coords[1],
    networkKind,
    remove: args.remove,
    expectedRevision: args.expectedRevision.toString(),
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const key = assertPure(() =>
    serviceFeedthroughKey(args.shipId, feedthroughId),
  );
  const existing = ctx.db.shipServiceFeedthrough.key.find(key);

  if (existing?.severed) {
    fail("Repair severed service conduit before modifying or removing it");
  }

  if (!args.remove) {
    const breaches = collectActiveBreachedVoxels(ctx.db, args.shipId);
    if (
      feedthroughCrossesBreach(
        ctx.db,
        args.shipId,
        fromDeckId,
        toDeckId,
        coords[0],
        coords[1],
        breaches,
      )
    ) {
      fail(
        "Service conduit crosses breached hull structure; repair hull or route around the breach",
      );
    }
  }

  let nextRevision: bigint;

  if (args.remove) {
    if (!existing) fail("Service feedthrough not found");
    if (existing.revision !== args.expectedRevision)
      fail("Service feedthrough revision conflict");
    nextRevision = existing.revision + 1n;
    ctx.db.shipServiceFeedthrough.key.delete(key);
  } else if (existing) {
    if (existing.revision !== args.expectedRevision)
      fail("Service feedthrough revision conflict");
    nextRevision = existing.revision + 1n;
    ctx.db.shipServiceFeedthrough.key.update({
      ...existing,
      fromDeckId,
      toDeckId,
      x: coords[0],
      y: coords[1],
      networkKind,
      severed: false,
      revision: nextRevision,
    });
  } else {
    if (args.expectedRevision !== 0n)
      fail("Service feedthrough revision conflict");
    const count = [...ctx.db.shipServiceFeedthrough.by_ship.filter(args.shipId)]
      .length;
    if (count >= SHIP_SERVICE_ROUTE_LIMITS.maxFeedthroughsPerShip)
      fail("Ship service feedthrough capacity reached");
    nextRevision = 1n;
    ctx.db.shipServiceFeedthrough.insert({
      key,
      shipId: args.shipId,
      feedthroughId,
      fromDeckId,
      toDeckId,
      x: coords[0],
      y: coords[1],
      networkKind,
      severed: false,
      revision: nextRevision,
    });
  }

  bumpShipServiceGraphState(ctx, args.shipId);
  settleLineMaterial(ctx, actor, args.shipId);
  recordReceipt(ctx, actor.id, op.key, canonicalRequest);
  dirtySystemsAndFlight(ctx, args.shipId, "refit");
}

/**
 * Authoritative reducer: repair a severed service route once intersecting hull breaches are repaired.
 */
export function repairShipServiceRoute(
  ctx: Context,
  args: {
    shipId: string;
    routeId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const routeId = assertPure(() => assertValidServiceRouteId(args.routeId));
  const operationId = assertPure(() =>
    assertValidServiceOperationId(args.operationId),
  );
  if (args.expectedRevision < 0n) fail("Invalid expected revision");

  const { actor, ownsShip } = requireRouteActor(ctx, args.shipId, true);

  const canonicalRequest = stableStringify({
    op: "repairShipServiceRoute",
    shipId: args.shipId,
    routeId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const guest = ownsShip ? undefined : guestSight(ctx, args.shipId);
  const existing = guest
    ? [...ctx.db.shipServiceRoute.by_ship.filter(args.shipId)].find(
        (r) => guestRoute(ctx, guest, r)?.routeId === routeId,
      )
    : ctx.db.shipServiceRoute.key.find(
        assertPure(() => serviceRouteKey(args.shipId, routeId)),
      );
  if (!existing) fail("Service route not found");
  if (existing.revision !== args.expectedRevision)
    fail("Service route revision conflict");
  if (!existing.severed) fail("Service route is already intact");

  // Require structural hull breaches along this route on this deck to be repaired first.
  const breaches = collectActiveBreachedVoxels(ctx.db, args.shipId);
  if (breaches.length > 0) {
    let waypoints: RouteWaypoint2D[] = [];
    try {
      waypoints = parseAndValidateRouteWaypoints(existing.waypointsJson);
    } catch {
      waypoints = [];
    }
    if (
      routeCrossesBreach(
        ctx.db,
        args.shipId,
        existing.deckId,
        waypoints,
        breaches,
      )
    ) {
      fail(
        "Repair breached hull structure along this route before splicing the conduit",
      );
    }
  }

  consumePatchKits(ctx, {
    actor,
    count: REPAIRS.splice,
    reason: "service-route-repair",
    causationId: `route-repair:${args.shipId}:${routeId}@${ctx.timestamp.microsSinceUnixEpoch}`,
    shipId: args.shipId,
    deckId: existing.deckId,
    allowShipStock: ownsShip,
  });

  const nextRevision = existing.revision + 1n;
  ctx.db.shipServiceRoute.key.update({
    ...existing,
    severed: false,
    severedByCellJson: "",
    revision: nextRevision,
  });

  bumpShipServiceGraphState(ctx, args.shipId);
  recordReceipt(ctx, actor.id, op.key, canonicalRequest);
  dirtySystemsAndFlight(ctx, args.shipId, "refit");
}

export interface SeveredRoutesReport {
  severedRoutes: string[];
  severedFeedthroughs: string[];
}

/**
 * Internal server-authority hook called from `ship-voxel-damage.ts` whenever structural voxel
 * damage strikes a ship cell. Marks every intersecting persisted route and feedthrough on that
 * deck as `severed: true`, bumps `ship_service_graph_state`, and queues `ship_systems_dirty`.
 */
export function severRoutesAtWorldCell(
  ctx: Pick<Context, "db" | "timestamp">,
  shipId: string,
  deckId: string,
  x: number,
  y: number,
  radiusM: number,
): SeveredRoutesReport {
  const severedRoutes: string[] = [];
  const severedFeedthroughs: string[] = [];
  if (
    !shipId ||
    !deckId ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(radiusM) ||
    radiusM < 0
  )
    return { severedRoutes, severedFeedthroughs };

  const cellInfo = JSON.stringify({
    deckId,
    x: Math.round(x * 1e4) / 1e4 + 0,
    y: Math.round(y * 1e4) / 1e4 + 0,
    vx: metresToVoxel(x),
    vy: metresToVoxel(y),
    radiusM: Math.round(radiusM * 1e4) / 1e4 + 0,
  });

  if (ctx.db.shipServiceRoute?.by_ship) {
    for (const route of [...ctx.db.shipServiceRoute.by_ship.filter(shipId)]) {
      if (route.severed) continue;
      if (!sameShipDeck(ctx.db, shipId, route.deckId, deckId)) continue;
      let waypoints: RouteWaypoint2D[];
      try {
        waypoints = parseAndValidateRouteWaypoints(route.waypointsJson);
      } catch {
        continue;
      }
      if (!routeIntersectsCircle(waypoints, x, y, radiusM)) continue;
      ctx.db.shipServiceRoute.key.update({
        ...route,
        severed: true,
        severedByCellJson: cellInfo,
        revision: route.revision + 1n,
      });
      severedRoutes.push(route.routeId);
    }
  }

  if (ctx.db.shipServiceFeedthrough?.by_ship) {
    for (const ft of [
      ...ctx.db.shipServiceFeedthrough.by_ship.filter(shipId),
    ]) {
      if (ft.severed) continue;
      if (
        !sameShipDeck(ctx.db, shipId, ft.fromDeckId, deckId) &&
        !sameShipDeck(ctx.db, shipId, ft.toDeckId, deckId)
      )
        continue;
      if (!feedthroughIntersectsCircle(ft.x, ft.y, x, y, radiusM)) continue;
      ctx.db.shipServiceFeedthrough.key.update({
        ...ft,
        severed: true,
        revision: ft.revision + 1n,
      });
      severedFeedthroughs.push(ft.feedthroughId);
    }
  }

  if (severedRoutes.length > 0 || severedFeedthroughs.length > 0) {
    bumpShipServiceGraphState(ctx, shipId);
    dirtySystemsAndFlight(ctx, shipId, "damage");
  }
  return { severedRoutes, severedFeedthroughs };
}
