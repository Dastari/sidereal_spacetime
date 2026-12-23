/**
 * Server-authoritative space station hosting, public visitor admission, and
 * shop/locker commerce policy reducers & filtered views (#246).
 *
 * All base tables remain private (`station-hosting-tables.ts`). Clients read
 * station state only through actor-scoped public views. Hosting rejects
 * flight-bound ships; visitor admission derives proximity and roles strictly
 * from server tables; shop/locker commerce enforces room + container policies
 * atomically with idempotent `operationId` receipts.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { saveCharacter } from "./character-place";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import {
  STATION_HOSTING_LIMITS,
  canAccessStationRoom,
  evaluateStationContainerTransfer,
  isStationActorRole,
  isStationAdmissionSource,
  isStationContainerTransferPolicy,
  isStationRoomAccessPolicy,
  isWithinStationProximity,
  selectBoundedStationRoots,
  validateHostedStationDefinition,
  validateStationContainerPolicy,
  validateStationRoomPolicy,
  type StationActorRole,
  type StationAdmissionSource,
  type StationContainerTransferPolicy,
  type StationRoomAccessPolicy,
} from "@sidereal/sim/station-hosting";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import {
  parseContainerSlotPolicy,
  planSlotPolicyStock,
} from "@sidereal/sim/inventory-slot-policy";
import { packArmorIssue } from "@sidereal/sim/armor-issue";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { compileLayout } from "@sidereal/sim/layout-compiler";
import type { ConstructionDocument } from "@sidereal/content/construction";
import {
  isShipOperator,
  requireShipOperator,
  type OperatorContext,
} from "./ship-operator";
import { requireGame } from "./auth";
import { requireAlive } from "./combat-damage";
import { syncComponentSnapshots } from "./component-catalog-sync";
import { constructionCollision } from "./construction-doors";
import { clearAim } from "./combat";
import {
  commitPin,
  itemDefinitions,
  type PinnedItemDefinitions,
} from "./item-definitions";
import { executeAuthorizedStationPurchaseTransfer } from "./scoped-inventory-authority";
import { shipMotionOf } from "./ship-motion";
export {
  acceptedStationVisitorAccess,
  type StationVisitorAccess,
} from "./construction-passenger-views";
export {
  visibleStationInstanceProjection,
  ownStationAdmissionProjection,
  reachableStationContainerPolicyProjection,
  ownCharacterWalletProjection,
} from "./station-hosting-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;

const OPERATION_ID_RE = /^[A-Za-z0-9:._-]{1,96}$/;
const MAX_RECEIPTS_PER_ACTOR = 256;
const MAX_RESTOCK_ITEMS = 64;
const MAX_VISIBLE_STATIONS = 64;

function fail(message: string): never {
  throw new SenderError(message);
}

function actorFor(ctx: ReadContext) {
  return activeCharacterFor(ctx.db, ctx.sender);
}

function requireValidOperationId(operationId: string) {
  if (!OPERATION_ID_RE.test(operationId))
    fail(
      "Operation ID must be 1-96 characters of letters, digits, ':', '.', '_' or '-'",
    );
}

export function checkStationReceipt(
  ctx: Context,
  actorKey: string,
  operationId: string,
  request: string,
): { id: string; replay: boolean } {
  requireValidOperationId(operationId);
  const id = JSON.stringify([actorKey, operationId]);
  const prior = ctx.db.stationCommerceReceipt.id.find(id);
  if (prior) {
    if (prior.request !== request)
      fail("Operation ID reused with a different station request");
    return { id, replay: true };
  }
  return { id, replay: false };
}

export function writeStationReceipt(
  ctx: Context,
  params: {
    id: string;
    actorId: string;
    stationId: string;
    operationId: string;
    kind: string;
    request: string;
    targetId: string;
    creditsDelta: bigint;
    resultingRevision: bigint;
  },
) {
  const existing = [
    ...ctx.db.stationCommerceReceipt.by_actor.filter(params.actorId),
  ].sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1));
  while (existing.length >= MAX_RECEIPTS_PER_ACTOR)
    ctx.db.stationCommerceReceipt.id.delete(existing.shift()!.id);
  ctx.db.stationCommerceReceipt.insert({
    ...params,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function isDeploymentOperator(ctx: OperatorContext): boolean {
  return isShipOperator(ctx);
}

/**
 * Authorizes either the deployment operator (CLI/admin) or a live, connected,
 * station-admitted character with server-derived `role === "staff"` on `stationId`.
 */
function requireStationStaffOrOperator(
  ctx: Context,
  stationId: string,
): { actorKey: string; isOperator: boolean } {
  if (isDeploymentOperator(ctx)) {
    syncComponentSnapshots(ctx.db);
    return {
      actorKey: `operator:${ctx.sender.toHexString()}`,
      isOperator: true,
    };
  }
  requireGame(ctx);
  requireAlive(ctx);
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender))
    fail("Connected station staff character or deployment operator required");
  const admission = ctx.db.stationVisitorAdmission.characterId.find(actor.id);
  if (
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    admission.stationId !== stationId ||
    admission.role !== "staff"
  )
    fail("Station staff or deployment operator authorization required");
  return { actorKey: actor.id, isOperator: false };
}

function clearActorControls(ctx: Context, characterId: string) {
  const input = ctx.db.input?.characterId?.find(characterId);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      dx: 0,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
      updatedMicros: 0n,
    });
  clearAim(ctx, characterId);
}

function requireNotSeatedOrTraversing(
  ctx: Context,
  characterId: string,
  shipId: string,
) {
  if (
    ctx.db.couchSeat?.characterId?.find(characterId) ||
    ctx.db.constructionPilotSeat?.characterId?.find(characterId) ||
    ctx.db.constructionTraversal?.characterId?.find(characterId) ||
    ctx.db.constructionStairWalk?.characterId?.find(characterId) ||
    ctx.db.station?.shipId?.find(shipId)?.occupantId === characterId
  )
    fail("Finish traversal and stand up before boarding or leaving a station");
}

function requireCharacterAlive(ctx: Context, characterId: string) {
  const vitals = ctx.db.characterVitals?.characterId?.find(characterId);
  if (vitals && vitals.state !== "active")
    fail("Character must be alive for station admission");
}

function effectiveContainerRevision(
  ctx: ReadContext,
  containerId: string,
  scopeRevision: bigint,
): bigint {
  const cargoRev = ctx.db.shipCargoContainer?.id?.find(containerId)?.revision;
  return cargoRev !== undefined && cargoRev > scopeRevision
    ? cargoRev
    : scopeRevision;
}

function parseDefinitionIds(
  json: string,
  defs: PinnedItemDefinitions,
): string[] {
  let ids: unknown;
  try {
    ids = JSON.parse(json);
  } catch {
    fail("definitionIdsJson must be a JSON array of item definition ids");
  }
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > MAX_RESTOCK_ITEMS ||
    !ids.every((id) => typeof id === "string")
  )
    fail(
      `definitionIdsJson must list 1-${MAX_RESTOCK_ITEMS} item definition ids`,
    );
  for (const id of ids as string[]) {
    try {
      defs.preview(id);
    } catch (error) {
      fail(
        `Unknown or retired item definition: ${id}` +
          (error instanceof Error ? ` (${error.message})` : ""),
      );
    }
  }
  return ids as string[];
}

