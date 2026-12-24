/**
 * What a visit to a hosted station lets a player see, open and enter (#246), and the
 * receipts that shops, jobs and docking share.
 *
 * The actions that made such stations and visits are gone (#941): the stations of today
 * are in `station-plan.ts` and `station-visit.ts`. Saved rows keep their rules. All base
 * tables stay private (`station-hosting-tables.ts`); clients read only the views here.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import {
  STATION_HOSTING_LIMITS,
  canAccessStationRoom,
  isStationActorRole,
  isStationAdmissionSource,
  isStationRoomAccessPolicy,
  selectBoundedStationRoots,
  type StationRoomAccessPolicy,
} from "@sidereal/sim/station-hosting";
import { compileLayout } from "@sidereal/sim/layout-compiler";
import type { ConstructionDocument } from "@sidereal/content/construction";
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
