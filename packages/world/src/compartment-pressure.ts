/**
 * Server-authoritative prefab compartment atmosphere pressure (#187).
 *
 * Private tables (`prefab_compartment_atmosphere`, `compartment_vent_receipt`),
 * actor-filtered public view `own_ship_atmosphere`, `cycleShipVent` reducer with
 * ACL + CAS + idempotency, `stepShipAtmospheres(ctx)` tick helper, and
 * `isCharacterInVacuumInterior(ctx, characterId)` exposure helper.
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
  COMPARTMENT_PRESSURE,
  connectedUnsealedRooms,
  isBreathablePressure,
  stepCompartmentNetwork,
  stepCompartmentPressure,
  vacuumExposureSeverity,
  type CompartmentAirLink,
  type VacuumExposureSeverity,
} from "@sidereal/sim/compartment-pressure";
import { G } from "@sidereal/content/construction-grammar";
import {
  deriveInterior,
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { AUTO_DOOR_APPROACH_M } from "@sidereal/sim/interior-visibility";
import { hullHoles } from "@sidereal/sim/hull-holes";
import { voxelToMetresCenter } from "@sidereal/sim/ship-voxel-damage";
import {
  logicDoorOpen,
  shipPrefabBinding,
  type ShipPrefabBinding,
} from "./ship-logic";
import { POWER_STEP_SECONDS } from "@sidereal/sim/ship-power";
import { openToStationAir } from "./station-berths";
import {
  airlockFieldPowered,
  compartmentAtmosphereId,
  touchShipAtmosphere,
} from "./airlock-field";
import { readSamples } from "./ship-instruments";
import { airPowerReady } from "./ship-power";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { acceptedStationVisitorAccess } from "./construction-passenger-views";
import {
  isRoomNameVisible,
  resolveInteriorVisibility,
} from "./interior-visibility";
import {
  allShipRests,
  noteSafetyChecked,
  safetyCheckDue,
  setShipRest,
  shipRestOf,
  wakeShipAir,
  warnUnwokenDrift,
} from "./ship-rest";
export { compartmentAtmosphereId } from "./airlock-field";
export { shipAtmosphereProjection } from "./compartment-pressure-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;

const MAX_STEP_ROWS = 4096;
const MAX_STEP_SECONDS = 5;
const MAX_RECEIPTS_PER_ACTOR = 128;
/** Margin outside a room's inner rect to catch breached exterior hull wall voxels (m). */
const HULL_BREACH_MARGIN_M = 0.5;
const FLOOR_BREACH_MAX_Z_M = 0.25;
const ROOF_BREACH_MIN_Z_M = 2.25;

interface CompartmentRoomGeometry {
  readonly id: string;
  readonly bounds: readonly [number, number, number, number];
  readonly areaM2: number;
}

interface CompartmentInteriorDoor {
  readonly doorId: string;
  readonly openingId: string;
  readonly a: string;
  readonly b: string;
  readonly widthM: number;
  readonly center: readonly [number, number];
}

interface CompartmentGeometry {
  readonly rooms: readonly CompartmentRoomGeometry[];
  readonly openEdges: readonly CompartmentAirLink[];
  readonly interiorDoors: readonly CompartmentInteriorDoor[];
  readonly logicDoorIds: ReadonlySet<string>;
  readonly remappedOpeningId: ReadonlyMap<string, string>;
}

const geometryCache = new WeakMap<ShipPrefabDocumentV1, CompartmentGeometry>();

interface VoxelBreachSummary {
  readonly hullLeakCells: ReadonlyMap<string, number>;
  readonly breachLinks: readonly CompartmentAirLink[];
}

interface VoxelBreachCacheEntry {
  readonly revision: bigint;
  readonly summary: VoxelBreachSummary;
}

const voxelBreachCache = new Map<string, VoxelBreachCacheEntry>();
const shipLastStep = new Map<string, bigint>();
const FIRST_STEP_IDLE_CAP_SECONDS = 0.05;

/** Drop the cached hull-voxel breach summary for a ship when its damage rows change (#892). */
export function invalidateShipVoxelBreaches(shipId?: string) {
  if (shipId === undefined) {
    voxelBreachCache.clear();
    shipLastStep.clear();
  } else {
    voxelBreachCache.delete(shipId);
  }
}

/** Read-only cache inspection for real-module tests (#892). */
export function isShipVoxelBreachCached(shipId: string): boolean {
  return voxelBreachCache.has(shipId);
}

/** Last world-step timestamp recorded for a ship's atmosphere, for real-module tests (#892). */
export function shipLastAtmosphereStep(shipId: string): bigint | undefined {
  return shipLastStep.get(shipId);
}

function zero(n: number) {
  return Math.round(n * 1e9) / 1e9 + 0;
}

