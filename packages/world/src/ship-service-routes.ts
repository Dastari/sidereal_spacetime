/**
 * Server authority for persisted under-floor service routes & multi-deck feedthroughs,
 * including structural voxel-breach route severing (issue #188).
 *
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
import { requireAlive } from "./combat-damage";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { recordLifecycleEvent } from "./lifecycle";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import {
  isVoxelBreached,
  metresToVoxel,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import {
  SHIP_SERVICE_ROUTE_LIMITS,
  assertValidFeedthroughCoords,
  assertValidFeedthroughId,
  assertValidServiceDeckId,
  assertValidServiceNetworkKind,
  assertValidServiceNodeId,
  assertValidServiceOperationId,
  assertValidServiceRouteId,
  feedthroughIntersectsCircle,
  isValidServiceNetworkKind,
  parseAndValidateRouteWaypoints,
  routeIntersectsCircle,
  serviceFeedthroughKey,
  serviceRouteKey,
  serviceRouteReceiptKey,
  type PersistedServiceFeedthroughInput,
  type PersistedServiceRouteInput,
  type RouteWaypoint2D,
} from "@sidereal/sim/ship-service-routes";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];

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

/** Public filtered view (`own_ship_service_routes`): scoped to owned/admitted ships. */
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
    for (const r of ctx.db.shipServiceRoute.by_ship.filter(shipId)) {
      rows.push({
        key: r.key,
        shipId: r.shipId,
        routeId: r.routeId,
        deckId: r.deckId,
        networkKind: r.networkKind,
        fromNodeId: r.fromNodeId,
        toNodeId: r.toNodeId,
        waypointsJson: r.waypointsJson,
        severed: r.severed,
        severedByCellJson: r.severedByCellJson,
        revision: r.revision,
      });
    }
  }
  return rows;
}

/** Public filtered view (`own_ship_service_feedthroughs`): scoped to owned/admitted ships. */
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
    for (const ft of ctx.db.shipServiceFeedthrough.by_ship.filter(shipId)) {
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

function resolveDeckIndex(
  db: Partial<Pick<Db, "constructionDeck">>,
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
  db: Partial<Pick<Db, "constructionDeck">>,
  shipId: string,
  a: string,
  b: string,
): boolean {
  if (a === b) return true;
  const ia = resolveDeckIndex(db, shipId, a);
  const ib = resolveDeckIndex(db, shipId, b);
  return ia !== undefined && ib !== undefined && ia === ib;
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
    if (!ownsShip && !occupiesShip)
      fail("Ship ownership or occupancy required to repair service routes");
  } else {
    if (!ownsShip) fail("Ship ownership required to edit service routes");
  }
  return { actor, ship, instance };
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
  const existing = [...ctx.db.shipServiceRouteReceipt.by_actor.filter(actorId)];
  if (existing.length >= SHIP_SERVICE_ROUTE_LIMITS.maxReceiptsPerActor)
    fail("Service route operation ledger full");
  return { replay: false, key };
}

function dirtySystemsAndFlight(
  ctx: Pick<Context, "db" | "timestamp">,
  shipId: string,
  reason: "damage" | "refit",
) {
  if (ctx.db.shipSystemsDirty) markShipSystemsDirty(ctx, shipId, reason);
  if (ctx.db.constructionFlightBinding) {
    markShipFlightDirty(ctx as Context, shipId);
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

  let deckId = "";
  let networkKind = "";
  let fromNodeId = "";
  let toNodeId = "";
  let canonicalWaypointsJson = "[]";
  if (!args.remove) {
    deckId = assertPure(() => assertValidServiceDeckId(args.deckId));
    networkKind = assertPure(() =>
      assertValidServiceNetworkKind(args.networkKind),
    );
    fromNodeId = assertPure(() => assertValidServiceNodeId(args.fromNodeId));
    toNodeId = assertPure(() => assertValidServiceNodeId(args.toNodeId));
    if (fromNodeId === toNodeId)
      fail("Service route endpoints must be distinct");
    checkDeckExistsOnShip(ctx, args.shipId, deckId);
    const waypoints = assertPure(() =>
      parseAndValidateRouteWaypoints(args.waypointsJson),
    );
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

  ctx.db.shipServiceRouteReceipt.insert({
    key: op.key,
    actorId: actor.id,
    requestJson: canonicalRequest,
    revision: nextRevision,
  });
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
    coords = assertPure(() => assertValidFeedthroughCoords(args.x, args.y));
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

  ctx.db.shipServiceRouteReceipt.insert({
    key: op.key,
    actorId: actor.id,
    requestJson: canonicalRequest,
    revision: nextRevision,
  });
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

  const { actor } = requireRouteActor(ctx, args.shipId, true);

  const canonicalRequest = stableStringify({
    op: "repairShipServiceRoute",
    shipId: args.shipId,
    routeId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const op = checkReceipt(ctx, actor.id, operationId, canonicalRequest);
  if (op.replay) return;

  const key = assertPure(() => serviceRouteKey(args.shipId, routeId));
  const existing = ctx.db.shipServiceRoute.key.find(key);
  if (!existing) fail("Service route not found");
  if (existing.revision !== args.expectedRevision)
    fail("Service route revision conflict");
  if (!existing.severed) fail("Service route is already intact");

  // Require structural hull breaches along this route on this deck to be repaired first.
  if (ctx.db.shipVoxelDamage?.by_ship) {
    let waypoints: RouteWaypoint2D[] = [];
    try {
      waypoints = parseAndValidateRouteWaypoints(existing.waypointsJson);
    } catch {
      waypoints = [];
    }
    const routeDeckIdx = resolveDeckIndex(ctx.db, args.shipId, existing.deckId);
    for (const v of ctx.db.shipVoxelDamage.by_ship.filter(args.shipId)) {
      if (!isVoxelBreached(v.integrity)) continue;
      if (routeDeckIdx !== undefined && v.deckIndex !== routeDeckIdx) continue;
      const [cx, cy] = voxelToMetresCenter(v);
      if (routeIntersectsCircle(waypoints, cx, cy, 0))
        fail(
          "Repair breached hull structure along this route before splicing the conduit",
        );
    }
  }

  const nextRevision = existing.revision + 1n;
  ctx.db.shipServiceRoute.key.update({
    ...existing,
    severed: false,
    severedByCellJson: "",
    revision: nextRevision,
  });

  ctx.db.shipServiceRouteReceipt.insert({
    key: op.key,
    actorId: actor.id,
    requestJson: canonicalRequest,
    revision: nextRevision,
  });
  dirtySystemsAndFlight(ctx, args.shipId, "refit");
}

export interface SeveredRoutesReport {
  severedRoutes: string[];
  severedFeedthroughs: string[];
}

/**
 * Internal server-authority hook called from `ship-voxel-damage.ts` whenever structural voxel
 * damage strikes a ship cell. Marks every intersecting persisted route and feedthrough on that
 * deck as `severed: true` and queues `ship_systems_dirty`.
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
    dirtySystemsAndFlight(ctx, shipId, "damage");
  }
  return { severedRoutes, severedFeedthroughs };
}