export function stationRoomPolicyId(stationId: string, roomId: string): string {
  return `${stationId}:${roomId}`;
}

interface CompiledStationDeckRoom {
  readonly roomId: string;
  readonly sourceRoomId?: string;
  readonly polygonsM: readonly (readonly [number, number][])[];
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

interface StationRoomCacheEntry {
  readonly documentJson: string;
  readonly idMapJson: string;
  readonly rooms: readonly CompiledStationDeckRoom[];
}

const ROOM_POLY_EPS = 1e-9;
const stationDeckRoomsCache = new Map<string, StationRoomCacheEntry>();

/** Clear cached station room polygons (used in tests reusing instance IDs). */
export function clearStationRoomCache() {
  stationDeckRoomsCache.clear();
}

function pointOnSegmentM(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
): boolean {
  const crossVal =
    (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  if (Math.abs(crossVal) > ROOM_POLY_EPS) return false;
  return (
    p[0] >= Math.min(a[0], b[0]) - ROOM_POLY_EPS &&
    p[0] <= Math.max(a[0], b[0]) + ROOM_POLY_EPS &&
    p[1] >= Math.min(a[1], b[1]) - ROOM_POLY_EPS &&
    p[1] <= Math.max(a[1], b[1]) + ROOM_POLY_EPS
  );
}

function pointInPolygonM(
  p: readonly [number, number],
  poly: readonly (readonly [number, number])[],
): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    if (pointOnSegmentM(p, a, b)) return true;
    if (a[1] > p[1] !== b[1] > p[1]) {
      const intersectX = a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (p[0] < intersectX) hit = !hit;
    }
  }
  return hit;
}

function roomContainsPoint(
  room: CompiledStationDeckRoom,
  x: number,
  y: number,
): boolean {
  if (
    x < room.minX - ROOM_POLY_EPS ||
    x > room.maxX + ROOM_POLY_EPS ||
    y < room.minY - ROOM_POLY_EPS ||
    y > room.maxY + ROOM_POLY_EPS
  )
    return false;
  const point: readonly [number, number] = [x, y];
  for (const poly of room.polygonsM) {
    if (pointInPolygonM(point, poly)) return true;
  }
  return false;
}

function parseSourceRoomMap(idMapJson?: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!idMapJson || idMapJson.trim() === "" || idMapJson === "{}") return map;
  try {
    const parsed = JSON.parse(idMapJson) as {
      rooms?: readonly { sourceId?: string; instanceId?: string }[];
    };
    if (Array.isArray(parsed?.rooms)) {
      for (const entry of parsed.rooms) {
        if (entry?.instanceId && entry?.sourceId) {
          map.set(entry.instanceId, entry.sourceId);
        }
      }
    }
  } catch {
    // Malformed idMapJson falls back to direct room IDs only.
  }
  return map;
}

function stationDeckRooms(
  instance: {
    id: string;
    revision: bigint;
    documentJson: string;
    idMapJson?: string;
  },
  deckId: string,
): readonly CompiledStationDeckRoom[] {
  const idMapJson = instance.idMapJson ?? "";
  const key = `${instance.id}:${instance.revision}:${deckId}`;
  const cached = stationDeckRoomsCache.get(key);
  if (
    cached &&
    cached.documentJson === instance.documentJson &&
    cached.idMapJson === idMapJson
  )
    return cached.rooms;
  if (stationDeckRoomsCache.size >= 32) stationDeckRoomsCache.clear();

  const rooms: CompiledStationDeckRoom[] = [];
  if (instance.documentJson && instance.documentJson.trim() !== "") {
    try {
      const doc = JSON.parse(instance.documentJson) as ConstructionDocument;
      const layout = doc?.layout;
      if (layout && Array.isArray(layout.rooms) && layout.rooms.length > 0) {
        const sourceRoomMap = parseSourceRoomMap(idMapJson);
        const tilePolys = new Map<string, readonly [number, number][]>();
        for (const tile of layout.tiles ?? []) {
          if (tile.deckId !== deckId || !Array.isArray(tile.vertices)) continue;
          tilePolys.set(
            tile.id,
            tile.vertices.map(
              (v) => [v[0] / 32, v[1] / 32] as [number, number],
            ),
          );
        }

        const compiledRoomsById = new Map<string, readonly string[]>();
        try {
          const compiled = compileLayout(layout);
          for (const room of compiled.rooms) {
            compiledRoomsById.set(room.id, room.tileIds);
          }
        } catch {
          // Fall back to explicit room.tileIds if layout compilation fails.
        }

        for (const room of layout.rooms) {
          if (room.deckId !== deckId) continue;
          const tileIds = compiledRoomsById.get(room.id) ?? room.tileIds ?? [];
          const polygonsM: (readonly [number, number][])[] = [];
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const tileId of tileIds) {
            const poly = tilePolys.get(tileId);
            if (!poly || poly.length < 3) continue;
            polygonsM.push(poly);
            for (const [vx, vy] of poly) {
              if (vx < minX) minX = vx;
              if (vy < minY) minY = vy;
              if (vx > maxX) maxX = vx;
              if (vy > maxY) maxY = vy;
            }
          }
          if (polygonsM.length > 0) {
            rooms.push({
              roomId: room.id,
              sourceRoomId: sourceRoomMap.get(room.id),
              polygonsM,
              minX,
              minY,
              maxX,
              maxY,
            });
          }
        }
      }
    } catch {
      // Malformed documentJson yields no compiled room boundaries.
    }
  }

  stationDeckRoomsCache.set(key, {
    documentJson: instance.documentJson,
    idMapJson,
    rooms,
  });
  return rooms;
}

/**
 * Authoritative per-room movement access enforcement for admitted station visitors (#246).
 *
 * Evaluates `stationRoomPolicy` for any room containing `(nextX, nextY)` on `deckId`.
 * Blocks entry into denied rooms (`staff`, other character's `lessee`, non-respawn `respawn`),
 * while allowing a visitor already standing inside a denied room (e.g. after policy tightening
 * or lease/staff revocation) to walk out without getting trapped.
 */