function compartmentGeometry(binding: ShipPrefabBinding): CompartmentGeometry {
  const cached = geometryCache.get(binding.doc);
  if (cached) return cached;
  const [ox, oy] = prefabOrigin(binding.doc);
  const toShip = (p: readonly [number, number]): [number, number] => [
    zero(-(p[1] - oy)),
    zero(p[0] - ox),
  ];
  const rooms: CompartmentRoomGeometry[] = binding.doc.rooms.map((room) => {
    const a = toShip([room.rect[0], room.rect[1]]);
    const b = toShip([room.rect[2], room.rect[3]]);
    const x0 = Math.min(a[0], b[0]);
    const y0 = Math.min(a[1], b[1]);
    const x1 = Math.max(a[0], b[0]);
    const y1 = Math.max(a[1], b[1]);
    return {
      id: room.id,
      bounds: [x0, y0, x1, y1] as const,
      areaM2: Math.max(1, zero((x1 - x0) * (y1 - y0))),
    };
  });

  // Non-sealing edges (open edges, half walls) permanently connect rooms.
  const planRoomAt = (x: number, y: number) =>
    binding.doc.rooms.find(
      (r) =>
        r.deck === 0 &&
        x >= r.rect[0] &&
        x < r.rect[2] &&
        y >= r.rect[1] &&
        y < r.rect[3],
    );
  const openMap = new Map<string, { a: string; b: string; widthM: number }>();
  for (const edge of binding.doc.edges) {
    if (edge.deck !== 0 || G.edgeTypes[edge.type]?.seals) continue;
    const dx = edge.b[0] - edge.a[0];
    const dy = edge.b[1] - edge.a[1];
    const len = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.round(len));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const mx = edge.a[0] + dx * ((t0 + t1) / 2);
      const my = edge.a[1] + dy * ((t0 + t1) / 2);
      const nx = Math.abs(dy) < 1e-6 ? 0 : 0.5;
      const ny = Math.abs(dy) < 1e-6 ? 0.5 : 0;
      const r1 = planRoomAt(mx + nx, my + ny);
      const r2 = planRoomAt(mx - nx, my - ny);
      if (!r1 || !r2 || r1.id === r2.id) continue;
      const [a, b] = r1.id < r2.id ? [r1.id, r2.id] : [r2.id, r1.id];
      const segW = len / steps;
      const key = `${a}|${b}`;
      const prev = openMap.get(key);
      if (prev) prev.widthM += segW;
      else openMap.set(key, { a, b, widthM: segW });
    }
  }
  const openEdges: CompartmentAirLink[] = [...openMap.values()].map((e) => ({
    a: e.a,
    b: e.b,
    widthM: zero(e.widthM),
  }));

  const interior = deriveInterior(binding.doc, 0, binding.catalog);
  const interiorDoors: CompartmentInteriorDoor[] = [];
  for (const door of interior.doors) {
    if (door.exterior) continue;
    const [r0, r1] = door.rooms;
    if (!r0 || !r1 || r0 === r1) continue;
    const a = toShip(door.a);
    const b = toShip(door.b);
    const widthM = Math.max(0.5, zero(Math.hypot(b[0] - a[0], b[1] - a[1])));
    interiorDoors.push({
      doorId: door.id,
      openingId: `opening-${door.id}`,
      a: r0,
      b: r1,
      widthM,
      center: [zero((a[0] + b[0]) / 2), zero((a[1] + b[1]) / 2)],
    });
  }

  const logicDoorIds = new Set(
    (binding.logic?.doors ?? []).map((d) => d.doorId),
  );
  const remappedOpeningId = new Map(
    (binding.logic?.doors ?? [])
      .filter((d) => d.openingId !== null)
      .map((d) => [d.doorId, d.openingId!]),
  );
  const geo: CompartmentGeometry = {
    rooms,
    openEdges,
    interiorDoors,
    logicDoorIds,
    remappedOpeningId,
  };
  geometryCache.set(binding.doc, geo);
  return geo;
}

function pointInAnyRoom(
  rooms: readonly CompartmentRoomGeometry[],
  x: number,
  y: number,
): boolean {
  for (const room of rooms) {
    const [x0, y0, x1, y1] = room.bounds;
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) return true;
  }
  return false;
}

/**
 * Open unshielded exterior doors for `binding.shipId` (O(exterior doors)).
 */
function openOuterDoorBreaches(
  ctx: Pick<ReadContext, "db"> & { timestamp?: Context["timestamp"] },
  binding: ShipPrefabBinding,
): Set<string> {
  const breached = new Set<string>();
  if (binding.logic && ctx.db.shipLogicState) {
    for (const entry of binding.eva.entries) {
      if (!entry.room) continue;
      if (
        logicDoorOpen(ctx.db, binding, entry.id) &&
        !openToStationAir(ctx.db, binding.shipId, entry.id) &&
        !airlockFieldPowered(ctx, binding, entry.id)
      ) {
        breached.add(entry.room);
      }
    }
  }
  return breached;
}

/**
 * Holes in the hull (how many per room) and breached interior
 * partition links, cached per ship. Whoever changes the ship's damage rows calls
 * `invalidateShipVoxelBreaches` for that ship; damage to other ships does not matter (#892).
 * Only `stepShipAtmospheres` sets `allowCacheWrite = true`, so a user reducer
 * that throws and rolls back its DB writes can never leave rolled-back state
 * in module memory.
 */
