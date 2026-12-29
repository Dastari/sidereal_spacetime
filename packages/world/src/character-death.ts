/**
 * Character death and respawn (owner decision 2026-09-28, verbatim: "Death, die and respawn, no
 * loss of inventory yet.").
 *
 * - A hit that takes a character to zero health kills them (`damageCharacter`). Death releases
 *   every control grant and seat the way a disconnect does (pilot seat, station, couch/seat, aim,
 *   stale movement and helm input), but the session stays connected so the player sees the death
 *   screen. While dead, movement is ignored and aiming, firing, piloting and interacting are
 *   refused (`requireAlive`, the tick's `canPilot` and walking checks).
 * - `RESPAWN_MICROS` later the world tick respawns them automatically (connected or not):
 *   aboard their own ship at its trusted spawn point on the bound deck (where prefab assignment
 *   boards a character), searched in fixed rings for a free supported spot; otherwise, e.g. with
 *   no ship, as a passenger, or with the spawn blocked, in place on the current ship. Full health.
 * - Aboard a ship with a room without air they wake in a rescue suit (`rescue-suit`, #1563).
 * - Nothing is dropped: inventory, equipment and personal containers are never touched here.
 *
 * Every step is idempotent: a respawn only happens for a stored dead row, and writes an alive row.
 */
import { ABILITY_RULES } from "@sidereal/content/progression";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import {
  placeOnStation,
  wakeOnStation,
  returnToShip,
} from "./station-plan-host";
import { takeRally, type GearRow } from "./placed-gear";
import { countFall, nothingIsLost } from "./drones";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { saveCharacter } from "./character-place";
import type world from "./index";
import {
  conditionOf,
  respawnDue,
  respawnedVitals,
  type CharacterVitals,
} from "@sidereal/sim/combat-damage";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { gameShipAccess } from "@sidereal/sim/game-ship-access";
import { clearAim } from "./combat";
import { letGo } from "./crew-carry";
import { keepCrouched } from "./crew-stance";
import { fitsStationStairs } from "./station-visit";
import { endCrewWork } from "./crew-work";
import { leaveCouch } from "./interactions";
import { recoverConstructionPilotAuthority } from "./construction-pilot-authority";
import { constructionCollision } from "./construction-doors";
import { commitFlightCharacter } from "./construction-flight-dirty";
import { createConstructionStandingSupport } from "./construction-standing-support";
import { evaReturnAboard, restoreEvaSuitOnRespawn } from "./eva";
import { recordLifecycleEvent } from "./lifecycle";
import { spawnCorpseSalvage } from "./salvage";
import { clearSubstance } from "./substances";
import { leaveTalk } from "./rules/dialogues";
import { questFails } from "./rules/quests";
import { leaveReactions } from "./rules/reactions";
import { leaveScene } from "./rules/scenes";
import { giveRescueSuit } from "./rescue-suit";
import { releaseTractorBeamForCharacter } from "./tractor-beam";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type CharacterRow = NonNullable<
  ReturnType<Context["db"]["character"]["id"]["find"]>
>;
type VitalsRow = NonNullable<
  ReturnType<Context["db"]["characterVitals"]["characterId"]["find"]>
>;

/** Body radius and minimum spacing used when choosing a free respawn spot. */
const BODY_RADIUS_M = 0.3;
const BODY_SPACING_M = 0.65;
/** Respawns committed per tick; the rest follow on the next tick. */
const RESPAWNS_PER_TICK = 32;
const standingSupport = createConstructionStandingSupport();

export const vitalsOf = (row: VitalsRow): CharacterVitals => ({
  health: row.health,
  maxHealth: row.maxHealth,
  state: conditionOf(row.state),
  lastDamageMicros: row.lastDamageMicros,
  downedUntilMicros: row.downedUntilMicros,
  checkpointMicros: row.checkpointMicros,
});

/** Death releases control like a disconnect, without ending the session. Idempotent. */
export function releaseForDeath(
  ctx: Context,
  characterId: string,
  spawnCorpse = true,
) {
  const actor = ctx.db.character.id.find(characterId);
  if (!actor) return;
  clearSubstance(ctx, characterId);
  if (ctx.db.constructionPilotSeat.characterId.find(characterId))
    recoverConstructionPilotAuthority(ctx, characterId, "death");
  leaveCouch(ctx, characterId, "stand");
  const station = ctx.db.station.shipId.find(actor.shipId);
  if (
    station?.occupantId === characterId &&
    !ctx.db.constructionPilotSeat.characterId.find(characterId)
  )
    ctx.db.station.id.update({ ...station, occupantId: undefined });
  clearAim(ctx, characterId);
  if (
    ctx.db.crewStance?.characterId.find(characterId) &&
    fitsStationStairs(ctx, characterId, "standing")
  )
    ctx.db.crewStance.characterId.delete(characterId);
  endCrewWork(ctx, characterId);
  letGo(ctx, characterId);
  releaseTractorBeamForCharacter(ctx, characterId);
  leaveTalk(ctx, characterId);
  leaveReactions(ctx, characterId);
  leaveScene(ctx, characterId);
  // EVA: a death cancels a running airlock cycle (either direction); the body stays where it is.
  if (ctx.db.evaAirlockCycle.characterId.find(characterId))
    ctx.db.evaAirlockCycle.characterId.delete(characterId);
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
      brake: false,
    });
  const now = ctx.db.character.id.find(characterId);
  if (now?.sprinting) saveCharacter(ctx, { ...now, sprinting: false });
  if (!spawnCorpse) return;
  countFall(ctx, characterId);
  questFails(ctx, characterId, "fallen");
  if (!nothingIsLost(ctx, characterId)) spawnCorpseSalvage(ctx, characterId);
}