export function stationVisitorPositionAllowed(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
  instance: {
    id: string;
    revision: bigint;
    documentJson: string;
    idMapJson?: string;
  },
  deckId: string,
  nextX: number,
  nextY: number,
  currentX?: number,
  currentY?: number,
): boolean {
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) return false;
  const db = ctx.db as Partial<ReadContext["db"]>;
  if (
    !db.stationVisitorAdmission?.characterId ||
    !db.stationInstance?.stationId ||
    !db.stationRoomPolicy?.id
  )
    return true;

  const admission = db.stationVisitorAdmission.characterId.find(characterId);
  if (!admission || admission.constructionInstanceId !== instance.id)
    return true;

  const station = db.stationInstance.stationId.find(admission.stationId);
  if (
    !station ||
    station.lifecycle !== "active" ||
    station.constructionInstanceId !== instance.id
  )
    return false;

  if (
    !isStationActorRole(admission.role) ||
    !isStationAdmissionSource(admission.admittedVia)
  )
    return false;

  const rooms = stationDeckRooms(instance, deckId);
  if (rooms.length === 0) return true;

  for (const room of rooms) {
    if (!roomContainsPoint(room, nextX, nextY)) continue;
    const policy =
      db.stationRoomPolicy.id.find(
        stationRoomPolicyId(station.stationId, room.roomId),
      ) ??
      (room.sourceRoomId
        ? db.stationRoomPolicy.id.find(
            stationRoomPolicyId(station.stationId, room.sourceRoomId),
          )
        : undefined);
    if (!policy) continue;
    if (!isStationRoomAccessPolicy(policy.accessPolicy)) {
      const alreadyInside =
        currentX !== undefined &&
        currentY !== undefined &&
        Number.isFinite(currentX) &&
        Number.isFinite(currentY) &&
        roomContainsPoint(room, currentX, currentY);
      if (!alreadyInside) return false;
      continue;
    }
    const access = canAccessStationRoom(
      policy.accessPolicy,
      admission.role,
      policy.lesseeCharacterId || undefined,
      characterId,
      admission.admittedVia,
    );
    if (access.allowed) continue;

    // Allow walking out if already standing inside this denied room; never allow entry from outside.
    const alreadyInside =
      currentX !== undefined &&
      currentY !== undefined &&
      Number.isFinite(currentX) &&
      Number.isFinite(currentY) &&
      roomContainsPoint(room, currentX, currentY);
    if (!alreadyInside) return false;
  }

  return true;
}

export interface HostStationInstanceArgs {
  operationId: string;
  stationId: string;
  constructionInstanceId: string;
  systemId: string;
  templateId: string;
  templateRevision: string;
  name: string;
  factionId: string;
  x: number;
  y: number;
  dockingRadiusM: number;
  maxRootsPerQuery: number;
  starterRespawn: boolean;
}

/**
 * Operator-only reducer: hosts a static non-flight station instance in a star
 * system, linked to a non-flight `constructionInstance`. Rejects flight-bound ships.
 */
export function hostStationInstance(
  ctx: Context,
  args: HostStationInstanceArgs,
) {
  requireShipOperator(ctx);
  syncComponentSnapshots(ctx.db);
  const actorKey = `operator:${ctx.sender.toHexString()}`;
  const request = JSON.stringify({
    op: "host-station-instance-v1",
    stationId: args.stationId,
    constructionInstanceId: args.constructionInstanceId,
    systemId: args.systemId,
    templateId: args.templateId,
    templateRevision: args.templateRevision,
    name: args.name,
    factionId: args.factionId,
    x: args.x,
    y: args.y,
    dockingRadiusM: args.dockingRadiusM,
    maxRootsPerQuery: args.maxRootsPerQuery,
    starterRespawn: args.starterRespawn,
  });
  const receipt = checkStationReceipt(ctx, actorKey, args.operationId, request);
  if (receipt.replay) return;

  const hasFlightBinding = Boolean(
    ctx.db.constructionFlightBinding?.shipId?.find(
      args.constructionInstanceId,
    ) ||
    ctx.db.ship?.id?.find(args.constructionInstanceId) ||
    ctx.db.gameShipAccess?.shipId?.find(args.constructionInstanceId),
  );
  const validation = validateHostedStationDefinition({
    stationId: args.stationId,
    constructionInstanceId: args.constructionInstanceId,
    systemId: args.systemId,
    templateId: args.templateId,
    templateRevision: args.templateRevision,
    name: args.name,
    factionId: args.factionId,
    positionM: [args.x, args.y],
    dockingRadiusM: args.dockingRadiusM,
    maxRootsPerQuery: args.maxRootsPerQuery,
    staticNonFlight: true,
    hasFlightBinding,
    starterRespawn: args.starterRespawn,
  });
  if (!validation.ok) fail(`${validation.code}: ${validation.message}`);

  if (!ctx.db.worldSystem.id.find(args.systemId))
    fail(`Unknown star system: ${args.systemId}`);

  const instance = ctx.db.constructionInstance.id.find(
    args.constructionInstanceId,
  );
  if (!instance)
    fail(`Construction instance not found: ${args.constructionInstanceId}`);
  const spawnDeck = ctx.db.constructionDeck.id.find(instance.spawnDeckId);
  if (!spawnDeck || spawnDeck.instanceId !== instance.id)
    fail("Hosted station construction instance requires a valid spawn deck");

  if (ctx.db.stationInstance.stationId.find(args.stationId))
    fail(`Station already hosted: ${args.stationId}`);
  if (
    ctx.db.stationInstance.constructionInstanceId.find(
      args.constructionInstanceId,
    )
  )
    fail(
      `Construction instance already hosted as a station: ${args.constructionInstanceId}`,
    );

  const now = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.stationInstance.insert({
    stationId: args.stationId,
    constructionInstanceId: args.constructionInstanceId,
    systemId: args.systemId,
    templateId: args.templateId,
    templateRevision: args.templateRevision,
    name: args.name.trim(),
    factionId: args.factionId,
    x: args.x,
    y: args.y,
    dockingRadiusM: args.dockingRadiusM,
    maxRootsPerQuery: args.maxRootsPerQuery,
    starterRespawn: args.starterRespawn,
    lifecycle: "active",
    revision: 1n,
    createdMicros: now,
    updatedMicros: now,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actorKey,
    stationId: args.stationId,
    operationId: args.operationId,
    kind: "host",
    request,
    targetId: args.constructionInstanceId,
    creditsDelta: 0n,
    resultingRevision: 1n,
  });
}

export interface AdmitStationVisitorArgs {
  operationId: string;
  stationId: string;
  admittedVia: string;
}

/**
 * Admits a connected, alive character into a hosted static station after verifying
 * physical docking/EVA proximity in the same star system (or starter respawn binding).
 * Role is strictly server-derived (`visitor | lessee | staff`); never trusts client grants.
 */