function shipVoxelBreaches(
  db: ReadContext["db"],
  binding: ShipPrefabBinding,
  geo: CompartmentGeometry,
  allowCacheWrite = false,
): VoxelBreachSummary {
  const table = db.shipVoxelDamage;
  if (!table?.by_ship) return { hullLeakCells: new Map(), breachLinks: [] };
  const cached = voxelBreachCache.get(binding.shipId);
  if (cached?.revision === binding.revision) return cached.summary;

  const hullLeakCells = new Map<string, number>();
  const breachLinks: CompartmentAirLink[] = [];
  const partitionHoles = new Set<string>();
  for (const row of hullHoles(table.by_ship.filter(binding.shipId))) {
    if (row.deckIndex !== 0) continue;
    const [cx, cy, cz] = voxelToMetresCenter(row);
    const touching: string[] = [];
    for (const room of geo.rooms) {
      const [x0, y0, x1, y1] = room.bounds;
      if (
        cx >= x0 - HULL_BREACH_MARGIN_M &&
        cx <= x1 + HULL_BREACH_MARGIN_M &&
        cy >= y0 - HULL_BREACH_MARGIN_M &&
        cy <= y1 + HULL_BREACH_MARGIN_M
      ) {
        touching.push(room.id);
      }
    }
    if (touching.length === 0) continue;
    const isHullBoundary =
      cz <= FLOOR_BREACH_MAX_Z_M ||
      cz >= ROOF_BREACH_MIN_Z_M ||
      !pointInAnyRoom(geo.rooms, cx + HULL_BREACH_MARGIN_M, cy) ||
      !pointInAnyRoom(geo.rooms, cx - HULL_BREACH_MARGIN_M, cy) ||
      !pointInAnyRoom(geo.rooms, cx, cy + HULL_BREACH_MARGIN_M) ||
      !pointInAnyRoom(geo.rooms, cx, cy - HULL_BREACH_MARGIN_M);
    if (isHullBoundary) {
      for (const id of touching)
        hullLeakCells.set(id, (hullLeakCells.get(id) ?? 0) + 1);
    } else if (touching.length >= 2) {
      for (let i = 0; i < touching.length; i++) {
        for (let j = i + 1; j < touching.length; j++) {
          const [a, b] =
            touching[i]! < touching[j]!
              ? [touching[i]!, touching[j]!]
              : [touching[j]!, touching[i]!];
          const key = `${a}|${b}`;
          if (!partitionHoles.has(key)) {
            partitionHoles.add(key);
            breachLinks.push({ a, b, widthM: 0.75 });
          }
        }
      }
    }
  }
  const summary: VoxelBreachSummary = { hullLeakCells, breachLinks };
  if (allowCacheWrite) {
    voxelBreachCache.set(binding.shipId, {
      revision: binding.revision,
      summary,
    });
  }
  return summary;
}

/** Same exterior holes and airlock fields as the pressure solver. */
export function shipAirLeaks(db: ReadContext["db"], shipId: string) {
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) return 0;
  const { openOuterDoors, hullLeakCells } = directShipBreaches(
    { db },
    binding,
    compartmentGeometry(binding),
  );
  let lost = openOuterDoors.size;
  for (const [room, cells] of hullLeakCells)
    if (!openOuterDoors.has(room))
      lost += Math.min(1, cells / COMPARTMENT_PRESSURE.fullLeakHullCells);
  return lost;
}

function directShipBreaches(
  ctx: Pick<ReadContext, "db"> & { timestamp?: Context["timestamp"] },
  binding: ShipPrefabBinding,
  geo: CompartmentGeometry,
  allowCacheWrite = false,
): {
  openOuterDoors: Set<string>;
  hullLeakCells: ReadonlyMap<string, number>;
  breachLinks: readonly CompartmentAirLink[];
} {
  const openOuterDoors = openOuterDoorBreaches(ctx, binding);
  const { hullLeakCells, breachLinks } = shipVoxelBreaches(
    ctx.db,
    binding,
    geo,
    allowCacheWrite,
  );
  return { openOuterDoors, hullLeakCells, breachLinks };
}

/**
 * Open room-to-room air passages on `binding.shipId`:
 * - Non-sealing plan edges (open / half-wall)
 * - Open explicit `constructionDoor` rows (`fraction > 0`)
 * - Open `shipLogic` interior doors
 * - Automatic proximity interior doors with an aboard character within `AUTO_DOOR_APPROACH_M`
 * - Breached interior partition holes
 */
function openAirLinks(
  db: ReadContext["db"],
  binding: ShipPrefabBinding,
  geo: CompartmentGeometry,
  breachLinks: readonly CompartmentAirLink[],
): CompartmentAirLink[] {
  const links: CompartmentAirLink[] = [...geo.openEdges, ...breachLinks];
  if (geo.interiorDoors.length === 0) return links;

  const constructionDoors = new Map<string, boolean>();
  if (db.constructionDoor?.by_instance) {
    let scanned = 0;
    for (const door of db.constructionDoor.by_instance.filter(binding.shipId)) {
      if (++scanned > 256) break;
      constructionDoors.set(door.id, door.fraction > 0);
    }
  }
  const { logicDoorIds, remappedOpeningId } = geo;

  let aboardBodies: [number, number][] | undefined;
  const readAboardBodies = () => {
    if (aboardBodies) return aboardBodies;
    aboardBodies = [];
    if (db.constructionLocation?.by_instance && db.character?.id) {
      let scanned = 0;
      for (const loc of db.constructionLocation.by_instance.filter(
        binding.shipId,
      )) {
        if (++scanned > 256) break;
        if (db.evaBody?.characterId?.find(loc.characterId)) continue;
        const c = db.character.id.find(loc.characterId);
        if (c?.connected && c.shipId === binding.shipId)
          aboardBodies.push([c.localX, c.localY]);
      }
    } else if (db.character?.by_ship) {
      let scanned = 0;
      for (const c of db.character.by_ship.filter(binding.shipId)) {
        if (++scanned > 256) break;
        if (c.connected && !db.evaBody?.characterId?.find(c.id))
          aboardBodies.push([c.localX, c.localY]);
      }
    }
    return aboardBodies;
  };

  for (const door of geo.interiorDoors) {
    const mapped = remappedOpeningId.get(door.doorId);
    const explicit =
      (mapped !== undefined ? constructionDoors.get(mapped) : undefined) ??
      constructionDoors.get(door.openingId) ??
      constructionDoors.get(door.doorId);
    let open = false;
    if (explicit !== undefined) {
      open = explicit;
    } else if (logicDoorIds.has(door.doorId) && db.shipLogicState) {
      open = !!logicDoorOpen(db, binding, door.doorId);
    } else {
      for (const [bx, by] of readAboardBodies()) {
        if (
          Math.hypot(bx - door.center[0], by - door.center[1]) <
          AUTO_DOOR_APPROACH_M
        ) {
          open = true;
          break;
        }
      }
    }
    if (open) links.push({ a: door.a, b: door.b, widthM: door.widthM });
  }
  return links;
}