export function freeOfCrew(
  ctx: Context,
  shipId: string,
  deckId: string,
  characterId: string,
  x: number,
  y: number,
) {
  let count = 0;
  for (const l of ctx.db.constructionLocation.by_instance.filter(shipId)) {
    if (++count > 256) return false;
    if (l.characterId === characterId || l.deckId !== deckId) continue;
    const other = ctx.db.character.id.find(l.characterId);
    if (
      other &&
      other.shipId === shipId &&
      Math.hypot(other.localX - x, other.localY - y) < BODY_SPACING_M
    )
      return false;
  }
  return true;
}

export interface RespawnPlacement {
  shipId: string;
  deckId: string;
  x: number;
  y: number;
}

/**
 * Where a dead character respawns aboard their own ship, or `undefined` to respawn in place.
 * Read-only. Requires the existing owned game-ship access relation (the same facts that admit
 * walking on the ship) for the ship's bound spawn deck, and a free, supported spot within three
 * 0.75 m rings of the trusted spawn point.
 */
export function respawnPlacement(
  ctx: Context,
  actor: CharacterRow,
): RespawnPlacement | undefined {
  if (!actor.shipId) return; // awaiting a ship: nowhere else to go
  // A passenger's own ship is reached only through the passenger return path: such a
  // body respawns in place.
  if (ctx.db.constructionPassengerVisit.characterId.find(actor.id)) return;
  const instance = ctx.db.constructionInstance.id.find(actor.shipId),
    ship = ctx.db.ship.id.find(actor.shipId),
    binding = ctx.db.gameShipAccess.shipId.find(actor.shipId),
    location = ctx.db.constructionLocation.characterId.find(actor.id),
    admission = ctx.db.worldAdmission.characterId.find(actor.id),
    motion = shipMotionOf(ctx.db, actor.shipId),
    deck = binding && ctx.db.constructionDeck.id.find(binding.deckId);
  if (!instance || !ship || !binding || !deck || !location || !admission)
    return;
  if (!motion) return;
  const principalId = actor.owner.toHexString();
  const target = { ...location, instanceId: instance.id, deckId: deck.id };
  if (
    !gameShipAccess({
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
      location: target,
      admission,
      motion,
    }).walkDeck
  )
    return;
  return freeDeckSpot(ctx, actor, instance, deck, target, [
    instance.spawnX,
    instance.spawnY,
  ]);
}

type InstanceRow = NonNullable<
  ReturnType<Context["db"]["constructionInstance"]["id"]["find"]>
>;
type DeckRow = NonNullable<
  ReturnType<Context["db"]["constructionDeck"]["id"]["find"]>
>;
type LocationRow = NonNullable<
  ReturnType<Context["db"]["constructionLocation"]["characterId"]["find"]>
>;

/**
 * A free, supported standing spot for `actor` within three 0.75 m rings of `center` on a deck
 * (deck collision, other bodies, standing support), or `undefined`. Read-only. Shared by respawn
 * and EVA re-entry.
 */
export function freeDeckSpot(
  ctx: Context,
  actor: CharacterRow,
  instance: InstanceRow,
  deck: DeckRow,
  location: LocationRow,
  center: readonly [number, number],
): RespawnPlacement | undefined {
  const frame = constructionCollision(ctx, instance, deck.id);
  for (let ring = 0; ring <= 3; ring++)
    for (let n = 0; n < (ring ? 8 : 1); n++) {
      const x = center[0] + ring * 0.75 * Math.cos((n * Math.PI) / 4),
        y = center[1] + ring * 0.75 * Math.sin((n * Math.PI) / 4);
      if (
        !canOccupyDeck(
          frame,
          { shipId: instance.id, deckId: deck.id, position: [x, y] },
          BODY_RADIUS_M,
        ) ||
        !freeOfCrew(ctx, instance.id, deck.id, actor.id, x, y)
      )
        continue;
      try {
        standingSupport({
          actor: { ...actor, shipId: instance.id, localX: x, localY: y },
          location: { ...location, instanceId: instance.id, deckId: deck.id },
          instance,
          deck,
        });
      } catch {
        continue;
      }
      return { shipId: instance.id, deckId: deck.id, x, y };
    }
  return;
}