export function admitStationVisitor(
  ctx: Context,
  args: AdmitStationVisitorArgs,
) {
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender))
    fail("Connected character required for station admission");
  requireCharacterAlive(ctx, actor.id);

  const request = JSON.stringify({
    op: "admit-station-visitor-v1",
    stationId: args.stationId,
    admittedVia: args.admittedVia,
  });
  const receipt = checkStationReceipt(ctx, actor.id, args.operationId, request);
  if (receipt.replay) return;

  if (!isStationAdmissionSource(args.admittedVia))
    fail(`Unsupported station admission source: ${args.admittedVia}`);

  const existingAdmission = ctx.db.stationVisitorAdmission.characterId.find(
    actor.id,
  );
  if (existingAdmission)
    fail("Leave your current station before boarding another station");

  requireNotSeatedOrTraversing(ctx, actor.id, actor.shipId);

  const station = ctx.db.stationInstance.stationId.find(args.stationId);
  if (!station || station.lifecycle !== "active")
    fail("Hosted station is unavailable");
  if (
    ctx.db.constructionFlightBinding?.shipId?.find(
      station.constructionInstanceId,
    )
  )
    fail("Flight-bound instances cannot accept station visitor admission");

  const instance = ctx.db.constructionInstance.id.find(
    station.constructionInstanceId,
  );
  if (!instance) fail("Station construction instance unavailable");
  const spawnDeck = ctx.db.constructionDeck.id.find(instance.spawnDeckId);
  if (!spawnDeck || spawnDeck.instanceId !== instance.id)
    fail("Station spawn deck unavailable");

  const eva = ctx.db.evaBody?.characterId?.find(actor.id);
  const worldAdm = ctx.db.worldAdmission?.characterId?.find(actor.id);

  if (args.admittedVia === "eva") {
    if (!eva || eva.systemId !== station.systemId)
      fail("Active EVA presence in the station's star system is required");
    if (
      !isWithinStationProximity(
        [eva.x, eva.y],
        [station.x, station.y],
        station.dockingRadiusM,
      )
    )
      fail("Move within station docking/EVA proximity before boarding");
  } else if (args.admittedVia === "dock") {
    if (eva) fail("Use EVA admission while outside a ship");
    if (!worldAdm || worldAdm.systemId !== station.systemId)
      fail("Character must be admitted to the station's star system");
    const motion = shipMotionOf(ctx.db, actor.shipId);
    if (!motion || motion.systemId !== station.systemId)
      fail("Ship world motion in the station's star system is required");
    if (
      !isWithinStationProximity(
        [motion.x, motion.y],
        [station.x, station.y],
        station.dockingRadiusM,
      )
    )
      fail("Approach within station docking radius before boarding");
  } else {
    // Respawn admission requires a designated starter/respawn station in the actor's system.
    if (!station.starterRespawn)
      fail("Station does not accept respawn admission");
    if (worldAdm && worldAdm.systemId !== station.systemId)
      fail("Respawn station must be in the character's current system");
  }

  // Verify spawn point on qualified floor when collision geometry is available.
  const entryX = instance.spawnX;
  const entryY = instance.spawnY;
  if (instance.documentJson && instance.documentJson.trim() !== "") {
    const frame = constructionCollision(ctx, instance, instance.spawnDeckId);
    if (
      !canOccupyDeck(
        frame,
        {
          shipId: instance.id,
          deckId: instance.spawnDeckId,
          position: [entryX, entryY],
        },
        0.3,
      )
    )
      fail("Station entry point is not qualified free floor");
  }

  // Server-derived visitor role (never client-authored).
  let role: StationActorRole = "visitor";
  if (isDeploymentOperator(ctx)) {
    role = "staff";
  } else {
    const hasRoomLease = [
      ...ctx.db.stationRoomPolicy.by_station.filter(station.stationId),
    ].some((r) => r.lesseeCharacterId === actor.id);
    const hasContainerLease =
      !hasRoomLease &&
      [
        ...ctx.db.stationContainerPolicy.by_station.filter(station.stationId),
      ].some((c) => c.lesseeCharacterId === actor.id);
    if (hasRoomLease || hasContainerLease) role = "lessee";
  }

  const returnShipId = eva ? eva.exitShipId : actor.shipId;
  const returnX = actor.localX;
  const returnY = actor.localY;
  if (eva) ctx.db.evaBody.characterId.delete(actor.id);

  const visitId = ctx.newUuidV4().toString();
  const prevLocation = ctx.db.constructionLocation.characterId.find(actor.id);
  const nextLocation = {
    characterId: actor.id,
    visitId,
    instanceId: station.constructionInstanceId,
    deckId: instance.spawnDeckId,
    returnShipId,
    returnX,
    returnY,
    revision: (prevLocation?.revision ?? 0n) + 1n,
  };
  if (prevLocation)
    ctx.db.constructionLocation.characterId.update(nextLocation);
  else ctx.db.constructionLocation.insert(nextLocation);

  saveCharacter(ctx, {
    ...actor,
    shipId: station.constructionInstanceId,
    localX: entryX,
    localY: entryY,
    sprinting: false,
  });
  clearActorControls(ctx, actor.id);

  ctx.db.stationVisitorAdmission.insert({
    characterId: actor.id,
    owner: ctx.sender,
    stationId: station.stationId,
    constructionInstanceId: station.constructionInstanceId,
    visitId,
    role,
    admittedVia: args.admittedVia,
    admittedAtMicros: ctx.timestamp.microsSinceUnixEpoch,
    revision: 1n,
  });

  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: station.stationId,
    operationId: args.operationId,
    kind: "admit",
    request,
    targetId: visitId,
    creditsDelta: 0n,
    resultingRevision: 1n,
  });
}

export interface LeaveStationVisitorArgs {
  operationId: string;
  expectedRevision: bigint;
}

/**
 * Ends an active station visit and returns the character to their saved ship
 * location while clearing stale inputs and aim state.
 */
export function leaveStationVisitor(
  ctx: Context,
  args: LeaveStationVisitorArgs,
) {
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender))
    fail("Connected character required to leave a station");
  requireCharacterAlive(ctx, actor.id);

  const request = JSON.stringify({
    op: "leave-station-visitor-v1",
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkStationReceipt(ctx, actor.id, args.operationId, request);
  if (receipt.replay) return;

  const admission = ctx.db.stationVisitorAdmission.characterId.find(actor.id);
  if (!admission || !admission.owner.isEqual(ctx.sender))
    fail("No active station admission found");
  if (admission.revision !== args.expectedRevision)
    fail("Stale station admission revision");

  requireNotSeatedOrTraversing(ctx, actor.id, actor.shipId);

  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !location ||
    location.visitId !== admission.visitId ||
    location.instanceId !== admission.constructionInstanceId
  )
    fail("Station construction location mismatch");

  const returnShip = location.returnShipId
    ? ctx.db.ship?.id?.find(location.returnShipId)
    : undefined;
  if (!returnShip) fail("Valid return ship required to depart station");

  const returnInstance = ctx.db.constructionInstance.id.find(returnShip.id);
  if (returnInstance) {
    ctx.db.constructionLocation.characterId.update({
      ...location,
      visitId: ctx.newUuidV4().toString(),
      instanceId: returnInstance.id,
      deckId: returnInstance.spawnDeckId,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      revision: location.revision + 1n,
    });
  } else {
    ctx.db.constructionLocation.characterId.delete(actor.id);
  }

  saveCharacter(ctx, {
    ...actor,
    shipId: returnShip.id,
    localX: location.returnX,
    localY: location.returnY,
    sprinting: false,
  });
  ctx.db.stationVisitorAdmission.characterId.delete(actor.id);
  clearActorControls(ctx, actor.id);

  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: admission.stationId,
    operationId: args.operationId,
    kind: "leave",
    request,
    targetId: returnShip.id,
    creditsDelta: 0n,
    resultingRevision: admission.revision + 1n,
  });
}