function fail(message: string): never {
  throw new SenderError(message);
}

function connectedActor(ctx: Pick<Context, "db" | "sender">): CharacterRow {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Connected character required");
  return actor;
}

function canControlShipVent(
  ctx: ReadContext,
  shipId: string,
  actor: Pick<CharacterRow, "id" | "shipId">,
  nowMicros: bigint,
): boolean {
  const ship = ctx.db.ship.id.find(shipId);
  if (!ship) return false;
  if (ship.owner.isEqual(ctx.sender)) return true;
  if (ctx.db.shipInventoryGrant?.by_grantee) {
    let count = 0;
    for (const grant of ctx.db.shipInventoryGrant.by_grantee.filter(
      ctx.sender,
    )) {
      if (++count > 128) break;
      if (
        grant.shipId === shipId &&
        grant.granteeOwner.isEqual(ctx.sender) &&
        grant.granteeId === actor.id &&
        !grant.revoked &&
        (nowMicros === 0n || grant.expiresMicros > nowMicros)
      )
        return true;
    }
  }
  const visit = ctx.db.constructionPassengerVisit?.characterId.find(actor.id);
  if (
    visit?.shipId === shipId &&
    actor.shipId === shipId &&
    acceptedPassengerAccess(ctx, actor.id, nowMicros || undefined).readInterior
  )
    return true;
  return false;
}

function isCompartmentPowered(
  ctx: { db: ReadContext["db"]; timestamp?: Context["timestamp"] },
  shipId: string,
  fallback = true,
): boolean {
  if (!ctx.db.shipPowerInstallation?.shipId.find(shipId)) return fallback;
  return airPowerReady(ctx, shipId);
}

export function isCompartmentSealed(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  compartmentId: string,
): boolean {
  if (!ctx.db.constructionInstance) return true;
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return true;
  const geo = compartmentGeometry(binding);
  const { openOuterDoors, hullLeakCells, breachLinks } = directShipBreaches(
    ctx,
    binding,
    geo,
  );
  const unsealed = new Set(openOuterDoors);
  for (const [roomId, cells] of hullLeakCells)
    if (cells > 0) unsealed.add(roomId);
  if (unsealed.size === 0) return true;
  if (unsealed.has(compartmentId)) return false;
  const links = openAirLinks(ctx.db, binding, geo, breachLinks);
  if (links.length === 0) return true;
  return !connectedUnsealedRooms(
    geo.rooms.map((r) => r.id),
    links,
    unsealed,
  ).has(compartmentId);
}

/** Shots have opened the hull, and a room behind it has lost its air. An open door is no such thing. */
export const hullLostItsAir = (
  ctx: Pick<ReadContext, "db">,
  shipId: string,
): boolean => {
  const binding = shipPrefabBinding(ctx.db, shipId);
  return (
    !!binding &&
    [
      ...(ctx.db.prefabCompartmentAtmosphere?.by_ship.filter(shipId) ?? []),
    ].some(({ pressureKpa }) => !isBreathablePressure(pressureKpa)) &&
    directShipBreaches(ctx, binding, compartmentGeometry(binding)).hullLeakCells
      .size > 0
  );
};

/**
 * Invalidate cached voxel breaches and ensure any room breached by hull voxel
 * damage has an atmosphere row so the next world step tracks its leak (#892).
 */
export function trackHullBreach(ctx: Context, shipId: string) {
  invalidateShipVoxelBreaches(shipId);
  wakeShipAir(ctx.db, shipId);
  const table = ctx.db.prefabCompartmentAtmosphere;
  if (!table || !ctx.db.constructionInstance) return;
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return;
  const geo = compartmentGeometry(binding);
  const { hullLeakCells } = shipVoxelBreaches(ctx.db, binding, geo);
  if (hullLeakCells.size === 0) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const powered = isCompartmentPowered({ db: ctx.db }, shipId, true);
  touchShipAtmosphere(ctx, shipId);
  for (const roomId of hullLeakCells.keys()) {
    const id = compartmentAtmosphereId(shipId, roomId);
    const existing = table.id.find(id);
    if (!existing) {
      table.insert({
        id,
        shipId,
        compartmentId: roomId,
        pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
        vented: false,
        powered,
        revision: 0n,
        updatedMicros: now,
      });
    } else if (
      existing.pressureKpa === COMPARTMENT_PRESSURE.nominalKpa &&
      existing.updatedMicros !== now
    ) {
      // The leak starts now. A room that already leaks keeps its clock.
      table.id.update({ ...existing, updatedMicros: now });
    }
  }
}

