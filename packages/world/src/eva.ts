import { noRoomFor, onShipsOf } from "./player-shares";
import type { StationPlace } from "./station-near";
import { crossBay, walkApron } from "./station-bays";
import { hatchOffsets } from "@sidereal/sim/station-airlock";
import { worldToStation } from "@sidereal/sim/station-docking";
import { stationBeside, stationContact } from "./station-hull";
import { fieldRocksForShot } from "./asteroid-fields";
import { rockInStation } from "./station-rocks";
import { nearestHold, rockContact, rocksAround } from "./suit-rocks";
import {
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
  isBackdrop,
} from "@sidereal/content/shared-system";
import { saveCharacter } from "./character-place";
import { requireShipOperator } from "./ship-operator";
/**
 * EVA milestone 2 authority, the same-plane model (wiki `Systems/EVA`; owner decision
 * `Decisions/2026-09-29 Same-Plane EVA and Airlock Logic`).
 *
 * Aboard (deck walking) → walk out through an OPEN exterior door (the hand-off keeps the point: the
 * deck frame and a ship's EVA frame are the same ship-local frame) → `local` (floating in that
 * ship's frame, riding along) ⇄ `free` (world frame, after jetpacking clear of the bubble or being
 * out-accelerated) → float back in through an open door with `evaEntryAllowed` → aboard.
 *
 * - Doors belong to ship logic (`ship-logic.ts`): wall buttons drive the airlock controller, which
 *   interlocks the doors and runs the timed cycle. There is no teleporting airlock cycle any more.
 * - Hulls are solid from both sides (volume outlines). Contact pushes the body out; approach speed
 *   above `EVA.impactSafeSpeed` damages it through the ordinary combat damage and death paths.
 * - Input is the ordinary `set_intent` row: dx/dy is the jetpack thrust direction in the body's
 *   frame (ship-local while `local`, world while `free`). The tick rechecks connection, the input
 *   lease, life and access every time input or an entry is consumed.
 * - Maglock boots work only aboard (suit boots, zero gravity); `eva_toggle_maglock` refuses outside.
 *
 * Boarding hooks (later batch): `evaEntryAllowed` is the single decision for passing a doorway and
 * pressing an exterior panel; breaching and lock override extend it.
 */
import { SenderError, t } from "spacetimedb/server";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { stepOutsideReach } from "./ship-outside-reach";
import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import { endAreaReady } from "./ship-area";
import { ownedShipEntryAccess } from "@sidereal/sim/owned-ship-entry";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import {
  EVA,
  castCircleBeam,
  castEvaHullBeam,
  evaCaptureShip,
  evaRecaptureShip,
  evaEntryThrough,
  evaExitThrough,
  inDoorwayLane,
  evaImpactDamage,
  evaReference,
  evaReleaseReason,
  evaStaysAtStation,
  evaWorldContact,
  evaBodyBlocked,
  worldToShip,
  evaSolids,
  type EvaFreeState,
  type P2,
  hasMaglockBoots,
  localToWorld,
  maglockBootsActive,
  stepEvaFree,
  stepEvaLocal,
  worldToLocal,
  wrapAngle,
  type CircleBeamTarget,
  type EvaReferenceCandidate,
  type EvaShipModel,
  type ShipPose,
} from "@sidereal/sim/eva";
import { evaBodyModel } from "@sidereal/sim/structure/skin";
import { onPlane } from "@sidereal/sim/rock-bands";
import {
  neighboringSpatialCells,
  spatialCell,
  withinSpaceDiscovery,
} from "@sidereal/sim/spatial-cells";
import { castCharacterBeam } from "@sidereal/sim/combat-damage";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  evaSuitMass,
  evaSuitPresentation,
  stepEvaSuitResources,
  EVA_SUIT,
  EVA_SUIT_RESOURCES,
  type EvaSuitAllocation,
  type EvaSuitIntent,
  type EvaSuitMode,
} from "@sidereal/sim/eva-suit";
import { inChamber } from "@sidereal/sim/ship-logic-model";
import { characterCarriedMassKg } from "./construction-flight-input";
import * as auth from "./auth";
import { consumeInputControl } from "./input-control";
import {
  commitFlightCharacter,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import {
  damageCharacter,
  isDead,
  wearsNightGoggles,
  wearsVisor,
} from "./combat-damage";
import { clearAim } from "./combat";
import { freeDeckSpot } from "./character-death";
import {
  lampsWith,
  visibleEquipment,
  visibleAppearance,
} from "./crew-presentation";
import { itemDefinitions } from "./item-definitions";
import { spaceObserver } from "./shared-world-views";
import { constructionCollision } from "./construction-doors";
import {
  logicDeviceState,
  openExteriorDoors,
  shipPrefabBinding,
} from "./ship-logic";
import { prefabPowerReady } from "./ship-power";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import {
  isAirUnsafe,
  isCharacterInVacuumInterior,
} from "./compartment-pressure";
import { recordLifecycleEvent } from "./lifecycle";
import { effectsOf } from "./ability-state";
import {
  activeDockedCollarPartner,
  pairedCollarDoorsOpen,
  shipsActivelyDocked,
} from "./eva-docking";
import {
  GATE_HOLD_TEXT,
  isShipInTheLight,
  isShipLockedInTransit,
} from "./gate-hold";
import { floorPastCrates } from "./crate-ways";
import { tryStepAshore } from "./station-docking";
import {
  clearAllEvaTethersFor,
  clearOutgoingEvaTethers,
  stepEvaTethers,
} from "./eva-tether";
import { shipMotionOf, shipMotionsAt, type ShipMotionRow } from "./ship-motion";
import { wakeShipAir } from "./ship-rest";
import { followShip, harbourOf } from "./star-system";
import { stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type EvaRow = NonNullable<ReturnType<Db["evaBody"]["characterId"]["find"]>>;
type SuitRow = NonNullable<ReturnType<Db["evaSuit"]["characterId"]["find"]>>;
type MotionRow = ShipMotionRow;

/** Input older than this is stale (the walking rule). */
const INPUT_FRESH_MICROS = 300_000n;
/** Bounded work per tick. */
const EVA_BODIES_PER_TICK = 4096;
const STALE_CYCLES_PER_TICK = 64;
/** Walking speed used for the step-out velocity (m/s), as on deck. */
const STEP_OUT_SPEED = 1.4;
/** Spacing to other crew when stepping aboard at the doorway (m). */
const BOARD_SPACING_M = 0.6;

// ------------------------------------------------------------------ geometry

/** The ship for a body outside, with its armour as it is drawn, or null. */
export function evaModelFor(
  db: Pick<Db, "constructionInstance"> &
    Partial<Pick<Db, "constructionFlightCompiled">>,
  shipId: string,
): EvaShipModel | null {
  const ship = shipPrefabBinding(db, shipId);
  if (ship) return evaBodyModel(ship.doc, ship.catalog);
  // Unpublished construction ships have no prefab or doors. Physics still
  // knows their capsule. Motion rows use the authored origin, not the COM.
  const compiled = db.constructionFlightCompiled?.shipId.find(shipId);
  if (compiled?.status !== "ready") return null;
  return compiledHull(compiled.hullJson);
}

const capsules = new Map<string, EvaShipModel>();
function compiledHull(json: string): EvaShipModel | null {
  const known = capsules.get(json);
  if (known) return known;
  let hull;
  try {
    hull = JSON.parse(
      json,
    ) as import("@sidereal/sim/flight-definition").CompiledFlightHull;
  } catch {
    return null;
  }
  if (!hull) return null;
  const {
    authoredMidpointX: x,
    authoredMidpointY: y,
    radius: r,
    halfLength: h,
  } = hull;
  if (![x, y, r, h].every(Number.isFinite) || r <= 0 || h < 0) return null;
  const outer: P2[] = [];
  for (const sign of [1, -1]) {
    for (let i = 0; i <= 16; i++) {
      const a = (i * Math.PI) / 16;
      outer.push([
        x + sign * r * Math.cos(a),
        y + sign * (h + r * Math.sin(a)),
      ]);
    }
  }
  const model = evaSolids([{ id: "capsule", outer }]);
  if (capsules.size >= SHARED_SYSTEM_MAX_TOTAL_SHIPS) capsules.clear();
  capsules.set(json, model);
  return model;
}

const poseOf = (m: MotionRow): ShipPose => ({
  x: m.x,
  y: m.y,
  vx: m.vx,
  vy: m.vy,
  heading: m.heading,
  omega: m.omega,
});

function cellOf(x: number, y: number) {
  const c = spatialCell({ x, y });
  return { cellX: BigInt(c.cellX), cellY: BigInt(c.cellY) };
}

/** Ships with EVA geometry near a world point in one system (3×3 cells, bounded). */
function nearbyShips(db: Db, systemId: string, x: number, y: number) {
  const found: { motion: MotionRow; model: EvaShipModel }[] = [];
  let examined = 0;
  for (const cell of neighboringSpatialCells(spatialCell({ x, y })))
    for (const motion of shipMotionsAt(db, [
      systemId,
      BigInt(cell.cellX),
      BigInt(cell.cellY),
    ])) {
      if (++examined > SHARED_SYSTEM_MAX_TOTAL_SHIPS) return found;
      if (motion.systemId !== systemId || isShipInTheLight(db, motion.shipId))
        continue;
      const model = evaModelFor(db, motion.shipId);
      if (model) found.push({ motion, model });
    }
  return found.sort((a, b) =>
    a.motion.shipId < b.motion.shipId
      ? -1
      : a.motion.shipId > b.motion.shipId
        ? 1
        : 0,
  );
}

// ------------------------------------------------------------------ access

/**
 * Owned game-ship access to the ship's bound deck, as if standing there (the facts that admit
 * walking on it). Read-only.
 */
export function ownedDeckAccess(
  ctx: Pick<Context, "db">,
  actor: CharacterRow,
  shipId: string,
) {
  return checkOwnedDeck(ctx, actor, shipId, false);
}

function checkOwnedDeck(
  ctx: Pick<Context, "db">,
  actor: CharacterRow,
  shipId: string,
  forReturn: boolean,
) {
  const instance = ctx.db.constructionInstance.id.find(shipId),
    ship = ctx.db.ship.id.find(shipId),
    binding = ctx.db.gameShipAccess.shipId.find(shipId),
    admission = ctx.db.worldAdmission.characterId.find(actor.id),
    motion = shipMotionOf(ctx.db, shipId),
    deck = binding && ctx.db.constructionDeck.id.find(binding.deckId);
  if (
    !instance ||
    !ship ||
    !binding ||
    !deck ||
    !admission ||
    !motion ||
    instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE ||
    !admission.owner.isEqual(actor.owner) ||
    ctx.db.retiredIdentity.source.find(actor.owner)
  )
    return;
  const principalId = actor.owner.toHexString();
  const allowed = ownedShipEntryAccess({
    principalId,
    liveGame: true,
    actor: { ...actor, ownerId: principalId },
    ship: { ...ship, ownerId: ship.owner.toHexString() },
    binding: {
      ...binding,
      ownerId: binding.owner.toHexString(),
      lifecycle: binding.lifecycle === "active" ? "active" : "suspended",
    },
    instance: { ...instance, ownerId: instance.owner.toHexString() },
    deck,
    location: {
      characterId: actor.id,
      instanceId: instance.id,
      deckId: deck.id,
    },
    // A return ticket can point to another system. This only validates
    // the home deck. The door being crossed must be here.
    admission:
      forReturn &&
      ctx.db.stationVisit?.characterId.find(actor.id)?.returnShipId === shipId
        ? { ...admission, systemId: motion.systemId }
        : admission,
    motion,
  });
  return allowed
    ? { kind: "owner" as const, instance, deck, binding, motion }
    : undefined;
}

/**
 * Active passenger grant access to a foreign ship's bound deck (for exterior panels and physical
 * EVA boarding). Checks grant ownership/instanceRevision/deckId/expiry, live auth session, and
 * same-system admission. Read-only.
 */
export function passengerDeckAccess(
  ctx: Pick<Context, "db"> & Partial<Pick<Context, "timestamp">>,
  actor: CharacterRow,
  shipId: string,
) {
  if (!actor.connected) return;
  const instance = ctx.db.constructionInstance.id.find(shipId),
    ship = ctx.db.ship.id.find(shipId),
    flightBinding = ctx.db.constructionFlightBinding.shipId.find(shipId),
    admission = ctx.db.worldAdmission.characterId.find(actor.id),
    motion = shipMotionOf(ctx.db, shipId);
  if (
    !instance ||
    !ship ||
    !flightBinding ||
    !admission ||
    !motion ||
    !admission.owner.isEqual(actor.owner) ||
    ctx.db.retiredIdentity.source.find(actor.owner) ||
    actor.owner.isEqual(ship.owner) ||
    !instance.owner.isEqual(ship.owner) ||
    !flightBinding.owner.isEqual(ship.owner) ||
    flightBinding.lifecycle !== "active" ||
    flightBinding.instanceId !== instance.id ||
    flightBinding.instanceRevision !== instance.revision ||
    flightBinding.blueprintSha256 !== instance.blueprintSha256 ||
    !admission.systemId ||
    motion.systemId !== admission.systemId
  )
    return;
  const now = ctx.timestamp?.microsSinceUnixEpoch;
  let liveGame = false;
  let sessions = 0;
  for (const s of ctx.db.authSession.by_owner.filter(actor.owner)) {
    if (++sessions > 64) return;
    if (
      s.game &&
      (now === undefined ||
        s.expiresMicros === undefined ||
        s.expiresMicros > now)
    )
      liveGame = true;
  }
  if (!liveGame) return;
  type GrantRow = NonNullable<
    ReturnType<Db["constructionPassengerGrant"]["id"]["find"]>
  >;
  const grantSource =
    (
      ctx.db.constructionPassengerGrant as unknown as {
        by_ship?: { filter(id: string): Iterable<GrantRow> };
        iter(): Iterable<GrantRow>;
      }
    ).by_ship?.filter(shipId) ?? ctx.db.constructionPassengerGrant.iter();
  let grant: GrantRow | undefined;
  let scanned = 0;
  for (const candidate of grantSource) {
    if (++scanned > 256) break;
    if (
      candidate.shipId === shipId &&
      candidate.granteeId === actor.id &&
      candidate.granteeOwner.isEqual(actor.owner) &&
      candidate.owner.isEqual(instance.owner) &&
      candidate.instanceRevision === instance.revision &&
      candidate.deckId === flightBinding.deckId &&
      (now === undefined || candidate.expiresMicros > now)
    ) {
      grant = candidate;
      break;
    }
  }
  if (!grant) return;
  const deck = ctx.db.constructionDeck.id.find(grant.deckId);
  if (!deck || deck.instanceId !== instance.id) return;
  return {
    kind: "passenger" as const,
    instance,
    deck,
    flightBinding,
    grant,
    motion,
  };
}

/** Active ship-to-ship docked collar access between `actor.shipId` and `shipId`. */
function dockedDeckAccess(
  ctx: Pick<Context, "db">,
  actor: CharacterRow,
  shipId: string,
) {
  if (!actor.shipId || actor.shipId === shipId) return;
  if (!shipsActivelyDocked(ctx.db, actor.shipId, shipId)) return;
  const instance = ctx.db.constructionInstance.id.find(shipId);
  const flightBinding = ctx.db.constructionFlightBinding.shipId.find(shipId);
  const motion = shipMotionOf(ctx.db, shipId);
  if (!instance || !flightBinding || !motion) return;
  const deck = ctx.db.constructionDeck.id.find(flightBinding.deckId);
  if (!deck || deck.instanceId !== instance.id) return;
  return {
    kind: "docked" as const,
    instance,
    deck,
    flightBinding,
    motion,
  };
}

/**
 * The single entry decision (boarding hook): may this character pass the ship's exterior doorway
 * (and operate its exterior panels)? Accepts owned game-ship access, an active passenger grant,
 * or an active ship-to-ship docked collar link.
 */
export function evaEntryAllowed(
  ctx: Pick<Context, "db"> & Partial<Pick<Context, "timestamp">>,
  actor: CharacterRow,
  shipId: string,
  _entry: { kind: "door"; id: string } | { kind: "panel"; id: string },
) {
  if (isShipLockedInTransit(ctx.db, shipId)) return undefined;
  return (
    ownedDeckAccess(ctx, actor, shipId) ??
    passengerDeckAccess(ctx, actor, shipId) ??
    dockedDeckAccess(ctx, actor, shipId)
  );
}

/** Exterior panel gate for `press_ship_button`: the same entry decision as the doorway. */
export function exteriorPanelAllowed(
  ctx: Pick<Context, "db"> & Partial<Pick<Context, "timestamp">>,
  actorId: string,
  shipId: string,
) {
  const actor = ctx.db.character.id.find(actorId);
  return (
    !!actor && !!evaEntryAllowed(ctx, actor, shipId, { kind: "panel", id: "" })
  );
}

/** Exterior doors this actor may pass on `shipId` now: open AND entry allowed. */
function passableEntries(
  ctx: Pick<Context, "db"> & Partial<Pick<Context, "timestamp">>,
  actor: CharacterRow,
  shipId: string,
): Set<string> {
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return new Set();
  const open = openExteriorDoors(ctx.db, binding);
  if (!open.size) return open;
  return evaEntryAllowed(ctx, actor, shipId, { kind: "door", id: "" })
    ? open
    : new Set();
}

/** The ship has at least one logic-actuated exterior door (an EVA entry). */
function hasEntry(db: Parameters<typeof shipPrefabBinding>[0], shipId: string) {
  const b = shipPrefabBinding(db, shipId);
  return !!b?.logic?.doors.some((d) => d.exterior);
}

// ------------------------------------------------------------------ helpers

function actorOf(ctx: Pick<Context, "db" | "sender">) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (isDead(ctx, actor.id)) throw new SenderError("You are dead");
  return actor;
}

function zeroInput(ctx: Context, characterId: string) {
  const input = ctx.db.input.characterId.find(characterId);
  if (
    input &&
    (input.throttle || input.turn || input.dx || input.dy || input.sprint)
  )
    ctx.db.input.characterId.update({
      ...input,
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
    });
}

export const isInEva = (db: Pick<Db, "evaBody">, characterId: string) =>
  !!db.evaBody.characterId.find(characterId);
/** Milestone-1 cycles no longer exist; kept for callers that hold still while cycling. */
export const isCyclingAirlock = (
  db: Pick<Db, "evaAirlockCycle">,
  characterId: string,
) => !!db.evaAirlockCycle.characterId.find(characterId);

// ------------------------------------------------------------------ suit & deck gravity

/** Equipped boots item definition id of a character, if any. */
export function equippedBootsId(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
): string | undefined {
  if (!ctx.db.inventoryItem?.by_character) return undefined;
  for (const item of ctx.db.inventoryItem.by_character.filter(characterId))
    if (item.equipmentSlot === "boots") return item.definitionId;
  return undefined;
}

/** Whether a ship's power runtime (when installed) can support gravity and suit servicing. */
function shipPoweredForSupport(
  ctx: { db: ReadContext["db"]; timestamp?: Context["timestamp"] },
  shipId: string,
): boolean {
  if (!ctx.db.shipPowerInstallation?.shipId.find(shipId)) return true;
  return prefabPowerReady(ctx, shipId);
}

/** Runtime interior deck gravity: enabled (defaults on) AND powered when power runtime is installed. */
export function shipDeckGravityOn(
  ctx: { db: ReadContext["db"]; timestamp?: Context["timestamp"] },
  shipId: string,
): boolean {
  const row = ctx.db.shipGravityState?.shipId.find(shipId);
  const enabled = row ? row.enabled : true;
  if (!enabled) return false;
  return shipPoweredForSupport(ctx, shipId);
}

/** Whether an aboard actor is standing in a pressurised compartment (not a depressurised airlock or vented room). */
function actorPressurizedAboard(
  ctx: Pick<Context, "db">,
  actor: Pick<CharacterRow, "id" | "localX" | "localY">,
  shipId: string,
): boolean {
  if (isCharacterInVacuumInterior(ctx, actor.id)) return false;
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding?.logic) return true;
  for (const chamber of binding.logic.chambers) {
    if (!inChamber(chamber, [actor.localX, actor.localY])) continue;
    const state = logicDeviceState(ctx.db, binding, chamber.controllerId);
    if (state?.kind === "airlock-controller" && state.phase !== "pressurised")
      return false;
  }
  return true;
}