export interface ConfigureStationRoomPolicyArgs {
  operationId: string;
  stationId: string;
  roomId: string;
  accessPolicy: string;
  lesseeCharacterId: string;
  expectedRevision: bigint;
}

/**
 * Operator or station staff configures a room's access policy (`public | staff | lessee | respawn`)
 * and optional assigned lessee character ID with CAS revision checks.
 */
export function configureStationRoomPolicy(
  ctx: Context,
  args: ConfigureStationRoomPolicyArgs,
) {
  const authInfo = requireStationStaffOrOperator(ctx, args.stationId);
  const request = JSON.stringify({
    op: "configure-station-room-policy-v1",
    stationId: args.stationId,
    roomId: args.roomId,
    accessPolicy: args.accessPolicy,
    lesseeCharacterId: args.lesseeCharacterId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkStationReceipt(
    ctx,
    authInfo.actorKey,
    args.operationId,
    request,
  );
  if (receipt.replay) return;

  const station = ctx.db.stationInstance.stationId.find(args.stationId);
  if (!station || station.lifecycle !== "active")
    fail("Active hosted station required");

  const validation = validateStationRoomPolicy({
    stationId: args.stationId,
    roomId: args.roomId,
    accessPolicy: args.accessPolicy as StationRoomAccessPolicy,
    lesseeCharacterId: args.lesseeCharacterId || undefined,
  });
  if (!validation.ok) fail(`${validation.code}: ${validation.message}`);

  if (
    args.lesseeCharacterId !== "" &&
    !ctx.db.character.id.find(args.lesseeCharacterId)
  )
    fail(`Unknown lessee character: ${args.lesseeCharacterId}`);

  const id = stationRoomPolicyId(args.stationId, args.roomId);
  const existing = ctx.db.stationRoomPolicy.id.find(id);
  const currentRevision = existing?.revision ?? 0n;
  if (currentRevision !== args.expectedRevision)
    fail("Stale station room policy revision");

  if (!existing) {
    const existingRooms = [
      ...ctx.db.stationRoomPolicy.by_station.filter(args.stationId),
    ];
    if (existingRooms.length >= STATION_HOSTING_LIMITS.maxRoomsPerStation)
      fail("Station room policy capacity reached");
  }

  const nextRevision = currentRevision + 1n;
  const row = {
    id,
    stationId: args.stationId,
    roomId: args.roomId,
    accessPolicy: args.accessPolicy,
    lesseeCharacterId: args.lesseeCharacterId,
    revision: nextRevision,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (existing) ctx.db.stationRoomPolicy.id.update(row);
  else ctx.db.stationRoomPolicy.insert(row);

  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: authInfo.actorKey,
    stationId: args.stationId,
    operationId: args.operationId,
    kind: "room-policy",
    request,
    targetId: id,
    creditsDelta: 0n,
    resultingRevision: nextRevision,
  });
}

export interface ConfigureStationContainerPolicyArgs {
  operationId: string;
  stationId: string;
  containerId: string;
  roomId: string;
  transferPolicy: string;
  unitPriceCredits: bigint;
  lesseeCharacterId: string;
  expectedRevision: bigint;
}

/**
 * Operator or station staff configures a station container's transfer/commerce policy
 * (`free | read_only | purchase | lessee_only | staff_only`) with CAS revision checks.
 */
export function configureStationContainerPolicy(
  ctx: Context,
  args: ConfigureStationContainerPolicyArgs,
) {
  const authInfo = requireStationStaffOrOperator(ctx, args.stationId);
  const request = JSON.stringify({
    op: "configure-station-container-policy-v1",
    stationId: args.stationId,
    containerId: args.containerId,
    roomId: args.roomId,
    transferPolicy: args.transferPolicy,
    unitPriceCredits: args.unitPriceCredits.toString(),
    lesseeCharacterId: args.lesseeCharacterId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkStationReceipt(
    ctx,
    authInfo.actorKey,
    args.operationId,
    request,
  );
  if (receipt.replay) return;

  const station = ctx.db.stationInstance.stationId.find(args.stationId);
  if (!station || station.lifecycle !== "active")
    fail("Active hosted station required");

  const validation = validateStationContainerPolicy({
    containerId: args.containerId,
    stationId: args.stationId,
    roomId: args.roomId,
    transferPolicy: args.transferPolicy as StationContainerTransferPolicy,
    unitPriceCredits: args.unitPriceCredits,
    lesseeCharacterId: args.lesseeCharacterId || undefined,
  });
  if (!validation.ok) fail(`${validation.code}: ${validation.message}`);

  const container = ctx.db.inventoryContainer.id.find(args.containerId);
  const scope = ctx.db.inventoryContainerScope.containerId.find(
    args.containerId,
  );
  if (
    !container ||
    !scope ||
    scope.rootKind !== "instance" ||
    scope.lifecycle !== "active" ||
    scope.rootContainerId !== args.containerId ||
    scope.instanceId !== station.constructionInstanceId
  )
    fail("Target container must be an active root container on this station");

  if (
    args.lesseeCharacterId !== "" &&
    !ctx.db.character.id.find(args.lesseeCharacterId)
  )
    fail(`Unknown lessee character: ${args.lesseeCharacterId}`);

  const existing = ctx.db.stationContainerPolicy.containerId.find(
    args.containerId,
  );
  const currentRevision = existing?.revision ?? 0n;
  if (currentRevision !== args.expectedRevision)
    fail("Stale station container policy revision");

  if (!existing) {
    const existingPolicies = [
      ...ctx.db.stationContainerPolicy.by_station.filter(args.stationId),
    ];
    if (
      existingPolicies.length >=
      STATION_HOSTING_LIMITS.maxContainerPoliciesPerStation
    )
      fail("Station container policy capacity reached");
  }

  const nextRevision = currentRevision + 1n;
  const row = {
    containerId: args.containerId,
    stationId: args.stationId,
    roomId: args.roomId,
    transferPolicy: args.transferPolicy,
    unitPriceCredits: args.unitPriceCredits,
    lesseeCharacterId: args.lesseeCharacterId,
    revision: nextRevision,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (existing) ctx.db.stationContainerPolicy.containerId.update(row);
  else ctx.db.stationContainerPolicy.insert(row);

  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: authInfo.actorKey,
    stationId: args.stationId,
    operationId: args.operationId,
    kind: "container-policy",
    request,
    targetId: args.containerId,
    creditsDelta: 0n,
    resultingRevision: nextRevision,
  });
}

export interface GrantStationCreditsArgs {
  operationId: string;
  characterId: string;
  amountCredits: bigint;
  expectedRevision: bigint;
}

/**
 * Operator-only reducer for economy seeding / testing. Regular players can NEVER
 * self-grant credits.
 */
export function grantStationCredits(
  ctx: Context,
  args: GrantStationCreditsArgs,
) {
  requireShipOperator(ctx);
  const actorKey = `operator:${ctx.sender.toHexString()}`;
  const request = JSON.stringify({
    op: "grant-station-credits-v1",
    characterId: args.characterId,
    amountCredits: args.amountCredits.toString(),
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkStationReceipt(ctx, actorKey, args.operationId, request);
  if (receipt.replay) return;

  const target = ctx.db.character.id.find(args.characterId);
  if (!target) fail(`Unknown character: ${args.characterId}`);

  if (
    args.amountCredits <= 0n ||
    args.amountCredits > STATION_HOSTING_LIMITS.maxUnitPriceCredits
  )
    fail(
      `amountCredits must be in [1, ${STATION_HOSTING_LIMITS.maxUnitPriceCredits}]`,
    );

  const existing = ctx.db.characterWallet.characterId.find(target.id);
  const currentRevision = existing?.revision ?? 0n;
  if (currentRevision !== args.expectedRevision)
    fail("Stale character wallet revision");

  const nextCredits = (existing?.credits ?? 0n) + args.amountCredits;
  if (nextCredits < args.amountCredits) fail("Wallet credit overflow");

  const nextRevision = currentRevision + 1n;
  const row = {
    characterId: target.id,
    owner: target.owner,
    credits: nextCredits,
    revision: nextRevision,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (existing) ctx.db.characterWallet.characterId.update(row);
  else ctx.db.characterWallet.insert(row);

  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actorKey,
    stationId: "",
    operationId: args.operationId,
    kind: "grant-credits",
    request,
    targetId: target.id,
    creditsDelta: args.amountCredits,
    resultingRevision: nextRevision,
  });
}

export interface PurchaseStationItemArgs {
  operationId: string;
  stationId: string;
  sourceContainerId: string;
  itemId: string;
  destinationContainerId: string;
  x: number;
  y: number;
  rotated: boolean;
  expectedItemRevision: bigint;
  expectedSourceRevision: bigint;
  expectedDestinationRevision: bigint;
  expectedCharacterRevision: bigint;
  expectedPolicyRevision: bigint;
  expectedWalletRevision: bigint;
}

/**
 * Atomically purchases an item from a `purchase`-policy station container:
 * verifies station admission, room access, physical reach/LOS, CAS revisions,
 * sufficient wallet credits, transfers the item into the actor's carried inventory,
 * debits the wallet, bumps revisions, and writes an idempotent `station_commerce_receipt`.
 */
export function purchaseStationItem(
  ctx: Context,
  args: PurchaseStationItemArgs,
) {
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender))
    fail("Connected character required to purchase station items");
  requireCharacterAlive(ctx, actor.id);

  const request = JSON.stringify({
    op: "purchase-station-item-v1",
    stationId: args.stationId,
    sourceContainerId: args.sourceContainerId,
    itemId: args.itemId,
    destinationContainerId: args.destinationContainerId,
    x: args.x,
    y: args.y,
    rotated: args.rotated,
    expectedItemRevision: args.expectedItemRevision.toString(),
    expectedSourceRevision: args.expectedSourceRevision.toString(),
    expectedDestinationRevision: args.expectedDestinationRevision.toString(),
    expectedCharacterRevision: args.expectedCharacterRevision.toString(),
    expectedPolicyRevision: args.expectedPolicyRevision.toString(),
    expectedWalletRevision: args.expectedWalletRevision.toString(),
  });
  const receipt = checkStationReceipt(ctx, actor.id, args.operationId, request);
  if (receipt.replay) return;

  const station = ctx.db.stationInstance.stationId.find(args.stationId);
  if (!station || station.lifecycle !== "active")
    fail("Active hosted station required");

  const admission = ctx.db.stationVisitorAdmission.characterId.find(actor.id);
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    admission.stationId !== station.stationId ||
    !location ||
    location.visitId !== admission.visitId ||
    location.instanceId !== station.constructionInstanceId ||
    !isStationActorRole(admission.role) ||
    !isStationAdmissionSource(admission.admittedVia)
  )
    fail("Active station admission on this station is required");

  const containerPolicy = ctx.db.stationContainerPolicy.containerId.find(
    args.sourceContainerId,
  );
  if (!containerPolicy || containerPolicy.stationId !== station.stationId)
    fail("Source container is not configured for commerce at this station");
  if (containerPolicy.revision !== args.expectedPolicyRevision)
    fail("Stale station container policy revision");

  const destScope = ctx.db.inventoryContainerScope.containerId.find(
    args.destinationContainerId,
  );
  if (
    !destScope ||
    destScope.lifecycle !== "active" ||
    destScope.rootKind !== "character" ||
    destScope.rootCharacterId !== actor.id
  )
    fail("Purchased items must be placed into your carried inventory");

  const item = ctx.db.inventoryItem.id.find(args.itemId);
  if (!item || item.containerId !== args.sourceContainerId)
    fail("Item not found in target station container");

  const wallet = ctx.db.characterWallet.characterId.find(actor.id);
  const walletRevision = wallet?.revision ?? 0n;
  if (walletRevision !== args.expectedWalletRevision)
    fail("Stale character wallet revision");

  const roomRow = containerPolicy.roomId
    ? ctx.db.stationRoomPolicy.id.find(
        stationRoomPolicyId(station.stationId, containerPolicy.roomId),
      )
    : undefined;
  const roomAccessPolicy: StationRoomAccessPolicy =
    roomRow && isStationRoomAccessPolicy(roomRow.accessPolicy)
      ? roomRow.accessPolicy
      : "public";

  const decision = evaluateStationContainerTransfer({
    transferPolicy:
      containerPolicy.transferPolicy as StationContainerTransferPolicy,
    roomAccessPolicy,
    roomLesseeCharacterId: roomRow?.lesseeCharacterId || undefined,
    containerLesseeCharacterId: containerPolicy.lesseeCharacterId || undefined,
    actorCharacterId: actor.id,
    actorRole: admission.role,
    admittedVia: admission.admittedVia,
    intent: "purchase",
    unitPriceCredits: containerPolicy.unitPriceCredits,
    quantity: item.quantity ?? 1,
    actorBalanceCredits: wallet?.credits ?? 0n,
  });
  if (!decision.ok) fail(`${decision.code}: ${decision.message}`);

  // Execute the full physical reach/LOS/floor/slot-policy/carry-limit/CAS transfer.
  // Any error here throws SenderError and rolls back the entire transaction.
  const transfer = executeAuthorizedStationPurchaseTransfer(ctx, {
    operationId: `purchase:${args.operationId}`,
    itemId: args.itemId,
    expectedItemRevision: args.expectedItemRevision,
    sourceContainerId: args.sourceContainerId,
    expectedSourceRevision: args.expectedSourceRevision,
    destinationContainerId: args.destinationContainerId,
    expectedDestinationRevision: args.expectedDestinationRevision,
    expectedCharacterRevision: args.expectedCharacterRevision,
    x: args.x,
    y: args.y,
    rotated: args.rotated,
  });

  // Atomically debit wallet in the same transaction.
  const nextWalletRevision = walletRevision + 1n;
  const walletRow = {
    characterId: actor.id,
    owner: actor.owner,
    credits: decision.remainingBalanceCredits!,
    revision: nextWalletRevision,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (wallet) ctx.db.characterWallet.characterId.update(walletRow);
  else ctx.db.characterWallet.insert(walletRow);

  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: station.stationId,
    operationId: args.operationId,
    kind: "purchase",
    request,
    targetId: args.itemId,
    creditsDelta: -decision.totalPriceCredits,
    resultingRevision: transfer.receipt.resultingItemRevision,
  });
}