function pressureAt(
  row: { pressureKpa: number; vented: boolean; updatedMicros: bigint },
  now: bigint,
  sealed: boolean,
  powered: boolean,
  recovery: number,
) {
  if (row.updatedMicros <= 0n || now <= row.updatedMicros)
    return row.pressureKpa;
  // Stable rows are not rewritten every tick. Never charge the first
  // unshielded tick for time spent safely at nominal pressure.
  const limit =
    !sealed &&
    !row.vented &&
    row.pressureKpa === COMPARTMENT_PRESSURE.nominalKpa
      ? POWER_STEP_SECONDS
      : MAX_STEP_SECONDS;
  return stepCompartmentPressure(
    row.pressureKpa,
    row.vented,
    sealed,
    Math.min(limit, Number(now - row.updatedMicros) / 1e6),
    powered,
    recovery,
  );
}

export interface CycleShipVentArgs {
  shipId: string;
  compartmentId: string;
  vented: boolean;
  expectedRevision: bigint;
  operationId: string;
}

/**
 * Toggle a compartment's vent valve (depressurize / seal & repressurize).
 * Validates ship owner/crew ACL, compartment validity, CAS expectedRevision,
 * and `operationId` idempotency receipt.
 */
export function cycleShipVent(ctx: Context, args: CycleShipVentArgs) {
  const actor = connectedActor(ctx);
  if (!/^[A-Za-z0-9:_-]{1,96}$/.test(args.operationId))
    fail("Invalid vent operation ID");
  if (!/^[A-Za-z0-9:_-]{1,64}$/.test(args.compartmentId))
    fail("Invalid compartment ID");

  const receiptId = JSON.stringify([actor.id, args.operationId]);
  const request = JSON.stringify([
    "cycle-ship-vent-v1",
    args.shipId,
    args.compartmentId,
    args.vented,
    args.expectedRevision.toString(),
  ]);
  const prior = ctx.db.compartmentVentReceipt.id.find(receiptId);
  if (prior) {
    if (prior.request !== request)
      fail("Operation ID reused with a different request");
    return;
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!canControlShipVent(ctx, args.shipId, actor, now))
    fail("Ship compartment access denied");

  const binding = ctx.db.constructionInstance
    ? shipPrefabBinding(ctx.db, args.shipId)
    : null;
  if (
    binding &&
    binding.doc.rooms.length > 0 &&
    !binding.doc.rooms.some((r) => r.id === args.compartmentId)
  )
    fail(`Unknown ship compartment: ${args.compartmentId}`);

  const id = compartmentAtmosphereId(args.shipId, args.compartmentId);
  const existing = ctx.db.prefabCompartmentAtmosphere.id.find(id);
  const currentRevision = existing?.revision ?? 0n;
  if (currentRevision !== args.expectedRevision)
    fail("Compartment atmosphere revision conflict");

  const powered = isCompartmentPowered(
    ctx,
    args.shipId,
    existing?.powered ?? true,
  );
  const sealed = isCompartmentSealed(ctx, args.shipId, args.compartmentId);
  const pressureKpa = existing
    ? pressureAt(
        existing,
        now,
        sealed,
        powered,
        readSamples(ctx.db, args.shipId)?.air?.recovery ?? 1,
      )
    : COMPARTMENT_PRESSURE.nominalKpa;

  const nextRevision = currentRevision + 1n;
  const row = {
    id,
    shipId: args.shipId,
    compartmentId: args.compartmentId,
    pressureKpa,
    vented: args.vented,
    powered,
    revision: nextRevision,
    updatedMicros: now,
  };
  if (existing) ctx.db.prefabCompartmentAtmosphere.id.update(row);
  else ctx.db.prefabCompartmentAtmosphere.insert(row);
  wakeShipAir(ctx.db, args.shipId);

  const receipts = [
    ...ctx.db.compartmentVentReceipt.by_actor.filter(actor.id),
  ].sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1));
  while (receipts.length >= MAX_RECEIPTS_PER_ACTOR)
    ctx.db.compartmentVentReceipt.id.delete(receipts.shift()!.id);
  ctx.db.compartmentVentReceipt.insert({
    id: receiptId,
    actorId: actor.id,
    operationId: args.operationId,
    request,
    shipId: args.shipId,
    compartmentId: args.compartmentId,
    revision: nextRevision,
    createdMicros: now,
  });
}

/**
 * Scheduled world-tick step: advances compartment pressures smoothly over elapsed time,
 * exchanging air across open doors and open edges (#892).
 * Does NOT bump `revision` so passive ticks never conflict with `cycleShipVent` CAS.
 * Ships with all rooms settled at rest perform zero database writes.
 */