/** Stand somebody up beside a beacon. False when there is no room for them. */
function comesBackAtRally(ctx: Context, characterId: string, gear: GearRow) {
  const at = { x: gear.localX, y: gear.localY },
    floor = readStationDeckId(gear.deckId);
  if (floor)
    return placeOnStation(ctx, characterId, floor.stationId, {
      deck: floor.deck,
      ...at,
    });
  const actor = ctx.db.character.id.find(characterId)!,
    location = ctx.db.constructionLocation.characterId.find(characterId),
    instance = ctx.db.constructionInstance.id.find(gear.shipId),
    deck = ctx.db.constructionDeck.id.find(gear.deckId);
  if (!location || location.instanceId !== gear.shipId || !instance || !deck)
    return false;
  const spot = freeDeckSpot(ctx, actor, instance, deck, location, [at.x, at.y]);
  if (!spot) return false;
  moveOnDeck(ctx, characterId, spot);
  return true;
}
export function moveOnDeck(
  ctx: Context,
  characterId: string,
  place: RespawnPlacement,
) {
  const location = ctx.db.constructionLocation.characterId.find(characterId)!;
  ctx.db.constructionLocation.characterId.update({
    ...location,
    instanceId: place.shipId,
    deckId: place.deckId,
    revision: location.revision + 1n,
  });
  commitFlightCharacter(
    ctx,
    {
      ...ctx.db.character.id.find(characterId)!,
      localX: place.x,
      localY: place.y,
      sprinting: false,
    },
    (next) => saveCharacter(ctx, next),
  );
}

/** Respawn one dead character now. Returns false when there is nothing to do. */
export function respawnCharacter(ctx: Context, characterId: string) {
  const row = ctx.db.characterVitals.characterId.find(characterId);
  if (!row || conditionOf(row.state) !== "dead") return false;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const actor = ctx.db.character.id.find(characterId);
  let rallied = false;
  if (actor) {
    releaseForDeath(ctx, characterId, false);
    // EVA: bring the character back aboard the own ship's bound deck first (a fresh
    // `construction_location`), so the ordinary placement below applies. Without owned access the
    // body stays in EVA and respawns in place.
    if (ctx.db.evaBody.characterId.find(characterId))
      evaReturnAboard(ctx, characterId);
    // A friend's beacon, when they chose one; otherwise where they always come back.
    const rally = takeRally(ctx, actor);
    rallied = !!rally && comesBackAtRally(ctx, characterId, rally);
    if (!rallied) {
      // The port's clinic is public. Prefer the visitor's own ship, only
      // while it is still docked here and the normal return checks allow it.
      const visit = ctx.db.stationVisit?.characterId.find(characterId),
        berth =
          visit && ctx.db.stationBerthClaim?.shipId.find(visit.returnShipId);
      if (
        !visit ||
        berth?.stationId !== visit.stationId ||
        berth.phase !== "docked" ||
        ctx.db.stationPlanHost.stationId.find(visit.stationId)?.planId !==
          "nelcynda" ||
        !returnToShip(ctx, characterId)
      )
        wakeOnStation(ctx, characterId);
    }
    let place: RespawnPlacement | undefined;
    try {
      place = rallied
        ? undefined
        : respawnPlacement(ctx, ctx.db.character.id.find(characterId)!);
    } catch {
      place = undefined; // unreadable geometry: respawn in place rather than stall
    }
    if (place) moveOnDeck(ctx, characterId, place);
    // After moving to medical, rally or ship, standing room is clear; if they
    // respawned in place under low stairs, keep them crouched until there is room.
    if (fitsStationStairs(ctx, characterId, "standing")) {
      if (ctx.db.crewStance?.characterId.find(characterId))
        ctx.db.crewStance.characterId.delete(characterId);
    } else {
      keepCrouched(ctx, characterId);
    }
  }
  ctx.db.characterVitals.characterId.update({
    ...row,
    ...respawnedVitals(vitalsOf(row), now),
    ...(rallied && { health: row.maxHealth * ABILITY_RULES.rallyShare }),
    state: "active",
  });
  restoreEvaSuitOnRespawn(ctx, characterId);
  giveRescueSuit(ctx, characterId);
  // System-origin: the respawn timer, not a player, brings the character back.
  recordLifecycleEvent(
    ctx,
    {
      objectId: characterId,
      objectKind: "character",
      frameId: ctx.db.character.id.find(characterId)?.shipId,
      adoptAs: "disabled",
    },
    "object.activated",
    { causationId: `respawn:${characterId}@${now}` },
    { respawn: true },
  );
  return true;
}

/** Scheduled step: respawn every dead character whose timer has run out (bounded per tick). */
export function stepRespawns(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const due: string[] = [];
  let count = 0;
  for (const row of ctx.db.characterVitals.iter()) {
    if (++count > 4096 || due.length >= RESPAWNS_PER_TICK) break;
    if (conditionOf(row.state) === "dead" && respawnDue(vitalsOf(row), now))
      due.push(row.characterId);
  }
  for (const characterId of due) respawnCharacter(ctx, characterId);
}