export interface RestockStationContainerArgs {
  operationId: string;
  stationId: string;
  containerId: string;
  definitionIdsJson: string;
  expectedContainerRevision: bigint;
}

/**
 * Staff or operator restocks a hosted station container with fresh item UUIDs,
 * honoring #244 container slot compatibility & capacity policies when attached.
 */
export function restockStationContainer(
  ctx: Context,
  args: RestockStationContainerArgs,
) {
  const authInfo = requireStationStaffOrOperator(ctx, args.stationId);
  const request = JSON.stringify({
    op: "restock-station-container-v1",
    stationId: args.stationId,
    containerId: args.containerId,
    definitionIdsJson: args.definitionIdsJson,
    expectedContainerRevision: args.expectedContainerRevision.toString(),
  });
  const receipt = checkStationReceipt(
    ctx,
    authInfo.actorKey,
    args.operationId,
    request,
  );
  if (receipt.replay) return;

  const station = ctx.db.stationInstance.stationId.find(args.stationId);
  if (!station || station.lifecycle !== "active")
    fail("Active hosted station required");

  const container = ctx.db.inventoryContainer.id.find(args.containerId);
  const rootScope = ctx.db.inventoryContainerScope.containerId.find(
    args.containerId,
  );
  if (
    !container ||
    !rootScope ||
    rootScope.rootKind !== "instance" ||
    rootScope.lifecycle !== "active" ||
    rootScope.rootContainerId !== args.containerId ||
    rootScope.instanceId !== station.constructionInstanceId
  )
    fail("Target container must be an active root container on this station");

  const containerPolicy = ctx.db.stationContainerPolicy.containerId.find(
    args.containerId,
  );
  if (containerPolicy && containerPolicy.stationId !== station.stationId)
    fail("Container policy belongs to another station");

  const transferPolicy: StationContainerTransferPolicy =
    containerPolicy &&
    isStationContainerTransferPolicy(containerPolicy.transferPolicy)
      ? containerPolicy.transferPolicy
      : "read_only";
  const roomRow = containerPolicy?.roomId
    ? ctx.db.stationRoomPolicy.id.find(
        stationRoomPolicyId(station.stationId, containerPolicy.roomId),
      )
    : undefined;
  const roomAccessPolicy: StationRoomAccessPolicy =
    roomRow && isStationRoomAccessPolicy(roomRow.accessPolicy)
      ? roomRow.accessPolicy
      : "public";

  const decision = evaluateStationContainerTransfer({
    transferPolicy,
    roomAccessPolicy,
    roomLesseeCharacterId: roomRow?.lesseeCharacterId || undefined,
    containerLesseeCharacterId: containerPolicy?.lesseeCharacterId || undefined,
    actorCharacterId: authInfo.actorKey,
    actorRole: "staff",
    intent: "restock",
    unitPriceCredits: containerPolicy?.unitPriceCredits ?? 0n,
  });
  if (!decision.ok) fail(`${decision.code}: ${decision.message}`);

  const currentRevision = effectiveContainerRevision(
    ctx,
    container.id,
    rootScope.revision,
  );
  if (currentRevision !== args.expectedContainerRevision)
    fail("Stale station container revision");

  const defs = itemDefinitions(ctx);
  const definitionIds = parseDefinitionIds(args.definitionIdsJson, defs);
  const newDefinitions = definitionIds.map((id) => defs.preview(id));

  const members = [
    ...ctx.db.inventoryItemMembership.by_root.filter(container.id),
  ];
  const existing = members
    .map((m) => ctx.db.inventoryItem.id.find(m.itemId))
    .filter((i): i is NonNullable<typeof i> => !!i);
  const nestedContainers = [
    ...ctx.db.inventoryContainerScope.by_root.filter(container.id),
  ].length;
  const newStorage = newDefinitions.filter((d) => d.storage).length;
  if (existing.length + definitionIds.length > SCOPED_INVENTORY_LIMITS.items)
    fail("Container item budget exceeded");
  if (nestedContainers + newStorage > SCOPED_INVENTORY_LIMITS.containers)
    fail("Container budget exceeded");
  const totalMassKg =
    existing.reduce(
      (sum, item) => sum + defs.item(item).massKg * (item.quantity ?? 1),
      0,
    ) + newDefinitions.reduce((sum, def) => sum + def.massKg, 0);
  if (totalMassKg > container.maxMassKg + 1e-8)
    fail("Container mass limit exceeded");

  const slotPolicyRow = ctx.db.inventoryContainerSlotPolicy?.containerId?.find(
    container.id,
  );
  const activeSlotPolicy = slotPolicyRow
    ? parseContainerSlotPolicy(slotPolicyRow.policyJson, container)
    : undefined;

  let placements: {
    definitionId: string;
    x: number;
    y: number;
    rotated: boolean;
  }[];

  if (activeSlotPolicy) {
    const existingTopLevel = existing.filter(
      (i) => i.containerId === container.id,
    );
    const slotPlan = planSlotPolicyStock(
      { width: container.width, height: container.height },
      activeSlotPolicy,
      existingTopLevel,
      newDefinitions,
      (item) => defs.item(item),
    );
    if (!slotPlan.ok) fail(`${slotPlan.code}: ${slotPlan.message}`);
    placements = slotPlan.placements.map((p) => ({
      definitionId: p.definitionId,
      x: p.x,
      y: p.y,
      rotated: p.rotated,
    }));
  } else {
    const occupied = existing
      .filter((i) => i.containerId === container.id)
      .map((i) => {
        const d = defs.item(i);
        return {
          locker: 0,
          x: i.x,
          y: i.y,
          width: i.rotated ? d.height : d.width,
          height: i.rotated ? d.width : d.height,
        };
      });
    const ordered = newDefinitions
      .map((d, index) => ({ ...d, index }))
      .sort(
        (a, b) => b.width * b.height - a.width * a.height || a.index - b.index,
      );
    let packed: ReturnType<typeof packArmorIssue>["placements"];
    try {
      packed = packArmorIssue(
        ordered,
        container.width,
        container.height,
        1,
        occupied,
      ).placements;
    } catch {
      fail("No room for these items in the station container");
    }
    placements = ordered.map((d, i) => ({
      definitionId: d.id,
      x: packed[i]!.x,
      y: packed[i]!.y,
      rotated: false,
    }));
  }

  const nextRevision = currentRevision + 1n;
  ctx.db.inventoryContainerScope.containerId.update({
    ...rootScope,
    revision: nextRevision,
  });
  const cargoRow = ctx.db.shipCargoContainer?.id?.find(container.id);
  if (cargoRow) {
    ctx.db.shipCargoContainer.id.update({
      ...cargoRow,
      revision: nextRevision,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }

  for (const placed of placements) {
    const itemId = ctx.newUuidV4().toString();
    if (
      ctx.db.inventoryItem.id.find(itemId) ||
      ctx.db.inventoryContainer.id.find(itemId)
    )
      fail("Item identity exists");
    const definition = defs.stage(itemId, placed.definitionId);
    ctx.db.inventoryItem.insert({
      id: itemId,
      characterId: "",
      definitionId: placed.definitionId,
      containerId: container.id,
      equipmentSlot: "",
      x: placed.x,
      y: placed.y,
      rotated: placed.rotated,
      quantity: 1,
    });
    commitPin(ctx, defs, itemId);
    ctx.db.inventoryItemMembership.insert({
      itemId,
      revision: 1n,
      containerId: container.id,
      rootContainerId: container.id,
      rootCharacterId: "",
    });
    if (definition.storage) {
      const childId = ctx.newUuidV4().toString();
      ctx.db.inventoryContainer.insert({
        ...container,
        id: childId,
        parentItemId: itemId,
        name: `${definition.name} storage`,
        width: definition.storage.width,
        height: definition.storage.height,
        maxMassKg: definition.storage.maxMassKg,
      });
      ctx.db.inventoryContainerScope.insert({
        ...rootScope,
        containerId: childId,
        rootContainerId: container.id,
        revision: 1n,
      });
    }
  }

  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: authInfo.actorKey,
    stationId: station.stationId,
    operationId: args.operationId,
    kind: "restock",
    request,
    targetId: container.id,
    creditsDelta: 0n,
    resultingRevision: nextRevision,
  });
}