export function stepShipAtmospheres(ctx: Context) {
  if (!ctx.db.prefabCompartmentAtmosphere) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const tick = now / 50_000n;
  const restTable = (ctx.db as { shipRest?: unknown }).shipRest;
  if (restTable) {
    const total = Number(ctx.db.prefabCompartmentAtmosphere.count());
    if (total === 0) return;
    let restingRows = 0;
    for (const r of allShipRests(ctx.db)) {
      if (r.air && !safetyCheckDue(r.shipId, "air", tick))
        restingRows += r.airRows;
    }
    if (restingRows === total) return;
  }
  // This runs before the power solve of the same step, so the last solve is always one step old.
  // Read without a clock: a world step that comes late is not a power cut. With the clock every
  // late step took air through a powered airlock field and wrote each row twice (#758).
  const solved = { db: ctx.db };
  type AtmRow = NonNullable<
    ReturnType<Db["prefabCompartmentAtmosphere"]["id"]["find"]>
  >;
  const byShip = new Map<string, AtmRow[]>();
  let count = 0;
  for (const row of [...ctx.db.prefabCompartmentAtmosphere.iter()]) {
    if (++count > MAX_STEP_ROWS) break;
    let group = byShip.get(row.shipId);
    if (!group) byShip.set(row.shipId, (group = []));
    group.push(row);
  }

  for (const [shipId, rows] of byShip) {
    const rest = restTable ? shipRestOf(ctx.db, shipId) : undefined;
    const safetyDue = Boolean(rest?.air && safetyCheckDue(shipId, "air", tick));
    if (rest?.air && rest.airRows === rows.length && !safetyDue) continue;

    const recovery = readSamples(ctx.db, shipId)?.air?.recovery ?? 1;
    const binding = ctx.db.constructionInstance
      ? shipPrefabBinding(ctx.db, shipId)
      : null;
    if (!binding || binding.doc.rooms.length === 0) {
      let wrote = false;
      let steady = true;
      for (const row of rows) {
        const sealed = isCompartmentSealed(
          solved,
          row.shipId,
          row.compartmentId,
        );
        const powered = isCompartmentPowered(solved, row.shipId, row.powered);
        const nextPressure = pressureAt(row, now, sealed, powered, recovery);
        if (nextPressure !== row.pressureKpa || powered !== row.powered) {
          wrote = true;
          steady = false;
          ctx.db.prefabCompartmentAtmosphere.id.update({
            ...row,
            pressureKpa: nextPressure,
            powered,
            updatedMicros: now,
          });
        } else {
          const equilibrium =
            row.vented || !sealed
              ? row.pressureKpa === 0
              : !powered || row.pressureKpa === COMPARTMENT_PRESSURE.nominalKpa;
          if (!equilibrium) steady = false;
        }
      }
      if (restTable) {
        if (steady && !wrote) {
          noteSafetyChecked(shipId, "air", tick);
          setShipRest(ctx.db, shipId, { air: true, airRows: rows.length });
        } else {
          if (safetyDue || rest?.air) warnUnwokenDrift(shipId, "air");
          if (rest?.air)
            setShipRest(ctx.db, shipId, { air: false, airRows: 0 });
        }
      }
      continue;
    }

    const geo = compartmentGeometry(binding);
    const fallbackPowered = rows[0]?.powered ?? true;
    const powered = isCompartmentPowered(solved, shipId, fallbackPowered);
    const { openOuterDoors, hullLeakCells, breachLinks } = directShipBreaches(
      solved,
      binding,
      geo,
      true,
    );
    let fieldHeld = false;
    if (binding.logic && ctx.db.shipLogicState) {
      for (const entry of binding.eva.entries) {
        if (!entry.room) continue;
        if (
          logicDoorOpen(ctx.db, binding, entry.id) &&
          !openToStationAir(ctx.db, shipId, entry.id) &&
          airlockFieldPowered(solved, binding, entry.id)
        ) {
          fieldHeld = true;
          break;
        }
      }
    }

    // Fast path at rest: all tracked rows nominal, unvented, matching power, no open outer
    // door, and any small hull hole overpowered by life support.
    let anyHullLoss = false;
    for (const cells of hullLeakCells.values()) {
      const leakFraction = Math.min(
        1,
        cells / COMPARTMENT_PRESSURE.fullLeakHullCells,
      );
      if (
        !powered ||
        leakFraction >= 1 ||
        COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec * leakFraction >
          COMPARTMENT_PRESSURE.repressurizeRateKpaPerSec * recovery
      ) {
        anyHullLoss = true;
        break;
      }
    }
    const allRestingNominal =
      openOuterDoors.size === 0 &&
      !anyHullLoss &&
      rows.every(
        (r) =>
          !r.vented &&
          r.pressureKpa === COMPARTMENT_PRESSURE.nominalKpa &&
          r.powered === powered,
      );
    const prevStep = shipLastStep.get(shipId);
    shipLastStep.set(shipId, now);
    if (allRestingNominal) {
      if (restTable) {
        if (!fieldHeld && hullLeakCells.size === 0) {
          noteSafetyChecked(shipId, "air", tick);
          setShipRest(ctx.db, shipId, { air: true, airRows: rows.length });
        } else {
          if (safetyDue || rest?.air) warnUnwokenDrift(shipId, "air");
          if (rest?.air)
            setShipRest(ctx.db, shipId, { air: false, airRows: 0 });
        }
      }
      continue;
    }

    const rowByRoom = new Map(rows.map((r) => [r.compartmentId, r] as const));
    const links = openAirLinks(ctx.db, binding, geo, breachLinks);

    // Compute ship step duration from the freshest tracked timestamp.
    let newestMicros = 0n;
    let anyVentedOrLow = false;
    for (const r of rows) {
      if (r.updatedMicros > newestMicros) newestMicros = r.updatedMicros;
      if (r.vented || r.pressureKpa < COMPARTMENT_PRESSURE.nominalKpa)
        anyVentedOrLow = true;
    }
    const elapsedSec =
      newestMicros > 0n && now > newestMicros
        ? Number(now - newestMicros) / 1e6
        : 0;
    // Never charge idle time on the first step after a module publish/restart, or on the
    // first unshielded tick of a ship that had been resting at nominal pressure.
    const firstStepAfterIdle =
      (prevStep === undefined || now < prevStep) &&
      elapsedSec > MAX_STEP_SECONDS;
    const dtLimit = firstStepAfterIdle
      ? FIRST_STEP_IDLE_CAP_SECONDS
      : !anyVentedOrLow && (openOuterDoors.size > 0 || anyHullLoss)
        ? POWER_STEP_SECONDS
        : MAX_STEP_SECONDS;
    const dtSeconds = Math.min(dtLimit, elapsedSec);

    const networkRooms = geo.rooms.map((room) => {
      const stored = rowByRoom.get(room.id);
      const lostCells = hullLeakCells.get(room.id) ?? 0;
      const hullLeakFraction = Math.min(
        1,
        lostCells / COMPARTMENT_PRESSURE.fullLeakHullCells,
      );
      return {
        id: room.id,
        pressureKpa: stored?.pressureKpa ?? COMPARTMENT_PRESSURE.nominalKpa,
        volume: room.areaM2,
        vented: stored?.vented ?? false,
        breached: openOuterDoors.has(room.id) || hullLeakFraction >= 1,
        hullLeakFraction,
      };
    });
    const nextPressures = stepCompartmentNetwork(
      networkRooms,
      links,
      dtSeconds,
      powered,
      recovery,
    );

    let wrote = false;
    let totalRows = rows.length;
    for (const room of geo.rooms) {
      const existing = rowByRoom.get(room.id);
      const nextPressure =
        nextPressures.get(room.id) ?? COMPARTMENT_PRESSURE.nominalKpa;
      if (existing) {
        if (
          nextPressure !== existing.pressureKpa ||
          powered !== existing.powered
        ) {
          wrote = true;
          ctx.db.prefabCompartmentAtmosphere.id.update({
            ...existing,
            pressureKpa: nextPressure,
            powered,
            updatedMicros: now,
          });
        }
      } else if (nextPressure !== COMPARTMENT_PRESSURE.nominalKpa) {
        wrote = true;
        totalRows++;
        ctx.db.prefabCompartmentAtmosphere.insert({
          id: compartmentAtmosphereId(shipId, room.id),
          shipId,
          compartmentId: room.id,
          pressureKpa: nextPressure,
          vented: false,
          powered,
          revision: 0n,
          updatedMicros: now,
        });
      }
    }
    if (restTable) {
      const steady =
        !wrote &&
        dtSeconds > 0 &&
        !fieldHeld &&
        openOuterDoors.size === 0 &&
        hullLeakCells.size === 0;
      if (steady) {
        noteSafetyChecked(shipId, "air", tick);
        setShipRest(ctx.db, shipId, { air: true, airRows: totalRows });
      } else {
        if (safetyDue || rest?.air) warnUnwokenDrift(shipId, "air");
        if (rest?.air) setShipRest(ctx.db, shipId, { air: false, airRows: 0 });
      }
    }
  }
}

