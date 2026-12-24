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
  isBreathablePressure,
  stepCompartmentPressure,
  vacuumExposureSeverity,
  type VacuumExposureSeverity,
} from "@sidereal/sim/compartment-pressure";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  logicDoorOpen,
  shipPrefabBinding,
  type ShipPrefabBinding,
} from "./ship-logic";
import { POWER_STEP_SECONDS } from "@sidereal/sim/ship-power";
import { openToStationAir } from "./station-berths";
import { airlockFieldPowered, compartmentAtmosphereId } from "./airlock-field";
import { prefabPowerReady } from "./ship-power";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { acceptedStationVisitorAccess } from "./construction-passenger-views";
import {
  isRoomNameVisible,
  resolveInteriorVisibility,
} from "./interior-visibility";
import { setShipRest, shipRestOf, wakeShipAir } from "./ship-rest";
export { compartmentAtmosphereId } from "./airlock-field";
export { shipAtmosphereProjection } from "./compartment-pressure-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;

const MAX_STEP_ROWS = 4096;
const MAX_STEP_SECONDS = 5;
const MAX_RECEIPTS_PER_ACTOR = 128;

interface CompartmentGeometry {
  readonly rooms: readonly {
    readonly id: string;
    readonly bounds: readonly [number, number, number, number];
  }[];
}

const geometryCache = new WeakMap<ShipPrefabDocumentV1, CompartmentGeometry>();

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
  const rooms = binding.doc.rooms.map((room) => {
    const a = toShip([room.rect[0], room.rect[1]]);
    const b = toShip([room.rect[2], room.rect[3]]);
    return {
      id: room.id,
      bounds: [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
      ] as const,
    };
  });
  const geo: CompartmentGeometry = { rooms };
  geometryCache.set(binding.doc, geo);
  return geo;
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
  return prefabPowerReady(ctx, shipId);
}

export function isCompartmentSealed(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  compartmentId: string,
): boolean {
  if (!ctx.db.constructionInstance || !ctx.db.shipLogicState) return true;
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding?.logic) return true;
  // The controller phase describes the cycle/interlock, not a pressure
  // measurement. A physically shut door seals during both transition phases.
  return binding.eva.entries.every(
    (entry) =>
      entry.room !== compartmentId ||
      !logicDoorOpen(ctx.db, binding, entry.id) ||
      openToStationAir(ctx.db, shipId, entry.id) ||
      airlockFieldPowered(ctx, binding, entry.id),
  );
}

function pressureAt(
  row: { pressureKpa: number; vented: boolean; updatedMicros: bigint },
  now: bigint,
  sealed: boolean,
  powered: boolean,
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
    ? pressureAt(existing, now, sealed, powered)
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
 * Scheduled world-tick step: advances compartment pressures smoothly over elapsed time.
 * Does NOT bump `revision` so passive ticks never conflict with `cycleShipVent` CAS.
 */
export function stepShipAtmospheres(ctx: Context) {
  if (!ctx.db.prefabCompartmentAtmosphere) return;
  const restTable = (
    ctx.db as {
      shipRest?: {
        iter(): Iterable<{ shipId: string; air: boolean; airRows: number }>;
      };
    }
  ).shipRest;
  if (restTable) {
    const total = Number(ctx.db.prefabCompartmentAtmosphere.count());
    if (total === 0) return;
    let restingRows = 0;
    for (const r of restTable.iter()) if (r.air) restingRows += r.airRows;
    if (restingRows === total) return;
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  // This runs before the power solve of the same step, so the last solve is always one step old.
  // Read without a clock: a world step that comes late is not a power cut. With the clock every
  // late step took air through a powered airlock field and wrote each row twice (#758).
  const solved = { db: ctx.db };
  const bindings = new Map<string, ShipPrefabBinding | null>();
  const entryRooms = new Map<string, Set<string>>();
  const hasPowerInstall = new Map<string, boolean>();
  const powerCache = new Map<string, boolean>();
  const shipStatus = new Map<string, { rows: number; steady: boolean }>();
  let count = 0;
  for (const row of [...ctx.db.prefabCompartmentAtmosphere.iter()]) {
    if (++count > MAX_STEP_ROWS) break;
    if (restTable && shipRestOf(ctx.db, row.shipId)?.air) continue;
    let binding = bindings.get(row.shipId);
    if (binding === undefined) {
      binding =
        ctx.db.constructionInstance && ctx.db.shipLogicState
          ? shipPrefabBinding(ctx.db, row.shipId)
          : null;
      bindings.set(row.shipId, binding);
      const rooms = new Set<string>();
      for (const e of binding?.eva.entries ?? []) if (e.room) rooms.add(e.room);
      entryRooms.set(row.shipId, rooms);
    }
    let sealed = true;
    let fieldHeld = false;
    if (binding?.logic && entryRooms.get(row.shipId)!.has(row.compartmentId)) {
      for (const entry of binding.eva.entries) {
        if (entry.room !== row.compartmentId) continue;
        if (!logicDoorOpen(ctx.db, binding, entry.id)) continue;
        if (openToStationAir(ctx.db, row.shipId, entry.id)) continue;
        if (airlockFieldPowered(solved, binding, entry.id)) {
          fieldHeld = true;
          continue;
        }
        sealed = false;
        break;
      }
    }
    let installed = hasPowerInstall.get(row.shipId);
    if (installed === undefined) {
      installed = Boolean(
        ctx.db.shipPowerInstallation?.shipId.find(row.shipId),
      );
      hasPowerInstall.set(row.shipId, installed);
      if (installed)
        powerCache.set(row.shipId, prefabPowerReady(solved, row.shipId));
    }
    const powered = installed ? powerCache.get(row.shipId)! : row.powered;
    const nextPressure = pressureAt(row, now, sealed, powered);
    let st = shipStatus.get(row.shipId);
    if (!st) shipStatus.set(row.shipId, (st = { rows: 0, steady: true }));
    st.rows++;
    if (nextPressure !== row.pressureKpa || powered !== row.powered) {
      st.steady = false;
      ctx.db.prefabCompartmentAtmosphere.id.update({
        ...row,
        pressureKpa: nextPressure,
        powered,
        updatedMicros: now,
      });
    } else {
      const equilibrium =
        !fieldHeld &&
        (row.vented || !sealed
          ? row.pressureKpa === 0
          : !powered || row.pressureKpa === COMPARTMENT_PRESSURE.nominalKpa);
      if (!equilibrium) st.steady = false;
    }
  }
  if (restTable) {
    for (const [shipId, st] of shipStatus)
      if (st.steady)
        setShipRest(ctx.db, shipId, { air: true, airRows: st.rows });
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