// ---------------------------------------------------------------------------
// Filtered actor-scoped public views (never expose private base tables)
// ---------------------------------------------------------------------------

/** Public station metadata for the actor's current star system. */
export function visibleStationInstances(ctx: ReadContext) {
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  const admission = ctx.db.stationVisitorAdmission?.characterId?.find(actor.id);
  const admittedStation = admission
    ? ctx.db.stationInstance?.stationId?.find(admission.stationId)
    : undefined;
  const systemId =
    ctx.db.worldAdmission?.characterId?.find(actor.id)?.systemId ??
    ctx.db.evaBody?.characterId?.find(actor.id)?.systemId ??
    shipMotionOf(ctx.db, actor.shipId)?.systemId ??
    admittedStation?.systemId;
  if (!systemId) return [];

  const results = [];
  for (const station of ctx.db.stationInstance.by_system.filter(systemId)) {
    if (station.lifecycle !== "active") continue;
    results.push({
      stationId: station.stationId,
      constructionInstanceId: station.constructionInstanceId,
      systemId: station.systemId,
      templateId: station.templateId,
      templateRevision: station.templateRevision,
      name: station.name,
      factionId: station.factionId,
      x: station.x,
      y: station.y,
      dockingRadiusM: station.dockingRadiusM,
      maxRootsPerQuery: station.maxRootsPerQuery,
      starterRespawn: station.starterRespawn,
      revision: station.revision,
    });
    if (results.length >= MAX_VISIBLE_STATIONS) break;
  }
  return results;
}