/** Resolve which compartment id an aboard character is standing in, if determinable. */
export function characterCompartmentId(
  ctx: Pick<ReadContext, "db">,
  actor: Pick<CharacterRow, "shipId" | "localX" | "localY">,
): string | undefined {
  if (!actor.shipId) return undefined;
  const binding = ctx.db.constructionInstance
    ? shipPrefabBinding(ctx.db, actor.shipId)
    : null;
  if (binding && binding.doc.rooms.length > 0) {
    const geo = compartmentGeometry(binding);
    for (const room of geo.rooms) {
      const [x0, y0, x1, y1] = room.bounds;
      if (
        actor.localX >= x0 &&
        actor.localX <= x1 &&
        actor.localY >= y0 &&
        actor.localY <= y1
      )
        return room.id;
    }
    return undefined;
  }
  if (
    ctx.db.prefabCompartmentAtmosphere?.id.find(
      compartmentAtmosphereId(actor.shipId, "main"),
    )
  )
    return "main";
  const rows = ctx.db.prefabCompartmentAtmosphere?.by_ship
    ? [...ctx.db.prefabCompartmentAtmosphere.by_ship.filter(actor.shipId)]
    : [];
  if (rows.length === 1) return rows[0]!.compartmentId;
  return undefined;
}

/** Exposure severity for an aboard character based on their compartment's pressure. */
export function characterInteriorExposure(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
): VacuumExposureSeverity {
  if (!ctx.db.prefabCompartmentAtmosphere) return "none";
  const actor = ctx.db.character.id.find(characterId);
  if (!actor || !actor.shipId) return "none";
  if (ctx.db.evaBody?.characterId.find(characterId)) return "none";
  const shipRows = [
    ...ctx.db.prefabCompartmentAtmosphere.by_ship.filter(actor.shipId),
  ];
  if (shipRows.length === 0) return "none";
  const compartmentId = characterCompartmentId(ctx, actor);
  if (!compartmentId) return "none";
  const row = ctx.db.prefabCompartmentAtmosphere.id.find(
    compartmentAtmosphereId(actor.shipId, compartmentId),
  );
  if (!row) return "none";
  return vacuumExposureSeverity(row.pressureKpa);
}