/** Mass of the suited body (body, suit and everything carried), kg. */
function suitedMassKg(ctx: Pick<ReadContext, "db">, characterId: string) {
  try {
    return (
      EVA_SUIT.bodyMassKg + characterCarriedMassKg(ctx as never, characterId)
    );
  } catch {
    return EVA_SUIT.bodyMassKg + 30;
  }
}

export function normalizeSuit(row: SuitRow): SuitRow {
  return {
    ...row,
    oxygenLitres: row.oxygenLitres ?? EVA_SUIT_RESOURCES.maxOxygenLitres,
    powerJ: row.powerJ ?? EVA_SUIT_RESOURCES.maxPowerJ,
    propellantKg: row.propellantKg ?? EVA_SUIT_RESOURCES.maxPropellantKg,
    helmetSealed: row.helmetSealed ?? true,
    sealIntegrity: row.sealIntegrity ?? 1,
    maglockRequested: row.maglockRequested ?? true,
    lastExposureMicros: row.lastExposureMicros ?? 0n,
    nightVision: row.nightVision ?? false,
    lamp: row.lamp ?? false,
  };
}

export function defaultSuitRow(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
  owner: CharacterRow["owner"],
  facing: number,
): SuitRow {
  return {
    characterId,
    owner,
    mode: "hold",
    facing,
    facingActive: false,
    omega: 0,
    massKg: suitedMassKg(ctx, characterId),
    oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres,
    powerJ: EVA_SUIT_RESOURCES.maxPowerJ,
    propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
    helmetSealed: true,
    sealIntegrity: 1,
    maglockRequested: true,
    lastExposureMicros: 0n,
    revision: 0n,
    nightVision: false,
    lamp: false,
  };
}

function suitOf(ctx: Context, body: EvaRow): SuitRow {
  const found = ctx.db.evaSuit.characterId.find(body.characterId);
  return found
    ? normalizeSuit(found)
    : defaultSuitRow(
        ctx,
        body.characterId,
        body.owner,
        inShipFrame(body) ? body.localHeading : body.heading,
      );
}
export function writeSuit(ctx: Context, row: SuitRow) {
  if (ctx.db.evaSuit.characterId.find(row.characterId))
    ctx.db.evaSuit.characterId.update(row);
  else ctx.db.evaSuit.insert(row);
}

/** Reset persistent suit resources and seal integrity when a character respawns. */
export function restoreEvaSuitOnRespawn(ctx: Context, characterId: string) {
  const existing = ctx.db.evaSuit?.characterId.find(characterId);
  if (!existing) return;
  const suit = normalizeSuit(existing);
  ctx.db.evaSuit.characterId.update({
    ...suit,
    oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres,
    powerJ: EVA_SUIT_RESOURCES.maxPowerJ,
    propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
    helmetSealed: true,
    sealIntegrity: 1,
    omega: 0,
    facingActive: false,
    lastExposureMicros: 0n,
    revision: suit.revision + 1n,
  });
}