/** Current actor's active station visitor admission. */
export function ownStationAdmission(ctx: ReadContext) {
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  const admission = ctx.db.stationVisitorAdmission.characterId.find(actor.id);
  if (!admission || !admission.owner.isEqual(ctx.sender)) return [];
  return [
    {
      characterId: admission.characterId,
      stationId: admission.stationId,
      constructionInstanceId: admission.constructionInstanceId,
      visitId: admission.visitId,
      role: admission.role,
      admittedVia: admission.admittedVia,
      admittedAtMicros: admission.admittedAtMicros,
      revision: admission.revision,
    },
  ];
}

/**
 * Bounded container commerce/transfer policies for rooms the actor is admitted to.
 * Redacts other players' lessee UUIDs into a boolean `isLessee` for the requesting actor.
 */
export function reachableStationContainerPolicies(ctx: ReadContext) {
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  const admission = ctx.db.stationVisitorAdmission.characterId.find(actor.id);
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    !location ||
    location.visitId !== admission.visitId ||
    location.instanceId !== admission.constructionInstanceId ||
    !isStationActorRole(admission.role) ||
    !isStationAdmissionSource(admission.admittedVia)
  )
    return [];
  const station = ctx.db.stationInstance.stationId.find(admission.stationId);
  if (
    !station ||
    station.lifecycle !== "active" ||
    station.constructionInstanceId !== location.instanceId
  )
    return [];

  const roots = [
    ...ctx.db.inventoryContainerScope.by_instance_deck.filter([
      location.instanceId,
      location.deckId,
    ]),
  ].filter(
    (m) => m.rootContainerId === m.containerId && m.lifecycle === "active",
  );
  const boundedRoots = selectBoundedStationRoots(roots, {
    actorX: actor.localX,
    actorY: actor.localY,
    maxRadiusM: STATION_HOSTING_LIMITS.defaultQueryRadiusM,
    maxRoots: station.maxRootsPerQuery,
  });

  const out = [];
  for (const root of boundedRoots) {
    const policy = ctx.db.stationContainerPolicy.containerId.find(
      root.containerId,
    );
    if (!policy || policy.stationId !== station.stationId) continue;
    const roomRow = policy.roomId
      ? ctx.db.stationRoomPolicy.id.find(
          stationRoomPolicyId(station.stationId, policy.roomId),
        )
      : undefined;
    const roomAccessPolicy: StationRoomAccessPolicy =
      roomRow && isStationRoomAccessPolicy(roomRow.accessPolicy)
        ? roomRow.accessPolicy
        : "public";
    const roomCheck = canAccessStationRoom(
      roomAccessPolicy,
      admission.role,
      roomRow?.lesseeCharacterId || undefined,
      actor.id,
      admission.admittedVia,
    );
    if (!roomCheck.allowed) continue;
    if (policy.transferPolicy === "staff_only" && admission.role !== "staff")
      continue;
    const effectiveLessee =
      policy.lesseeCharacterId || roomRow?.lesseeCharacterId || "";
    const isLessee = Boolean(effectiveLessee) && effectiveLessee === actor.id;
    if (
      policy.transferPolicy === "lessee_only" &&
      admission.role !== "staff" &&
      !isLessee
    )
      continue;
    out.push({
      containerId: policy.containerId,
      stationId: policy.stationId,
      roomId: policy.roomId,
      roomAccessPolicy,
      transferPolicy: policy.transferPolicy,
      unitPriceCredits: policy.unitPriceCredits,
      isLessee,
      revision: policy.revision,
    });
  }
  return out;
}

/** Actor's own credit wallet balance only. */
export function ownCharacterWallet(ctx: ReadContext) {
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  const wallet = ctx.db.characterWallet.characterId.find(actor.id);
  if (!wallet || !wallet.owner.isEqual(ctx.sender)) {
    return [
      {
        characterId: actor.id,
        credits: 0n,
        revision: 0n,
      },
    ];
  }
  return [
    {
      characterId: wallet.characterId,
      credits: wallet.credits,
      revision: wallet.revision,
    },
  ];
}