/** The one definition of unsafe surroundings: outside, or aboard without breathable air. */
export function isAirUnsafe(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
): boolean {
  return (
    !!ctx.db.evaBody?.characterId.find(characterId) ||
    characterInteriorExposure(ctx, characterId) !== "none"
  );
}

/** True when an aboard character is in an unbreathable / depressurized interior compartment (< 60 kPa). */
export function isCharacterInVacuumInterior(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
): boolean {
  return characterInteriorExposure(ctx, characterId) !== "none";
}

function readableAtmosphereShips(ctx: ReadContext): Set<string> {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return new Set();
  const ids = new Set<string>();
  let count = 0;
  for (const ship of ctx.db.ship.by_owner.filter(ctx.sender)) {
    if (++count > 64) break;
    ids.add(ship.id);
  }
  // Also include the ship the actor currently occupies (aboard, not in EVA).
  if (actor.shipId && !ctx.db.evaBody?.characterId.find(actor.id)) {
    const ship = ctx.db.ship.id.find(actor.shipId);
    if (ship) {
      if (ship.owner.isEqual(ctx.sender)) {
        ids.add(ship.id);
      } else {
        const hasConstruction = !!ctx.db.constructionInstance?.id.find(ship.id);
        const visit = ctx.db.constructionPassengerVisit?.characterId.find(
          actor.id,
        );
        if (
          visit?.shipId === ship.id &&
          acceptedPassengerAccess(ctx, actor.id).readInterior
        ) {
          ids.add(ship.id);
        } else if (acceptedStationVisitorAccess(ctx, actor.id).readInterior) {
          ids.add(ship.id);
        } else if (!hasConstruction) {
          ids.add(ship.id);
        }
      }
    }
  }
  return ids;
}

/** Filtered public view: compartment atmospheres only for ships the actor owns or currently occupies. */
export function ownShipAtmosphere(ctx: ReadContext) {
  const shipIds = readableAtmosphereShips(ctx);
  if (shipIds.size === 0) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const actorLoc =
    actor && ctx.db.constructionLocation?.characterId?.find(actor.id);
  const out: {
    id: string;
    shipId: string;
    compartmentId: string;
    pressureKpa: number;
    vented: boolean;
    powered: boolean;
    breathable: boolean;
    exposureSeverity: string;
    revision: bigint;
    updatedMicros: bigint;
  }[] = [];
  for (const shipId of [...shipIds].sort()) {
    const instance = ctx.db.constructionInstance?.id?.find(shipId);
    const ship = ctx.db.ship?.id?.find(shipId);
    const isOwner = Boolean(
      instance?.owner.isEqual(ctx.sender) || ship?.owner.isEqual(ctx.sender),
    );
    const deck =
      !isOwner &&
      instance &&
      actor &&
      actorLoc &&
      actorLoc.instanceId === shipId
        ? ctx.db.constructionDeck?.id?.find(actorLoc.deckId)
        : undefined;
    const visitorVisibility =
      !isOwner && instance && actor && deck && deck.instanceId === instance.id
        ? resolveInteriorVisibility(ctx, actor, instance, deck)
        : undefined;
    if (!isOwner && instance && !visitorVisibility) continue;
    const byCompartment = new Map<
      string,
      {
        id: string;
        shipId: string;
        compartmentId: string;
        pressureKpa: number;
        vented: boolean;
        powered: boolean;
        revision: bigint;
        updatedMicros: bigint;
      }
    >();
    if (ctx.db.prefabCompartmentAtmosphere?.by_ship) {
      let scanned = 0;
      for (const row of ctx.db.prefabCompartmentAtmosphere.by_ship.filter(
        shipId,
      )) {
        if (++scanned > 128) break;
        byCompartment.set(row.compartmentId, row);
      }
    }
    const binding = ctx.db.constructionInstance
      ? shipPrefabBinding(ctx.db, shipId)
      : null;
    if (binding) {
      const powered = isCompartmentPowered(ctx, shipId, true);
      for (const room of binding.doc.rooms) {
        if (byCompartment.has(room.id)) continue;
        byCompartment.set(room.id, {
          id: compartmentAtmosphereId(shipId, room.id),
          shipId,
          compartmentId: room.id,
          pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
          vented: false,
          powered,
          revision: 0n,
          updatedMicros: 0n,
        });
      }
    }
    for (const row of byCompartment.values()) {
      if (
        visitorVisibility &&
        instance &&
        deck &&
        !isRoomNameVisible(visitorVisibility, instance, deck, row.compartmentId)
      )
        continue;
      out.push({
        id: row.id,
        shipId: row.shipId,
        compartmentId: row.compartmentId,
        pressureKpa: row.pressureKpa,
        vented: row.vented,
        powered: row.powered,
        breathable: isBreathablePressure(row.pressureKpa),
        exposureSeverity: vacuumExposureSeverity(row.pressureKpa),
        revision: row.revision,
        updatedMicros: row.updatedMicros,
      });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