export function checkSuitReceipt(
  ctx: Context,
  actor: CharacterRow,
  operationId: string,
  payload: Record<string, unknown>,
) {
  if (!/^[A-Za-z0-9:_-]{1,96}$/.test(operationId))
    throw new SenderError("Invalid operation ID");
  const id = actor.id + ":" + operationId;
  const request = JSON.stringify(payload, (_, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  const previous = ctx.db.evaSuitReceipt.id.find(id);
  if (previous) {
    if (previous.request !== request)
      throw new SenderError("Operation ID already used");
    return { id, request, replay: true as const };
  }
  return { id, request, replay: false as const };
}

export function writeSuitReceipt(
  ctx: Context,
  actor: CharacterRow,
  id: string,
  request: string,
) {
  const receipts = [
    ...ctx.db.evaSuitReceipt.by_character.filter(actor.id),
  ].sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1));
  while (receipts.length >= 128)
    ctx.db.evaSuitReceipt.id.delete(receipts.shift()!.id);
  ctx.db.evaSuitReceipt.insert({
    id,
    characterId: actor.id,
    request,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/**
 * Service an EVA suit aboard a pressurised, powered ship: refills O2, power, propellant and
 * repairs seal integrity. Idempotent via `eva_suit_receipt`, CAS on `eva_suit.revision`.
 */
export function evaServiceSuit(
  ctx: Context,
  args: { expectedRevision: bigint; operationId: string },
) {
  const actor = actorOf(ctx);
  const op = checkSuitReceipt(ctx, actor, args.operationId, {
    kind: "service-suit",
    expectedRevision: args.expectedRevision,
  });
  if (op.replay) return;
  if (ctx.db.evaBody.characterId.find(actor.id))
    throw new SenderError("Suit servicing requires being aboard a ship");
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (!location || location.instanceId !== actor.shipId)
    throw new SenderError("Suit servicing requires being aboard a ship");
  const hasAccess =
    !!ownedDeckAccess(ctx, actor, location.instanceId) ||
    acceptedPassengerAccess(
      { db: ctx.db, sender: actor.owner },
      actor.id,
      ctx.timestamp.microsSinceUnixEpoch,
    ).readInterior;
  if (!hasAccess)
    throw new SenderError("Suit servicing requires ship interior access");
  if (!actorPressurizedAboard(ctx, actor, location.instanceId))
    throw new SenderError("Suit servicing requires a pressurised compartment");
  if (!shipPoweredForSupport(ctx, location.instanceId))
    throw new SenderError("Suit servicing requires ship power");
  const existing = ctx.db.evaSuit.characterId.find(actor.id);
  const base = existing
    ? normalizeSuit(existing)
    : defaultSuitRow(ctx, actor.id, actor.owner, 0);
  if (base.revision !== args.expectedRevision)
    throw new SenderError("Suit revision conflict");
  writeSuit(ctx, {
    ...base,
    oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres,
    powerJ: EVA_SUIT_RESOURCES.maxPowerJ,
    propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
    sealIntegrity: 1,
    lastExposureMicros: 0n,
    revision: base.revision + 1n,
  });
  writeSuitReceipt(ctx, actor, op.id, op.request);
}

/**
 * Seal or unseal the suit helmet. While the air is unsafe the damage step keeps a visor shut
 * (`closeVisor`), so opening is refused here. Idempotent via `eva_suit_receipt`, CAS on
 * `eva_suit.revision`; a request to seal what the server has just sealed simply succeeds.
 */
export function evaSetHelmetSeal(
  ctx: Context,
  args: { sealed: boolean; expectedRevision: bigint; operationId: string },
) {
  const actor = actorOf(ctx);
  const op = checkSuitReceipt(ctx, actor, args.operationId, {
    kind: "set-helmet-seal",
    sealed: args.sealed,
    expectedRevision: args.expectedRevision,
  });
  if (op.replay) return;
  const existing = ctx.db.evaSuit.characterId.find(actor.id);
  const base = existing
    ? normalizeSuit(existing)
    : defaultSuitRow(ctx, actor.id, actor.owner, 0);
  if (args.sealed && base.helmetSealed) {
    writeSuitReceipt(ctx, actor, op.id, op.request);
    return;
  }
  if (!args.sealed && isAirUnsafe(ctx, actor.id))
    throw new SenderError("No air here. The visor stays shut.");
  if (base.revision !== args.expectedRevision)
    throw new SenderError("Suit revision conflict");
  writeSuit(ctx, {
    ...base,
    helmetSealed: args.sealed,
    // Only the environment step can establish that the wearer is breathing again.
    revision: base.revision + 1n,
  });
  writeSuitReceipt(ctx, actor, op.id, op.request);
}

/**
 * The night vision. Every helmet with a visor has it, and it works while the visor is shut. Night-vision
 * goggles need neither visor nor suit.
 * The server keeps the switch because it takes suit power outside; what it shows is the client's paint
 * over what was sent anyway. Says the state that is wanted, so a repeat changes nothing.
 */
export function evaSetNightVision(ctx: Context, { on }: { on: boolean }) {
  const actor = actorOf(ctx);
  const existing = ctx.db.evaSuit.characterId.find(actor.id);
  const base = existing
    ? normalizeSuit(existing)
    : defaultSuitRow(ctx, actor.id, actor.owner, 0);
  if (base.nightVision === on) return;
  if (on && !wearsNightGoggles(ctx, actor.id)) {
    if (!wearsVisor(ctx, actor.id))
      throw new SenderError("Put on a helmet with a visor.");
    if (!base.helmetSealed) throw new SenderError("Close the visor first.");
    if (base.powerJ <= 0) throw new SenderError("The suit has no power.");
  }
  // No new revision: a seal request that is on its way still fits.
  writeSuit(ctx, { ...base, nightVision: on });
}
/**
 * The lamps on the helmet and on the gun, one switch for both. It stays as it is when a helmet or a gun is
 * put away: with the next one there is light again. Off always works.
 */
export function evaSetLamp(ctx: Context, { on }: { on: boolean }) {
  const actor = actorOf(ctx);
  const existing = ctx.db.evaSuit.characterId.find(actor.id);
  const base = existing
    ? normalizeSuit(existing)
    : defaultSuitRow(ctx, actor.id, actor.owner, 0);
  if (base.lamp === on) return;
  if (on && !lampsWith(ctx, actor.id).length)
    throw new SenderError(
      "You have no lamp with you. Space helmets have one, and so have some guns.",
    );
  writeSuit(ctx, { ...base, lamp: on });
}

/**
 * Owner-only deck gravity switch. Idempotent via `eva_suit_receipt`, CAS on
 * `ship_gravity_state.revision`.
 */
export function setShipGravity(
  ctx: Context,
  args: {
    shipId: string;
    enabled: boolean;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const actor = actorOf(ctx);
  const op = checkSuitReceipt(ctx, actor, args.operationId, {
    kind: "set-ship-gravity",
    shipId: args.shipId,
    enabled: args.enabled,
    expectedRevision: args.expectedRevision,
  });
  if (op.replay) return;
  const ship = ctx.db.ship.id.find(args.shipId);
  if (!ship || !ship.owner.isEqual(ctx.sender))
    throw new SenderError("Owned ship required");
  const existing = ctx.db.shipGravityState.shipId.find(args.shipId);
  const currentRevision = existing?.revision ?? 0n;
  if (currentRevision !== args.expectedRevision)
    throw new SenderError("Ship gravity revision conflict");
  const next = {
    shipId: args.shipId,
    enabled: args.enabled,
    revision: currentRevision + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (existing) ctx.db.shipGravityState.shipId.update(next);
  else ctx.db.shipGravityState.insert(next);
  writeSuitReceipt(ctx, actor, op.id, op.request);
}

/**
 * Suit controls (intent, not motion): the stabiliser mode and the facing the suit IFCS steers to
 * (a heading in the body's current frame: ship-local in a ship's frame, world while free).
 */
export function setSuit(
  ctx: Context,
  args: { mode: string; facing: number; facingActive: boolean },
) {
  const actor = actorOf(ctx);
  const body = ctx.db.evaBody.characterId.find(actor.id);
  if (!body) throw new SenderError("Only outside the ship");
  if (args.mode !== "hold" && args.mode !== "free")
    throw new SenderError("Unknown suit mode");
  if (!Number.isFinite(args.facing) || Math.abs(args.facing) > 64)
    throw new SenderError("Invalid facing");
  const suit = suitOf(ctx, body);
  const next = {
    ...suit,
    mode: args.mode,
    facing: wrapAngle(args.facing),
    facingActive: args.facingActive,
  };
  if (
    next.mode !== suit.mode ||
    next.facing !== suit.facing ||
    next.facingActive !== suit.facingActive ||
    !ctx.db.evaSuit.characterId.find(actor.id)
  )
    writeSuit(ctx, { ...next, revision: suit.revision + 1n });
}

function writeBody(ctx: Context, row: EvaRow) {
  const cell = cellOf(row.x, row.y);
  const next = { ...row, ...cell };
  if (ctx.db.evaBody.characterId.find(row.characterId))
    ctx.db.evaBody.characterId.update(next);
  else {
    ctx.db.evaBody.insert(next);
    endAreaReady(ctx.db, row.characterId);
  }
}

/** Legacy phase names (milestone 1 `maglocked` rows) are ship-frame bodies. */
const inShipFrame = (body: EvaRow) =>
  (body.phase === "local" || body.phase === "maglocked") && !!body.anchorShipId;

// ------------------------------------------------------------------ reducers

/** M: mag boots work only inside a ship (space-suit boots, zero gravity); never on the hull. */
export function toggleMaglock(ctx: Context) {
  const actor = actorOf(ctx);
  if (ctx.db.evaBody.characterId.find(actor.id))
    throw new SenderError("Mag boots only work inside a ship");
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (!location || location.instanceId !== actor.shipId)
    throw new SenderError("Stand aboard a ship to toggle mag boots");
  if (
    ctx.db.couchSeat.characterId.find(actor.id) ||
    ctx.db.constructionPilotSeat.characterId.find(actor.id) ||
    ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id
  )
    throw new SenderError("Stand up before toggling mag boots");
  if (!hasMaglockBoots(equippedBootsId(ctx, actor.id)))
    throw new SenderError("Equip space-suit mag boots first");
  const existing = ctx.db.evaSuit.characterId.find(actor.id);
  const base = existing
    ? normalizeSuit(existing)
    : defaultSuitRow(ctx, actor.id, actor.owner, 0);
  writeSuit(ctx, {
    ...base,
    maglockRequested: !base.maglockRequested,
    revision: base.revision + 1n,
  });
}

/** Recover only the observed, stranded sortie. A later EVA may reuse the visit ID. */
export function operatorRecoverStrandedEva(
  ctx: Context,
  args: {
    characterId: string;
    expectedShipId: string;
    expectedVisitId: string;
    expectedAdmissionRevision: bigint;
  },
) {
  requireShipOperator(ctx);
  const { characterId } = args;
  const actor = ctx.db.character.id.find(characterId);
  const body = ctx.db.evaBody.characterId.find(characterId);
  if (
    !actor ||
    !body ||
    actor.shipId !== args.expectedShipId ||
    body.visitId !== args.expectedVisitId ||
    ctx.db.worldAdmission.characterId.find(characterId)?.revision !==
      args.expectedAdmissionRevision ||
    isDead(ctx, characterId)
  )
    throw new SenderError("EVA sortie changed");
  if (!evaStranded(ctx.db, actor, body))
    throw new SenderError("Ship is within reach");
  if (!evaReturnAboard(ctx, characterId, false))
    throw new SenderError("No standing room on the home ship");
}

/** Start (or cancel) the rescue beacon when stranded. */
export function emergencyReturn(ctx: Context) {
  const actor = actorOf(ctx);
  const body = ctx.db.evaBody.characterId.find(actor.id);
  if (!body) throw new SenderError("Only outside the ship");
  if (body.returnEndsMicros) {
    writeBody(ctx, {
      ...body,
      returnEndsMicros: 0n,
      revision: body.revision + 1n,
    });
    return;
  }
  if (!evaStranded(ctx.db, actor, body))
    throw new SenderError("Your ship is within reach");
  writeBody(ctx, {
    ...body,
    returnEndsMicros:
      ctx.timestamp.microsSinceUnixEpoch + EVA.emergencyReturnMicros,
    revision: body.revision + 1n,
  });
}

/** Shared by the owner's beacon prompt and the server's return eligibility check. */
export function evaStranded(
  db: Pick<ReadContext["db"], "evaSuit"> & {
    shipWorldMotion: {
      shipId: {
        find(
          id: string,
        ): { x: number; y: number; systemId: string } | null | undefined;
      };
    };
  } & Parameters<typeof shipPrefabBinding>[0],
  actor: { id: string; shipId: string },
  body: Pick<EvaRow, "x" | "y" | "systemId">,
) {
  // Temporary rescue rule (#309): even a nearby ship can be unreachable without thrust.
  // Legacy suits without a recorded balance still default to a full tank.
  const suit = db.evaSuit.characterId.find(actor.id);
  if (suit?.propellantKg === 0) return true;
  const own = actor.shipId ? shipMotionOf(db, actor.shipId) : undefined;
  return (
    !own ||
    own.systemId !== body.systemId ||
    Math.hypot(own.x - body.x, own.y - body.y) > EVA.strandedM ||
    !hasEntry(db, actor.shipId)
  );
}

// ------------------------------------------------------------------ station airlocks

/** Somebody comes in from space: no body, no spin, no tether. The caller gives them a floor. */
export function leaveSuit(ctx: Context, characterId: string) {
  clearAllEvaTethersFor(ctx, characterId);
  ctx.db.evaBody.characterId.delete(characterId);
  const suit = ctx.db.evaSuit.characterId.find(characterId);
  if (suit)
    writeSuit(ctx, { ...normalizeSuit(suit), omega: 0, facingActive: false });
}
/** Somebody goes out into space beside no ship. `shipId` is the ship they return to. */
export function floatFree(
  ctx: Context,
  actor: CharacterRow,
  at: {
    systemId: string;
    x: number;
    y: number;
    vx: number;
    vy: number;
    heading: number;
    shipId: string;
    deckId: string;
  },
) {
  const { shipId, deckId, ...motion } = at;
  writeBody(ctx, {
    characterId: actor.id,
    owner: actor.owner,
    ...motion,
    cellX: 0n,
    cellY: 0n,
    phase: "free",
    anchorShipId: "",
    localX: 0,
    localY: 0,
    localHeading: 0,
    refShipId: "",
    refVx: 0,
    refVy: 0,
    forward: 0,
    strafe: 0,
    turn: 0,
    walking: false,
    exitShipId: shipId,
    visitId: ctx.newUuidV4().toString(),
    deckId,
    returnEndsMicros: 0n,
    serverTick: ctx.timestamp.microsSinceUnixEpoch / 50_000n,
    revision: 1n,
  });
  const suit = ctx.db.evaSuit.characterId.find(actor.id),
    base = suit
      ? normalizeSuit(suit)
      : defaultSuitRow(ctx, actor.id, actor.owner, at.heading);
  writeSuit(ctx, {
    ...base,
    owner: actor.owner,
    mode: "hold",
    facing: at.heading,
    facingActive: false,
    omega: 0,
    massKg: suitedMassKg(ctx, actor.id),
    revision: base.revision + 1n,
  });
}

// ------------------------------------------------------------------ doorway hand-off

/**
 * Deck → outside (called by the walking tick before the deck step): a walker in the lane of an
 * OPEN exterior door, at the hull line and pushing outward, becomes a spacewalker at the same
 * ship-local point, moving out at walking speed. Returns true when it happened.
 */
export function tryStepOut(
  ctx: Context,
  actor: CharacterRow,
  command: { dx: number; dy: number },
) {
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (!location || location.instanceId !== actor.shipId) return false;
  // Else they would stay behind, or stand in space where the gate was.
  if (isShipLockedInTransit(ctx.db, actor.shipId)) return false;
  const binding = shipPrefabBinding(ctx.db, actor.shipId);
  if (!binding?.logic) return false;
  const open = openExteriorDoors(ctx.db, binding);
  if (!open.size) return false;
  const entry = evaExitThrough(
    binding.eva,
    [actor.localX, actor.localY],
    [command.dx, command.dy],
    open,
  );
  const motion = shipMotionOf(ctx.db, actor.shipId);
  if (!entry || !motion) return false;
  // A station holds the ship here: onto its floor, or stay aboard.
  const ashore = tryStepAshore(ctx, actor, entry);
  if (ashore !== "none") return ashore === "ashore";
  // Direct docked-collar transit: when this open door is coupled to a partner ship, never fall
  // through into vacuum. If the paired collar door is also open and the actor holds owned or
  // granted passenger boarding authority (with a valid home ship for safe return), step straight
  // aboard the partner ship.
  const dockedPartner = activeDockedCollarPartner(
    ctx.db,
    motion.shipId,
    entry.id,
  );
  if (dockedPartner) {
    if (
      !pairedCollarDoorsOpen(
        ctx.db,
        motion.shipId,
        entry.id,
        dockedPartner.partnerShipId,
        dockedPartner.partnerEntryId,
      )
    ) {
      return false;
    }
    const partnerBinding = shipPrefabBinding(
      ctx.db,
      dockedPartner.partnerShipId,
    );
    const partnerEntry = partnerBinding?.eva.entries.find(
      (e) => e.id === dockedPartner.partnerEntryId,
    );
    const boarding = resolveBoardingAuthority(
      ctx,
      actor,
      dockedPartner.partnerShipId,
      actor.shipId,
    );
    if (!partnerEntry || !boarding.ok) return false;
    const probe = {
      characterId: actor.id,
      visitId: location.visitId,
      instanceId: dockedPartner.partnerShipId,
      deckId: boarding.access.deck.id,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      gantryVisit: "",
      revision: 0n,
    };
    const spot = freeDeckSpot(
      ctx,
      actor,
      boarding.access.instance,
      boarding.access.deck,
      probe,
      [partnerEntry.inside[0], partnerEntry.inside[1]],
    );
    if (!spot) return false;
    commitAboard(
      ctx,
      actor,
      undefined,
      dockedPartner.partnerShipId,
      boarding.access.deck.id,
      [spot.x, spot.y],
      boarding.access,
      boarding.homeAccess,
    );
    return true;
  }
  // Physical crossing is independent of protective equipment. Exposure damage is deferred.
  const pose = poseOf(motion);
  const [x, y] = inDoorwayLane(entry, [actor.localX, actor.localY]);
  const local = {
    ...{ x, y },
    vx: entry.normal[0] * STEP_OUT_SPEED,
    vy: entry.normal[1] * STEP_OUT_SPEED,
    heading: Math.atan2(-entry.normal[0], entry.normal[1]),
    omega: 0,
  };
  const w = localToWorld(pose, local);
  const before = ctx.db.evaBody.characterId.find(actor.id);
  const visit = ctx.db.constructionPassengerVisit.characterId.find(actor.id);
  const leavingForeignVisit = !!visit && visit.shipId === motion.shipId;
  const homeShipId = leavingForeignVisit ? visit.sourceShipId : motion.shipId;
  const homeDeckId = leavingForeignVisit ? visit.sourceDeckId : location.deckId;
  const homeVisitId = leavingForeignVisit
    ? visit.sourceVisitId
    : location.visitId;
  ctx.db.constructionLocation.characterId.delete(actor.id);
  if (leavingForeignVisit) {
    ctx.db.constructionPassengerVisit.characterId.delete(actor.id);
    const admission = ctx.db.worldAdmission.characterId.find(actor.id);
    if (admission && admission.shipId !== visit.sourceShipId) {
      ctx.db.worldAdmission.characterId.update({
        ...admission,
        shipId: visit.sourceShipId,
        revision: admission.revision + 1n,
      });
    }
    commitFlightCharacter(
      ctx,
      { ...actor, shipId: visit.sourceShipId, sprinting: false },
      (row) => saveCharacter(ctx, row),
    );
  } else if (actor.sprinting) {
    saveCharacter(ctx, { ...actor, sprinting: false });
  }
  writeBody(ctx, {
    characterId: actor.id,
    owner: actor.owner,
    systemId: motion.systemId,
    cellX: 0n,
    cellY: 0n,
    phase: "local",
    x: w.x,
    y: w.y,
    vx: w.vx,
    vy: w.vy,
    heading: w.heading,
    anchorShipId: motion.shipId,
    localX: local.x,
    localY: local.y,
    localHeading: local.heading,
    refShipId: motion.shipId,
    refVx: w.refVx,
    refVy: w.refVy,
    forward: 0,
    strafe: 0,
    turn: 0,
    walking: false,
    exitShipId: homeShipId,
    visitId: homeVisitId,
    deckId: homeDeckId,
    returnEndsMicros: 0n,
    serverTick: ctx.timestamp.microsSinceUnixEpoch / 50_000n,
    revision: (before?.revision ?? 0n) + 1n,
  });
  const existingSuit = ctx.db.evaSuit.characterId.find(actor.id);
  const baseSuit = existingSuit
    ? normalizeSuit(existingSuit)
    : defaultSuitRow(ctx, actor.id, actor.owner, local.heading);
  writeSuit(ctx, {
    ...baseSuit,
    owner: actor.owner,
    mode: "hold",
    facing: local.heading,
    facingActive: false,
    omega: 0,
    massKg: suitedMassKg(ctx, actor.id),
    // Crossing a hatch while holding breath preserves the original deadline.
    revision: baseSuit.revision + 1n,
  });
  // The character no longer counts toward the ship's flight mass.
  markShipFlightDirty(ctx, motion.shipId);
  return true;
}

export type BoardingEntryAccess =
  | NonNullable<ReturnType<typeof ownedDeckAccess>>
  | NonNullable<ReturnType<typeof passengerDeckAccess>>;

export type BoardingAuthorityResult =
  | {
      readonly ok: true;
      readonly access: BoardingEntryAccess;
      readonly homeAccess: ReturnType<typeof ownedDeckAccess>;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

/**
 * Resolve authoritative boarding admission for `actor` onto `shipId` (shared by EVA door entry,
 * mated-door collar transit, and tethered rescue).
 *
 * - Owning `shipId` admits as `"owner"` (returning home clears any active passenger visit).
 * - Boarding a foreign ship requires an active `constructionPassengerGrant`, a valid owned home
 *   ship for safe return, and room within the active passenger visit limit (128).
 */
export function resolveBoardingAuthority(
  ctx: Pick<Context, "db"> & Partial<Pick<Context, "timestamp">>,
  actor: CharacterRow,
  shipId: string,
  sourceShipIdHint?: string,
): BoardingAuthorityResult {
  if (isShipLockedInTransit(ctx.db, shipId))
    return { ok: false, reason: GATE_HOLD_TEXT };
  const owned = ownedDeckAccess(ctx, actor, shipId);
  if (owned) {
    return { ok: true, access: owned, homeAccess: undefined };
  }
  const passenger = passengerDeckAccess(ctx, actor, shipId);
  if (!passenger) {
    return {
      ok: false,
      reason: "Active passenger grant or ship ownership required to board",
    };
  }
  const existingVisit = ctx.db.constructionPassengerVisit.characterId.find(
    actor.id,
  );
  const sourceShipId =
    existingVisit?.sourceShipId || sourceShipIdHint || actor.shipId;
  const homeAccess = sourceShipId
    ? checkOwnedDeck(ctx, actor, sourceShipId, true)
    : undefined;
  if (!homeAccess) {
    return {
      ok: false,
      reason: "Target character lacks a valid owned home ship for safe return",
    };
  }
  const visitCount =
    typeof (
      ctx.db.constructionPassengerVisit as unknown as {
        count?: () => bigint;
      }
    ).count === "function"
      ? ctx.db.constructionPassengerVisit.count()
      : BigInt([...ctx.db.constructionPassengerVisit.iter()].length);
  const host = ctx.db.ship.id.find(shipId)?.owner,
    refusal =
      !existingVisit &&
      host &&
      noRoomFor("visitors", visitCount, () =>
        onShipsOf(ctx.db, host, (id) =>
          ctx.db.constructionPassengerVisit.by_ship.filter(id),
        ),
      );
  if (refusal) return { ok: false, reason: refusal };
  return { ok: true, access: passenger, homeAccess };
}

/**
 * Outside → deck at the same point (the doorway hand-off). Needs owned or passenger access, a
 * free spot exactly there (deck collision and other crew) and the ship's bound deck. Returns false
 * and changes nothing otherwise (the body stays in the doorway lane).
 */
function stepAboard(
  ctx: Context,
  actor: CharacterRow,
  body: EvaRow,
  shipId: string,
  point: readonly [number, number],
) {
  const boarding = resolveBoardingAuthority(
    ctx,
    actor,
    shipId,
    body.exitShipId || actor.shipId,
  );
  if (!boarding.ok) return false;
  const { access, homeAccess } = boarding;
  const frame = constructionCollision(ctx, access.instance, access.deck.id);
  if (
    !canOccupyDeck(
      frame,
      { shipId, deckId: access.deck.id, position: [point[0], point[1]] },
      EVA.bodyRadiusM,
    )
  ) {
    // Only a crate stands there: nobody is shut out of a ship by it.
    const past = floorPastCrates(ctx, access.instance, access.deck.id, point);
    if (!past) return false;
    point = past;
  }
  let count = 0;
  for (const l of ctx.db.constructionLocation.by_instance.filter(shipId)) {
    if (++count > 256) return false;
    const other = ctx.db.character.id.find(l.characterId);
    if (
      other &&
      other.id !== actor.id &&
      other.shipId === shipId &&
      Math.hypot(other.localX - point[0], other.localY - point[1]) <
        BOARD_SPACING_M
    )
      return false;
  }
  commitAboard(
    ctx,
    actor,
    body,
    shipId,
    access.deck.id,
    point,
    access,
    homeAccess,
  );
  return true;
}

/** The one write that puts a character on a ship's deck. */
export function commitAboard(
  ctx: Context,
  actor: CharacterRow,
  body: EvaRow | undefined,
  shipId: string,
  deckId: string,
  point: readonly [number, number],
  access?: BoardingEntryAccess,
  homeAccess?: ReturnType<typeof ownedDeckAccess>,
  ashore?: { returnShipId: string; returnX: number; returnY: number },
) {
  const existing = ctx.db.constructionLocation.characterId.find(actor.id);
  const existingVisit = ctx.db.constructionPassengerVisit.characterId.find(
    actor.id,
  );
  const returningHomeVisitId =
    access?.kind === "owner" && existingVisit?.sourceShipId === shipId
      ? existingVisit.sourceVisitId
      : undefined;
  const visitId =
    returningHomeVisitId ||
    (access?.kind !== "passenger" &&
    body?.visitId &&
    body.exitShipId === shipId &&
    actor.shipId === shipId
      ? body.visitId
      : ctx.newUuidV4().toString());
  const location = {
    characterId: actor.id,
    // Returning to the ship left keeps its visit (the client keeps the loaded ship scene).
    visitId,
    instanceId: shipId,
    deckId,
    returnShipId: "",
    returnX: 0,
    returnY: 0,
    gantryVisit: "",
    revision: (existing?.revision ?? 0n) + 1n,
  };
  const admission = ctx.db.worldAdmission.characterId.find(actor.id);
  const motion = shipMotionOf(ctx.db, shipId);
  if (!admission || !motion || motion.systemId !== admission.systemId)
    throw Error("Boarding admission changed");
  const nextAdmissionRevision = admission.revision + 1n;
  clearAllEvaTethersFor(ctx, actor.id);
  if (ctx.db.evaBody.characterId.find(actor.id))
    ctx.db.evaBody.characterId.delete(actor.id);
  const suit = ctx.db.evaSuit.characterId.find(actor.id);
  if (suit)
    ctx.db.evaSuit.characterId.update({
      ...normalizeSuit(suit),
      omega: 0,
      facingActive: false,
    });
  if (ctx.db.evaAirlockCycle.characterId.find(actor.id))
    ctx.db.evaAirlockCycle.characterId.delete(actor.id);
  if (access?.kind === "passenger" && homeAccess) {
    const sourceVisitId =
      existingVisit?.sourceVisitId ||
      body?.visitId ||
      (existing?.instanceId === homeAccess.instance.id
        ? existing.visitId
        : undefined) ||
      ctx.newUuidV4().toString();
    const visitRow = {
      characterId: actor.id,
      owner: actor.owner,
      shipId,
      deckId,
      grantId: access.grant.id,
      grantRevision: access.grant.revision,
      visitId,
      admissionRevision: nextAdmissionRevision,
      sourceShipId: homeAccess.instance.id,
      sourceDeckId: homeAccess.deck.id,
      sourceVisitId,
      sourceLocationRevision:
        existingVisit?.sourceLocationRevision ?? existing?.revision ?? 0n,
      sourceInstanceRevision: homeAccess.instance.revision,
      sourceSha256: homeAccess.instance.blueprintSha256,
      sourceSystemId: homeAccess.motion.systemId,
      sourceX:
        ashore?.returnShipId === homeAccess.instance.id
          ? ashore.returnX
          : homeAccess.instance.spawnX,
      sourceY:
        ashore?.returnShipId === homeAccess.instance.id
          ? ashore.returnY
          : homeAccess.instance.spawnY,
      revision: (existingVisit?.revision ?? 0n) + 1n,
      recoveryReason: "",
      retryAfterMicros: 0n,
    };
    if (existingVisit)
      ctx.db.constructionPassengerVisit.characterId.update(visitRow);
    else ctx.db.constructionPassengerVisit.insert(visitRow);
  } else if (access?.kind === "owner" && existingVisit) {
    ctx.db.constructionPassengerVisit.characterId.delete(actor.id);
  }
  if (existing) ctx.db.constructionLocation.characterId.update(location);
  else ctx.db.constructionLocation.insert(location);
  ctx.db.worldAdmission.characterId.update({
    ...admission,
    shipId,
    revision: nextAdmissionRevision,
  });
  const input = ctx.db.input.characterId.find(actor.id);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
      // A spacewalker at the hull already used the directions of this ship (walk-floor.ts).
      walkFloorId: body && input.walkFloorId ? shipId : input.walkFloorId,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  commitFlightCharacter(
    ctx,
    {
      ...ctx.db.character.id.find(actor.id)!,
      shipId,
      localX: point[0],
      localY: point[1],
      sprinting: false,
    },
    (row) => saveCharacter(ctx, row),
  );
  markShipFlightDirty(ctx, shipId);
  wakeShipAir(ctx.db, shipId);
}

/** Board a rescued EVA character directly onto a qualified ship deck (used by tethered rescue). */
export function boardRescuedEvaActor(
  ctx: Context,
  targetActor: CharacterRow,
  body: EvaRow,
  shipId: string,
  deckId: string,
  point: readonly [number, number],
  access: BoardingEntryAccess,
  homeAccess?: ReturnType<typeof ownedDeckAccess>,
) {
  commitAboard(
    ctx,
    targetActor,
    body,
    shipId,
    deckId,
    point,
    access,
    homeAccess,
  );
  zeroInput(ctx, targetActor.id);
}

/**
 * Deterministic safe-harbor recovery point in `systemId` when a stranded EVA actor's own ship
 * is missing, destroyed, or inaccessible. Guarantees placement clear of all celestial body radii.
 */
function safeHarborFallbackPoint(
  db: Db,
  { systemId, ...start }: ReturnType<typeof harbourOf>,
): readonly [number, number] {
  let { x, y } = start;
  const bodies: { x: number; y: number; radiusM: number }[] = [];
  if (db.systemBody?.by_system) {
    let count = 0;
    for (const body of db.systemBody.by_system.filter(systemId)) {
      if (++count > 64) break;
      // Rescue spawn clearance also avoids gravity wells, even outside the collision plane.
      const motion = db.bodyWorldMotion?.bodyId.find(body.id);
      bodies.push({
        x: motion?.x ?? 0,
        y: motion?.y ?? 0,
        radiusM: body.radius,
      });
    }
  }
  // Step outward along +X if origin lies within any body's safety clearance radius.
  for (let attempt = 0; attempt < 16; attempt++) {
    const obstructed = bodies.find(
      (b) => Math.hypot(x - b.x, y - b.y) < b.radiusM + 100,
    );
    if (!obstructed) break;
    x = obstructed.x + obstructed.radiusM + 150;
    y = obstructed.y;
  }
  return [x, y];
}

/**
 * Respawn and emergency return: bring an EVA character back aboard their own ship at its trusted
 * spawn point (a free spot within rings of it). If the own ship is missing, destroyed, in another
 * system, or has no free standing spot, relocate the stranded EVA actor to the system's safe-harbor
 * recovery point with emergency baseline life-support resources instead of silently cancelling.
 */
export function evaReturnAboard(
  ctx: Context,
  characterId: string,
  allowSafeHarbor = true,
) {
  const actor = ctx.db.character.id.find(characterId);
  const body = ctx.db.evaBody.characterId.find(characterId);
  if (!actor || !body) return false;
  if (actor.shipId) followShip(ctx, characterId, actor.shipId);
  const access = actor.shipId
    ? ownedDeckAccess(ctx, actor, actor.shipId)
    : undefined;
  if (access) {
    const location = {
      characterId: actor.id,
      visitId: body.visitId,
      instanceId: actor.shipId,
      deckId: access.deck.id,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      gantryVisit: "",
      revision: 0n,
    };
    const spot = freeDeckSpot(
      ctx,
      actor,
      access.instance,
      access.deck,
      location,
      [access.instance.spawnX, access.instance.spawnY],
    );
    if (spot) {
      commitAboard(
        ctx,
        actor,
        body,
        actor.shipId,
        access.deck.id,
        [spot.x, spot.y],
        access,
      );
      zeroInput(ctx, actor.id);
      return true;
    }
  }

  if (!allowSafeHarbor) return false;
  // Safe harbour: the own ship is missing or full. Nobody is left in a system without their ship.
  const harbour = harbourOf(ctx.db, actor.shipId),
    [hx, hy] = safeHarborFallbackPoint(ctx.db, harbour);
  clearOutgoingEvaTethers(ctx, actor.id);
  writeBody(ctx, {
    ...body,
    systemId: harbour.systemId,
    phase: "free",
    x: hx,
    y: hy,
    vx: 0,
    vy: 0,
    heading: 0,
    anchorShipId: "",
    localX: 0,
    localY: 0,
    localHeading: 0,
    refShipId: "",
    refVx: 0,
    refVy: 0,
    forward: 0,
    strafe: 0,
    turn: 0,
    walking: false,
    returnEndsMicros: 0n,
    revision: body.revision + 1n,
  });
  const suit = ctx.db.evaSuit?.characterId.find(actor.id);
  if (suit) {
    const norm = normalizeSuit(suit);
    ctx.db.evaSuit.characterId.update({
      ...norm,
      omega: 0,
      facingActive: false,
      oxygenLitres: Math.max(
        norm.oxygenLitres,
        EVA_SUIT_RESOURCES.maxOxygenLitres * 0.5,
      ),
      powerJ: Math.max(norm.powerJ, EVA_SUIT_RESOURCES.maxPowerJ * 0.35),
      propellantKg: Math.max(
        norm.propellantKg,
        EVA_SUIT_RESOURCES.maxPropellantKg * 0.5,
      ),
      helmetSealed: true,
      sealIntegrity: Math.max(norm.sealIntegrity, 0.5),
      revision: norm.revision + 1n,
    });
  }
  zeroInput(ctx, actor.id);
  recordLifecycleEvent(
    ctx,
    { objectId: actor.id, objectKind: "character" },
    "object.updated",
    {
      causationId: `eva-fallback:${actor.id}:${ctx.timestamp.microsSinceUnixEpoch}`,
      actorId: actor.id,
    },
    { action: "eva.station_fallback", systemId: body.systemId, x: hx, y: hy },
  );
  return true;
}

// ------------------------------------------------------------------ tick

function freshInput(ctx: Context, actor: CharacterRow) {
  const command = ctx.db.input.characterId.find(actor.id);
  if (
    !command ||
    !actor.connected ||
    !auth.canConsume(ctx, actor.owner) ||
    !consumeInputControl(ctx, actor.id) ||
    isDead(ctx, actor.id) ||
    ctx.timestamp.microsSinceUnixEpoch - command.updatedMicros >=
      INPUT_FRESH_MICROS
  )
    return undefined;
  return command;
}

/** Contact damage with leeway (alive bodies only); death goes through the ordinary path. */
function applyImpact(ctx: Context, characterId: string, speed: number) {
  const damage = evaImpactDamage(speed);
  if (damage > 0 && !isDead(ctx, characterId)) {
    damageCharacter(ctx, characterId, damage);
    const existing = ctx.db.evaSuit.characterId.find(characterId);
    if (existing) {
      const current = normalizeSuit(existing);
      const nextIntegrity = Math.max(0, current.sealIntegrity - damage / 200);
      if (nextIntegrity !== current.sealIntegrity)
        ctx.db.evaSuit.characterId.update({
          ...current,
          sealIntegrity: nextIntegrity,
        });
    }
  }
}

function toFree(
  body: EvaRow,
  w: { x: number; y: number; vx: number; vy: number; heading: number },
  tick: bigint,
): EvaRow {
  return {
    ...body,
    x: w.x,
    y: w.y,
    vx: w.vx,
    vy: w.vy,
    heading: w.heading,
    phase: "free",
    anchorShipId: "",
    localX: 0,
    localY: 0,
    localHeading: 0,
    refVx: w.vx,
    refVy: w.vy,
    serverTick: tick,
    revision: body.revision + 1n,
  };
}

/** The suit's intent this tick: thrust direction from the input row, facing and mode from the suit. */
function intentOf(
  suit: SuitRow,
  input: { dx: number; dy: number; turn: number },
): EvaSuitIntent {
  return {
    dx: input.dx,
    dy: input.dy,
    facing: suit.facingActive ? suit.facing : null,
    mode: (suit.mode === "free" ? "free" : "hold") as EvaSuitMode,
    turn: input.turn,
  };
}

const ZERO_ALLOCATION: EvaSuitAllocation = {
  achieved: { fx: 0, fy: 0, torque: 0 },
  throttles: [],
};

/**
 * Persist suit spin, frame-converted facing, mass and passive tick resource drain WITHOUT bumping
 * `revision` (passive tick updates never conflict with CAS reducers). Preserves any `sealIntegrity`
 * degradation committed by `applyImpact` during the tick.
 */
function persistSuitStep(
  ctx: Context,
  suit: SuitRow,
  omega: number,
  facing: number,
  allocation: EvaSuitAllocation,
) {
  const latest = ctx.db.evaSuit.characterId.find(suit.characterId);
  const base = latest ? normalizeSuit(latest) : suit;
  const nextResources = stepEvaSuitResources(base, {
    allocation,
    dt: EVA.tickSeconds,
    mode: base.mode === "free" ? "free" : "hold",
  });
  const { oxygenUse, suitUse } = effectsOf(ctx.db, suit.characterId);
  // What is empty is empty: a share of the last drop would never end.
  const used = (before: number, after: number, share: number) =>
    after <= 0 ? 0 : before - (before - after) * share;
  const next: SuitRow = {
    ...base,
    omega,
    facing,
    massKg: suit.massKg,
    oxygenLitres: used(
      base.oxygenLitres,
      nextResources.oxygenLitres,
      oxygenUse,
    ),
    powerJ: used(base.powerJ, nextResources.powerJ, suitUse),
    propellantKg: used(base.propellantKg, nextResources.propellantKg, suitUse),
  };
  if (
    latest &&
    next.omega === base.omega &&
    next.facing === base.facing &&
    next.massKg === base.massKg &&
    next.oxygenLitres === base.oxygenLitres &&
    next.powerJ === base.powerJ &&
    next.propellantKg === base.propellantKg
  )
    return;
  writeSuit(ctx, next);
}

const suitAvailability = (suit: SuitRow) =>
  suit.propellantKg > 0 && suit.powerJ > 0 ? 1 : 0;

/** A nearby hull can sweep across the suit and end beyond its reach in one tick. */
function meetShip(
  ctx: Context,
  actor: CharacterRow,
  body: EvaRow,
  state: EvaFreeState,
  motion: MotionRow,
  model: EvaShipModel,
) {
  const travel =
    Math.hypot(state.x - body.x, state.y - body.y) +
    Math.hypot(motion.vx, motion.vy) * EVA.tickSeconds;
  if (
    Math.hypot(state.x - motion.x, state.y - motion.y) >
    model.radiusM + EVA.bodyRadiusM + travel
  )
    return;
  return evaWorldContact(
    model,
    poseOf(motion),
    state,
    passableEntries(ctx, actor, motion.shipId),
    body,
  );
}

/** A station's nearest exit can be inside a berthed ship. Only resolve
 * door access for ships that actually stand in the way of the correction. */
function meetStation(
  ctx: Context,
  actor: CharacterRow,
  body: EvaRow,
  state: EvaFreeState,
  ships: ReturnType<typeof nearbyShips>,
  nearby: StationPlace[],
) {
  let openings: Map<string, Set<string>> | undefined;
  return stationContact(
    ctx.db,
    actor.owner,
    body.systemId,
    state,
    body,
    (x, y) =>
      ships.some(({ motion, model }) => {
        if (
          Math.hypot(x - motion.x, y - motion.y) >
          model.radiusM + EVA.bodyRadiusM
        )
          return false;
        openings ??= new Map();
        let open = openings.get(motion.shipId);
        if (!open) {
          open = passableEntries(ctx, actor, motion.shipId);
          openings.set(motion.shipId, open);
        }
        return evaBodyBlocked(model, worldToShip(poseOf(motion), [x, y]), open);
      }),
    nearby,
  );
}

function stepLocal(
  ctx: Context,
  actor: CharacterRow,
  body: EvaRow,
  suit: SuitRow,
  input: { dx: number; dy: number; turn: number },
  tick: bigint,
  nearby: StationPlace[],
) {
  const shipId = body.anchorShipId;
  const motion = shipMotionOf(ctx.db, shipId);
  const model = motion && evaModelFor(ctx.db, shipId);
  if (!motion || !model || motion.systemId !== body.systemId) {
    // The ship went away: float free where the body was, with its last velocity.
    writeBody(ctx, toFree(body, body, tick));
    persistSuitStep(
      ctx,
      suit,
      suit.omega,
      wrapAngle(suit.facing + (body.heading - body.localHeading)),
      ZERO_ALLOCATION,
    );
    return;
  }
  const pose = poseOf(motion);
  // Local velocity recovered exactly from the stored world velocity and last tick's ship velocity
  // (the reference), in last tick's ship frame (heading − localHeading).
  const legacy = body.phase !== "local";
  const lastShipHeading = body.heading - body.localHeading;
  const rel = legacy ? [0, 0] : [body.vx - body.refVx, body.vy - body.refVy];
  const c = Math.cos(-lastShipHeading),
    s = Math.sin(-lastShipHeading);
  const start = {
    x: body.localX,
    y: body.localY,
    vx: c * rel[0] - s * rel[1],
    vy: s * rel[0] + c * rel[1],
    heading: body.localHeading,
    omega: suit.omega,
  };
  // Dropped into world space when the ship out-accelerates the suit or the body is far out.
  const release = evaReleaseReason(
    pose,
    model.radiusM,
    [start.x, start.y],
    legacy || body.refShipId !== shipId ? undefined : [body.refVx, body.refVy],
  );
  if (release) {
    // Inertia: the body keeps last tick's world velocity (the suit could not follow).
    const w = localToWorld(pose, start);
    writeBody(
      ctx,
      toFree(
        body,
        { x: w.x, y: w.y, vx: body.vx, vy: body.vy, heading: w.heading },
        tick,
      ),
    );
    persistSuitStep(
      ctx,
      suit,
      suit.omega,
      wrapAngle(suit.facing + pose.heading),
      ZERO_ALLOCATION,
    );
    return;
  }
  const open = passableEntries(ctx, actor, shipId);
  const step = stepEvaLocal(
    model,
    start,
    intentOf(suit, input),
    open,
    evaSuitMass(suit.massKg - EVA_SUIT.bodyMassKg),
    EVA.tickSeconds,
    suitAvailability(suit),
  );
  applyImpact(ctx, actor.id, step.impactSpeed);
  const next = step.state;
  // Doorway hand-off inward: the same point becomes a deck position.
  const entry = evaEntryThrough(model, [next.x, next.y], open);
  if (
    entry &&
    !isDead(ctx, actor.id) &&
    stepAboard(ctx, actor, body, shipId, [next.x, next.y])
  ) {
    persistSuitStep(ctx, suit, 0, suit.facing, step.allocation);
    return;
  }
  let w = localToWorld(pose, next);
  const ships = nearbyShips(ctx.db, body.systemId, w.x, w.y);
  let worldState = { ...w, omega: next.omega };
  let contacted = false;
  // A local reference does not make other nearby hulls intangible.
  for (const { motion: other, model: otherHull } of ships) {
    if (other.shipId === shipId) continue;
    const contact = meetShip(ctx, actor, body, worldState, other, otherHull);
    if (!contact) continue;
    worldState = { ...worldState, ...contact.body };
    contacted = true;
    applyImpact(ctx, actor.id, contact.impactSpeed);
  }
  const rocks = rocksAround(ctx.db, body.systemId, worldState);
  for (const wall of [
    rockContact(ctx.db, rocks, worldState),
    meetStation(ctx, actor, body, worldState, ships, nearby),
  ]) {
    if (!wall) continue;
    worldState = { ...worldState, ...wall.body };
    contacted = true;
    applyImpact(ctx, actor.id, wall.impactSpeed);
  }
  if (!ctx.db.evaBody.characterId.find(actor.id)) return;
  const captured = evaRecaptureShip(
    ships.map(({ motion, model }) => ({
      id: motion.shipId,
      pose: poseOf(motion),
      radiusM: model.radiusM,
    })),
    worldState,
    shipId,
  );
  // The ship goes on, and the suit stays at the station or the rock.
  if (
    !captured &&
    evaStaysAtStation(
      { id: shipId, pose, radiusM: model.radiusM },
      worldState,
      nearestHold(
        stationBeside(ctx.db, actor.owner, body.systemId, worldState),
        rocks,
        worldState,
      ),
    )
  ) {
    writeBody(ctx, {
      ...toFree(body, worldState, tick),
      ...evaSuitPresentation(step.allocation),
      walking: false,
    });
    persistSuitStep(
      ctx,
      suit,
      next.omega,
      wrapAngle(suit.facing + pose.heading),
      step.allocation,
    );
    return;
  }
  if (captured) {
    const targetPose = poseOf(
      ships.find((candidate) => candidate.motion.shipId === captured)!.motion,
    );
    const local = worldToLocal(targetPose, worldState);
    const targetWorld = localToWorld(targetPose, local);
    writeBody(ctx, {
      ...body,
      ...evaSuitPresentation(step.allocation),
      x: targetWorld.x,
      y: targetWorld.y,
      vx: targetWorld.vx,
      vy: targetWorld.vy,
      heading: targetWorld.heading,
      refVx: targetWorld.refVx,
      refVy: targetWorld.refVy,
      phase: "local",
      anchorShipId: captured,
      refShipId: captured,
      localX: local.x,
      localY: local.y,
      localHeading: local.heading,
      walking: false,
      serverTick: tick,
      revision: body.revision + 1n,
    });
    persistSuitStep(
      ctx,
      suit,
      next.omega,
      wrapAngle(suit.facing + pose.heading - targetPose.heading),
      step.allocation,
    );
    return;
  }
  const resolved = contacted ? worldToLocal(pose, worldState) : next;
  if (contacted) w = localToWorld(pose, resolved);
  const shown = evaSuitPresentation(step.allocation);
  const moved = {
    ...body,
    x: w.x,
    y: w.y,
    vx: w.vx,
    vy: w.vy,
    heading: w.heading,
    refVx: w.refVx,
    refVy: w.refVy,
    phase: "local",
    anchorShipId: shipId,
    localX: resolved.x,
    localY: resolved.y,
    localHeading: resolved.heading,
    refShipId: shipId,
    ...shown,
    walking: false,
    serverTick: tick,
  };
  if (
    moved.x !== body.x ||
    moved.y !== body.y ||
    moved.vx !== body.vx ||
    moved.vy !== body.vy ||
    moved.heading !== body.heading ||
    moved.phase !== body.phase ||
    moved.forward !== body.forward ||
    moved.strafe !== body.strafe ||
    moved.turn !== body.turn ||
    moved.localX !== body.localX ||
    moved.localY !== body.localY ||
    moved.returnEndsMicros !== body.returnEndsMicros
  )
    writeBody(ctx, moved);
  persistSuitStep(ctx, suit, next.omega, suit.facing, step.allocation);
}

function stepFree(
  ctx: Context,
  actor: CharacterRow,
  body: EvaRow,
  suit: SuitRow,
  input: { dx: number; dy: number; turn: number },
  tick: bigint,
  nearby: StationPlace[],
) {
  const ships = nearbyShips(ctx.db, body.systemId, body.x, body.y);
  const candidates: EvaReferenceCandidate[] = ships.map(
    ({ motion, model }) => ({
      id: motion.shipId,
      pose: poseOf(motion),
      radiusM: model.radiusM,
    }),
  );
  const rocks = rocksAround(ctx.db, body.systemId, body),
    station = nearestHold(
      stationBeside(ctx.db, actor.owner, body.systemId, body),
      rocks,
      body,
    ),
    ref = evaReference(candidates, [body.x, body.y], station);
  const vRef: [number, number] = ref ? ref.velocity : [body.refVx, body.refVy];
  const previous: [number, number] =
    ref && ref.id === body.refShipId ? [body.refVx, body.refVy] : vRef;
  const step = stepEvaFree(
    {
      x: body.x,
      y: body.y,
      vx: body.vx,
      vy: body.vy,
      heading: body.heading,
      omega: suit.omega,
    },
    intentOf(suit, input),
    evaSuitMass(suit.massKg - EVA_SUIT.bodyMassKg),
    vRef,
    EVA.tickSeconds,
    previous,
    suitAvailability(suit),
  );
  let state = step.state;
  // Hulls are solid: a ship that moved into the body (or the body into it) pushes it out.
  for (const { motion, model } of ships) {
    const contact = meetShip(ctx, actor, body, state, motion, model);
    if (!contact) continue;
    state = contact.body;
    applyImpact(ctx, actor.id, contact.impactSpeed);
  }
  for (const wall of [
    rockContact(ctx.db, rocks, state),
    meetStation(ctx, actor, body, state, ships, nearby),
  ]) {
    if (!wall) continue;
    state = wall.body;
    applyImpact(ctx, actor.id, wall.impactSpeed);
  }
  if (!ctx.db.evaBody.characterId.find(actor.id)) return;
  const shown = evaSuitPresentation(step.allocation);
  // Captured into a ship's frame: ride along from now on.
  const captured = evaCaptureShip(candidates, state, station);
  if (captured) {
    const pose = candidates.find((c) => c.id === captured)!.pose;
    const local = worldToLocal(pose, state);
    const w = localToWorld(pose, local);
    writeBody(ctx, {
      ...body,
      x: w.x,
      y: w.y,
      vx: w.vx,
      vy: w.vy,
      heading: w.heading,
      refVx: w.refVx,
      refVy: w.refVy,
      phase: "local",
      anchorShipId: captured,
      localX: local.x,
      localY: local.y,
      localHeading: local.heading,
      refShipId: captured,
      ...shown,
      walking: false,
      serverTick: tick,
      revision: body.revision + 1n,
    });
    persistSuitStep(
      ctx,
      suit,
      state.omega,
      wrapAngle(suit.facing - pose.heading),
      step.allocation,
    );
    return;
  }
  const next = {
    ...body,
    x: state.x,
    y: state.y,
    vx: state.vx,
    vy: state.vy,
    heading: state.heading,
    refShipId: ref?.id ?? "",
    refVx: vRef[0],
    refVy: vRef[1],
    ...shown,
    walking: false,
    serverTick: tick,
  };
  if (
    next.x !== body.x ||
    next.y !== body.y ||
    next.vx !== body.vx ||
    next.vy !== body.vy ||
    next.heading !== body.heading ||
    next.forward !== body.forward ||
    next.strafe !== body.strafe ||
    next.turn !== body.turn ||
    next.refShipId !== body.refShipId ||
    next.returnEndsMicros !== body.returnEndsMicros
  )
    writeBody(ctx, next);
  persistSuitStep(ctx, suit, state.omega, suit.facing, step.allocation);
}

function stepBody(ctx: Context, body: EvaRow, tick: bigint) {
  const actor = ctx.db.character.id.find(body.characterId);
  if (!actor) {
    ctx.db.evaBody.characterId.delete(body.characterId);
    if (ctx.db.evaSuit.characterId.find(body.characterId))
      ctx.db.evaSuit.characterId.delete(body.characterId);
    return;
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    body.returnEndsMicros &&
    now >= body.returnEndsMicros &&
    !isDead(ctx, actor.id)
  ) {
    if (evaReturnAboard(ctx, actor.id)) return;
    body = { ...body, returnEndsMicros: 0n };
  }
  let suit = suitOf(ctx, body);
  // The carried mass is refreshed about once a second (inventory changes are rare outside).
  if (stepStarts(now, 1_000_000n))
    suit = { ...suit, massKg: suitedMassKg(ctx, actor.id) };
  const command = freshInput(ctx, actor);
  const input = {
    dx: command?.dx ?? 0,
    dy: command?.dy ?? 0,
    turn: command?.turn ?? 0,
  };
  if (body.phase === "bay") {
    const moved = walkApron(ctx, body, input, tick);
    if (moved) writeBody(ctx, moved);
    return;
  }
  const nearby: StationPlace[] = [];
  if (inShipFrame(body)) stepLocal(ctx, actor, body, suit, input, tick, nearby);
  else stepFree(ctx, actor, body, suit, input, tick, nearby);
  if (!nearby.length && body.phase !== "curtain") return;
  const next = ctx.db.evaBody.characterId.find(actor.id);
  if (!next) return;
  const crossing = crossBay(ctx, body, next, nearby, (host, bay) =>
    nearbyShips(ctx.db, body.systemId, next.x, next.y).some(
      ({ motion, model }) => {
        const { side, out } = hatchOffsets(
          bay.frame,
          worldToStation(host, [motion.x, motion.y]),
        );
        const radius = model.radiusM + EVA.bodyRadiusM;
        return (
          Math.abs(side) < bay.halfM + radius &&
          out < radius &&
          out > -bay.depthM - radius
        );
      },
    ),
  );
  if (crossing) writeBody(ctx, crossing);
  else if (
    next.phase === "curtain" &&
    Math.hypot(next.x - body.x, next.y - body.y) > 0
  )
    writeBody(ctx, { ...next, phase: "free" });
}

/** Scheduled step (20 Hz, after the shared world stepped ships and ship logic ran). */
export function stepEva(ctx: Context) {
  // Milestone-1 airlock cycles no longer run: clear any left from before the upgrade.
  let stale = 0;
  for (const cycle of [...ctx.db.evaAirlockCycle.iter()]) {
    if (++stale > STALE_CYCLES_PER_TICK) break;
    ctx.db.evaAirlockCycle.characterId.delete(cycle.characterId);
  }
  const tick = ctx.timestamp.microsSinceUnixEpoch / 50_000n;
  const bodies: EvaRow[] = [];
  for (const body of ctx.db.evaBody.iter()) {
    if (bodies.length >= EVA_BODIES_PER_TICK) break;
    bodies.push(body);
  }
  bodies.sort((a, b) =>
    a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : 0,
  );
  for (const body of bodies) {
    const current = ctx.db.evaBody.characterId.find(body.characterId);
    if (current) stepBody(ctx, current, tick);
  }
  stepEvaTethers(ctx);
  stepOutsideReach(ctx, ctx.timestamp.microsSinceUnixEpoch);
}

/** Clear an EVA character's input, aim and outgoing tether when they leave or die (used by death release). */
export function clearEvaIntent(ctx: Context, characterId: string) {
  clearAim(ctx, characterId);
  zeroInput(ctx, characterId);
  clearOutgoingEvaTethers(ctx, characterId);
}

// ------------------------------------------------------------------ combat

/** A hull lies between two places in space; an open door in it lets through. */
export function hullBetween(
  ctx: Pick<Context, "db">,
  systemId: string,
  from: Readonly<{ x: number; y: number }>,
  to: Readonly<{ x: number; y: number }>,
  /** The ship that the line starts from. */
  except?: string,
): boolean {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  return nearbyShips(ctx.db, systemId, from.x, from.y).some(
    ({ motion, model }) => {
      if (motion.shipId === except) return false;
      const binding = shipPrefabBinding(ctx.db, motion.shipId);
      return !!castEvaHullBeam(
        model,
        poseOf(motion),
        [from.x, from.y],
        Math.atan2(dx, dy),
        Math.hypot(dx, dy),
        binding ? openExteriorDoors(ctx.db, binding) : undefined,
      );
    },
  );
}

/**
 * Beam of an EVA shooter in the world frame: stops at the first ship hull (respecting physically
 * open exterior doorways), asteroid/celestial circle, or other EVA body (connected, alive).
 */
export function resolveEvaShot(
  ctx: Context,
  body: EvaRow,
  angle: number,
  rangeM: number,
) {
  let obstacle:
    | {
        kind: "ship" | "asteroid";
        targetId: string;
        distanceM: number;
        point: [number, number];
      }
    | undefined;
  const ships = nearbyShips(ctx.db, body.systemId, body.x, body.y);
  for (const { motion, model } of ships) {
    const binding = shipPrefabBinding(ctx.db, motion.shipId);
    const open = binding
      ? openExteriorDoors(ctx.db, binding)
      : new Set<string>();
    const hit = castEvaHullBeam(
      model,
      poseOf(motion),
      [body.x, body.y],
      angle,
      obstacle ? obstacle.distanceM : rangeM,
      open,
    );
    if (hit && (!obstacle || hit.distanceM < obstacle.distanceM))
      obstacle = {
        kind: "ship",
        targetId: motion.shipId,
        distanceM: hit.distanceM,
        point: hit.point,
      };
  }
  const circles: CircleBeamTarget[] = fieldRocksForShot(
    ctx.db,
    body.systemId,
    body,
    {
      x: body.x + Math.sin(angle) * rangeM,
      y: body.y + Math.cos(angle) * rangeM,
    },
    rockInStation(ctx.db, ctx.sender, body.systemId),
  );
  const cells = neighboringSpatialCells(spatialCell(body));
  if (ctx.db.fieldAsteroid?.by_cell) {
    const inStation = rockInStation(ctx.db, ctx.sender, body.systemId);
    let scanned = 0;
    for (const cell of cells) {
      for (const rock of ctx.db.fieldAsteroid.by_cell.filter([
        body.systemId,
        BigInt(cell.cellX),
        BigInt(cell.cellY),
      ])) {
        if (++scanned > 512) break;
        if (
          rock.systemId === body.systemId &&
          // A rock below the plane of the ships stops no shot in it.
          onPlane({ ...rock, height: rock.height ?? 0 }) &&
          !inStation(rock)
        )
          circles.push({
            id: rock.id,
            x: rock.x,
            y: rock.y,
            radius: rock.radius,
          });
      }
      if (scanned > 512) break;
    }
  }
  if (ctx.db.bodyWorldMotion?.by_cell && ctx.db.systemBody?.id) {
    let scanned = 0;
    for (const cell of cells) {
      for (const motion of ctx.db.bodyWorldMotion.by_cell.filter([
        body.systemId,
        BigInt(cell.cellX),
        BigInt(cell.cellY),
      ])) {
        if (++scanned > 256) break;
        if (motion.systemId !== body.systemId) continue;
        const def = ctx.db.systemBody.id.find(motion.bodyId);
        if (def && !isBackdrop(def.kind) && def.radius > 0)
          circles.push({
            id: motion.bodyId,
            x: motion.x,
            y: motion.y,
            radius: def.radius,
          });
      }
      if (scanned > 256) break;
    }
  }
  if (circles.length) {
    const circleHit = castCircleBeam(
      [body.x, body.y],
      angle,
      obstacle ? obstacle.distanceM : rangeM,
      circles,
    );
    if (circleHit && (!obstacle || circleHit.distanceM < obstacle.distanceM))
      obstacle = {
        kind: "asteroid",
        targetId: circleHit.id,
        distanceM: circleHit.distanceM,
        point: circleHit.point,
      };
  }
  const targets: { id: string; x: number; y: number }[] = [];
  let examined = 0;
  for (const cell of cells)
    for (const other of ctx.db.evaBody.by_cell.filter([
      body.systemId,
      BigInt(cell.cellX),
      BigInt(cell.cellY),
    ])) {
      if (++examined > 512) break;
      if (
        other.characterId === body.characterId ||
        other.systemId !== body.systemId
      )
        continue;
      const character = ctx.db.character.id.find(other.characterId);
      if (!character?.connected || isDead(ctx, other.characterId)) continue;
      targets.push({ id: other.characterId, x: other.x, y: other.y });
    }
  const maxCharDistance = obstacle ? obstacle.distanceM : rangeM;
  const hit = castCharacterBeam(
    [body.x, body.y],
    angle,
    maxCharDistance,
    targets,
    EVA.bodyRadiusM,
  );
  if (hit)
    return {
      kind: "character" as const,
      targetId: hit.id,
      distanceM: hit.distanceM,
      point: hit.point,
    };
  if (obstacle) return obstacle;
  return {
    kind: "none" as const,
    targetId: "",
    distanceM: rangeM,
    point: [
      body.x + Math.sin(angle) * rangeM,
      body.y + Math.cos(angle) * rangeM,
    ] as [number, number],
  };
}

/** Impart Newtonian weapon recoil impulse opposite to the shot direction in world space. */
export function applyEvaRecoil(
  ctx: Context,
  body: EvaRow,
  angle: number,
  impulseNs: number,
) {
  if (!Number.isFinite(impulseNs) || !(impulseNs > 0)) return;
  const current = ctx.db.evaBody.characterId.find(body.characterId);
  if (!current) return;
  const suit = ctx.db.evaSuit?.characterId.find(body.characterId);
  const massKg =
    suit && Number.isFinite(suit.massKg) && suit.massKg > 0
      ? suit.massKg
      : suitedMassKg(ctx, body.characterId);
  const dv = impulseNs / massKg;
  ctx.db.evaBody.characterId.update({
    ...current,
    vx: current.vx - Math.sin(angle) * dv,
    vy: current.vy - Math.cos(angle) * dv,
    revision: current.revision + 1n,
  });
}

// ------------------------------------------------------------------ views

export const ownEvaBodyProjection = t.row("EvaBodyStatus", {
  characterId: t.string().primaryKey(),
  systemId: t.string(),
  phase: t.string(),
  x: t.f64(),
  y: t.f64(),
  vx: t.f64(),
  vy: t.f64(),
  heading: t.f64(),
  anchorShipId: t.string(),
  localX: t.f64(),
  localY: t.f64(),
  localHeading: t.f64(),
  refShipId: t.string(),
  forward: t.f64(),
  strafe: t.f64(),
  turn: t.f64(),
  walking: t.bool(),
  exitShipId: t.string(),
  visitId: t.string(),
  deckId: t.string(),
  returnEndsMicros: t.u64(),
  stranded: t.bool(),
  serverTick: t.u64(),
  revision: t.u64(),
});
// Keep the suit wire layout stable across a rolling client release.
export const exposureProjection = t.row("ExposureStatus", {
  characterId: t.string().primaryKey(),
  exposureDueMicros: t.u64(),
});
export function ownExposure(ctx: ReadContext) {
  const actor = ownActor(ctx);
  if (!actor) return [];
  const due = ctx.db.evaSuit.characterId.find(actor.id)?.lastExposureMicros;
  return due ? [{ characterId: actor.id, exposureDueMicros: due }] : [];
}
export const ownEvaSuitProjection = t.row("EvaSuitStatus", {
  characterId: t.string().primaryKey(),
  mode: t.string(),
  facing: t.f64(),
  facingActive: t.bool(),
  omega: t.f64(),
  massKg: t.f64(),
  oxygenLitres: t.f64(),
  powerJ: t.f64(),
  propellantKg: t.f64(),
  helmetSealed: t.bool(),
  sealIntegrity: t.f64(),
  maglockRequested: t.bool(),
  maglockActive: t.bool(),
  revision: t.u64(),
  nightVision: t.bool(),
  lamp: t.bool(),
});
export const shipGravityProjection = t.row("ShipGravityStatus", {
  shipId: t.string().primaryKey(),
  enabled: t.bool(),
  effective: t.bool(),
  revision: t.u64(),
});
export const ownEvaCycleProjection = t.row("EvaAirlockCycleStatus", {
  characterId: t.string().primaryKey(),
  shipId: t.string(),
  airlockId: t.string(),
  direction: t.string(),
  startedMicros: t.u64(),
  endsMicros: t.u64(),
});
export const visibleEvaBodyProjection = t.row("VisibleEvaBody", {
  characterId: t.string().primaryKey(),
  name: t.string(),
  systemId: t.string(),
  phase: t.string(),
  x: t.f64(),
  y: t.f64(),
  vx: t.f64(),
  vy: t.f64(),
  heading: t.f64(),
  /** In a ship's frame (`local`): the ship and the ship-local point; empty/0 while free. */
  anchorShipId: t.string(),
  localX: t.f64(),
  localY: t.f64(),
  localHeading: t.f64(),
  forward: t.f64(),
  strafe: t.f64(),
  turn: t.f64(),
  walking: t.bool(),
  cycling: t.bool(),
  dead: t.bool(),
  connected: t.bool(),
  appearanceJson: t.string(),
  equipmentJson: t.string(),
  aimActive: t.bool(),
  aimAngle: t.f64(),
  shotSequence: t.u64(),
  /** World end point of the latest accepted shot fired in EVA. */
  shotX: t.f64(),
  shotY: t.f64(),
  shotStruck: t.bool(),
  serverTick: t.u64(),
});

function ownActor(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor?.connected ? actor : undefined;
}

export function ownEvaBody(ctx: ReadContext) {
  const actor = ownActor(ctx);
  const body = actor && ctx.db.evaBody.characterId.find(actor.id);
  if (!actor || !body) return [];
  return [
    {
      characterId: body.characterId,
      systemId: body.systemId,
      phase: body.phase,
      x: body.x,
      y: body.y,
      vx: body.vx,
      vy: body.vy,
      heading: body.heading,
      anchorShipId: body.anchorShipId,
      localX: body.localX,
      localY: body.localY,
      localHeading: body.localHeading,
      refShipId: body.refShipId,
      forward: body.forward,
      strafe: body.strafe,
      turn: body.turn,
      walking: body.walking,
      exitShipId: body.exitShipId,
      visitId: body.visitId,
      deckId: body.deckId,
      returnEndsMicros: body.returnEndsMicros,
      stranded: evaStranded(ctx.db, actor, body),
      serverTick: body.serverTick,
      revision: body.revision,
    },
  ];
}

/** The actor's own suit status (resources, seal, IFCS mode and live maglock state). */
export function ownEvaSuit(ctx: ReadContext) {
  const actor = ownActor(ctx);
  if (!actor) return [];
  const raw = ctx.db.evaSuit.characterId.find(actor.id);
  const suit = raw
    ? normalizeSuit(raw)
    : defaultSuitRow(ctx, actor.id, actor.owner, 0);
  const inEva = !!ctx.db.evaBody.characterId.find(actor.id);
  const location = !inEva
    ? ctx.db.constructionLocation.characterId.find(actor.id)
    : undefined;
  const aboard = !!location && actor.shipId === location.instanceId;
  const gravity = aboard ? shipDeckGravityOn(ctx, location.instanceId) : false;
  const maglockActive = maglockBootsActive({
    aboard,
    boots: equippedBootsId(ctx, actor.id),
    gravity,
    enabled: suit.maglockRequested,
  });
  return [
    {
      characterId: suit.characterId,
      mode: suit.mode,
      facing: suit.facing,
      facingActive: suit.facingActive,
      omega: suit.omega,
      massKg: suit.massKg,
      oxygenLitres: suit.oxygenLitres,
      powerJ: suit.powerJ,
      propellantKg: suit.propellantKg,
      helmetSealed: suit.helmetSealed,
      sealIntegrity: suit.sealIntegrity,
      maglockRequested: suit.maglockRequested,
      maglockActive,
      revision: suit.revision,
      nightVision: suit.nightVision,
      lamp: suit.lamp,
    },
  ];
}

function readableGravityShips(ctx: ReadContext): Set<string> {
  const ids = new Set<string>();
  let count = 0;
  for (const ship of ctx.db.ship.by_owner.filter(ctx.sender)) {
    if (++count > 64) break;
    ids.add(ship.id);
  }
  count = 0;
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    if (++count > 4) break;
    const visit = ctx.db.constructionPassengerVisit.characterId.find(actor.id);
    if (
      visit?.shipId === actor.shipId &&
      acceptedPassengerAccess(ctx, actor.id).readInterior
    )
      ids.add(actor.shipId);
  }
  return ids;
}

/** Actor-scoped interior deck gravity status for owned ships and currently visited passenger ships. */
export function ownShipGravity(ctx: ReadContext) {
  return [...readableGravityShips(ctx)].sort().map((shipId) => {
    const row = ctx.db.shipGravityState?.shipId.find(shipId);
    return {
      shipId,
      enabled: row ? row.enabled : true,
      effective: shipDeckGravityOn(ctx, shipId),
      revision: row?.revision ?? 0n,
    };
  });
}

export function ownEvaAirlockCycle(ctx: ReadContext) {
  const actor = ownActor(ctx);
  const cycle = actor && ctx.db.evaAirlockCycle.characterId.find(actor.id);
  return cycle
    ? [
        {
          characterId: cycle.characterId,
          shipId: cycle.shipId,
          airlockId: cycle.airlockId,
          direction: cycle.direction,
          startedMicros: cycle.startedMicros,
          endsMicros: cycle.endsMicros,
        },
      ]
    : [];
}

/** Whether somebody floating there is in sight for this observer. */
export const seesOutside = (
  origin: NonNullable<ReturnType<typeof spaceObserver>>,
  body: { x: number; y: number },
) => withinSpaceDiscovery(origin.point, body) && origin.sees(body);

/**
 * EVA bodies a viewer can see: the same admission as `visible_ship_motion` (one admitted,
 * connected character), bodies in the observer's 3×3 spatial cells within the exact 400 m
 * discovery distance, plus the viewer's own. The centre is the viewer's EVA body while outside,
 * else the viewer's ship. Columns exclude health numbers, inventory UUIDs and the stabiliser
 * reference.
 */
export function visibleEvaBodies(ctx: ReadContext) {
  const origin = spaceObserver(ctx);
  if (!origin) return [];
  const { admitted: admission, cells } = origin;
  const actor = ctx.db.character.id.find(admission.characterId);
  if (!actor) return [];
  const out = [];
  let examined = 0;
  for (const cell of cells)
    for (const body of ctx.db.evaBody.by_cell.filter([
      admission.systemId,
      BigInt(cell.cellX),
      BigInt(cell.cellY),
    ])) {
      if (++examined > 512) return out;
      if (body.systemId !== admission.systemId) continue;
      if (body.characterId !== actor.id && !seesOutside(origin, body)) continue;
      const character = ctx.db.character.id.find(body.characterId);
      if (!character) continue;
      const vitals = ctx.db.characterVitals.characterId.find(body.characterId),
        dead = vitals?.state === "dead" || vitals?.state === "downed";
      const aim = ctx.db.combatAim.characterId.find(body.characterId),
        aimActive = !!aim?.active && !dead;
      const shot = ctx.db.combatImpact.characterId.find(body.characterId),
        inSpace = !!shot && shot.shipId === "";
      const anchored = inShipFrame(body);
      out.push({
        characterId: body.characterId,
        name: character.name,
        systemId: body.systemId,
        phase: anchored ? "local" : body.phase === "bay" ? "bay" : "free",
        x: body.x,
        y: body.y,
        vx: body.vx,
        vy: body.vy,
        heading: body.heading,
        anchorShipId: anchored ? body.anchorShipId : "",
        localX: anchored ? body.localX : 0,
        localY: anchored ? body.localY : 0,
        localHeading: anchored ? body.localHeading : 0,
        forward: body.forward,
        strafe: body.strafe,
        turn: body.turn,
        walking: body.walking,
        cycling: false,
        dead,
        connected: character.connected,
        appearanceJson: visibleAppearance(ctx, body.characterId),
        equipmentJson: JSON.stringify(
          visibleEquipment(
            ctx.db.inventoryItem.by_character.filter(body.characterId),
            itemDefinitions(ctx).find,
            ctx.db,
          ),
        ),
        aimActive,
        aimAngle: aimActive ? aim!.angle : 0,
        shotSequence: inSpace ? shot!.shotSequence : 0n,
        shotX: inSpace ? shot!.x : 0,
        shotY: inSpace ? shot!.y : 0,
        shotStruck: inSpace && shot!.kind !== "none",
        serverTick: body.serverTick,
      });
    }
  return out.sort((a, b) =>
    a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : 0,
  );
}
