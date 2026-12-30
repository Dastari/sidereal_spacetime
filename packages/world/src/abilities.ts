/**
 * Server adapter for the skills with a button (#471). A client only says which ability it wants and
 * where it aims. Here is checked that the skill was bought, is ready and has waited long enough,
 * and what it does. Rules and numbers: sim `abilities`, content `ABILITIES` and `ABILITY_RULES`.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  ABILITY_RULES,
  ABILITY_SLOTS,
  ABILITY_SWAP_AFTER_FIGHT_MS,
  type AbilityDefinition,
  type AbilitySeat,
} from "@sidereal/content/progression";
import {
  abilityOf,
  placeAbility,
  readyAbilities,
  shieldSide,
  shiftShieldCharge,
} from "@sidereal/sim/abilities";
import {
  SHIELD_SECTORS,
  healCharacter,
  settledVitals,
  shieldSectorOf,
} from "@sidereal/sim/combat-damage";
import { POWER_HELP, SHIP_WITHOUT_POWER } from "@sidereal/sim/power-help";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";
import { waitSeconds } from "@sidereal/sim/medkit-use";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { partDistanceM } from "@sidereal/sim/ship-defense";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import {
  AIR_CACHE,
  AIR_HOSE,
  BREAK_LOCK,
  BRING_ABOARD,
  CONVOY,
  DRONE_FOREMAN,
  EMERGENCY_RESTART,
  OVERCHARGE,
  SCOOP,
  SHARED_AIR,
  UMBRELLA,
  VENT_ARC,
  NUMB,
  PARTING_SHOT,
  RALLY,
  TREAT,
  TRIAGE,
  abilityKey,
  chosen,
  hasTalent,
  pushedParts,
  setWait,
  showCue,
} from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { placeCache, stepCaches } from "./air-cache";
import { canAccessShipCargo } from "./cargo-containers";
import { vitalsOf } from "./character-death";
import {
  damageCharacter,
  isDead,
  setMountAvailability,
  wearComponent,
} from "./combat-damage";
import { apartM, deckOf } from "./cover";
import { takeDrones } from "./drone-foreman";
import { hullBetween } from "./eva";
import { stepFieldWork } from "./field-bench";
import { activeDockedCollarPartner } from "./eva-docking";
import { agreeToRescue, reelToDoor } from "./eva-tether";
import { copyExploration } from "./exploration";
import { isShipLockedInTransit } from "./gate-hold";
import {
  medkitEffect,
  startDose,
  startMedkit,
  takeCarriedMedkit,
} from "./medkit-use";
import { stepThrownKits, throwKit } from "./medkit-throw";
import { stepNumb } from "./numb";
import { placeGear, stepGear } from "./placed-gear";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { createReachChecker } from "./repair-bay";
import { holdsLoot, pileMassKg } from "./salvage";
import { openExteriorDoors, shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { linePile } from "./ship-salvage-beam";
import { stepWakes } from "./ship-wake";
import { pilotHoldsHelm, pilotRefusal } from "./pilot-intent-guard";
import { endEmergencyPower, prefabPowerReady, shipPowerIsDead } from "./ship-power";
import { recordLifecycleEvent } from "./lifecycle";
import { saveShipMotion } from "./ship-place";
import { shipPart } from "./ship-parts-kept";
import {
  PACT_REACH_M,
  flownShip,
  join,
  leaveAll,
  pactsOf,
  shipsApartM,
  stepOvercharge,
  stepPacts,
} from "./skill-pacts";
import { wakeShipPower } from "./ship-rest";
import { burnerOf } from "./ship-running";
import {
  partInSight,
  readShipArmament,
  releaseLock,
} from "./ship-mount-activation";
import { flashShields, shieldSectorsOf } from "./ship-shields";
import {
  joinSuits,
  offerAir,
  offerScoop,
  stepLinks,
  takeScoop,
  ventArc,
} from "./skill-links";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { saveAfterburner } from "./shown-figures";
import { clearThrow, peopleNear } from "./people-near";
import { stationPlaceOf } from "./station-visit";
import { stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

function fail(message: string): never {
  throw new SenderError(message);
}
const micros = (ms: number) => BigInt(Math.round(ms)) * 1000n;
const ownedOf = (db: ReadContext["db"], characterId: string) =>
  new Set(
    [...db.characterTalent.by_character.filter(characterId)].map((r) => r.node),
  );
const listOf = (ids: string | undefined) => (ids ? ids.split(",") : []);
function readyOf(
  db: ReadContext["db"],
  characterId: string,
  owned = ownedOf(db, characterId),
) {
  const row = db.abilityReady.characterId.find(characterId);
  return {
    foot: readyAbilities(owned, listOf(row?.foot), "foot"),
    helm: readyAbilities(owned, listOf(row?.helm), "helm"),
  } satisfies Record<AbilitySeat, string[]>;
}

/** Press one ability button. `aim` is a ship-local heading for the abilities that need one. */
export function useAbility(
  ctx: Context,
  args: { ability: string; aim: number },
) {
  const definition = abilityOf(args.ability);
  if (!definition) fail("Unknown ability");
  if (!Number.isFinite(args.aim) || Math.abs(args.aim) > 7)
    fail("Invalid aim angle");
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const owned = ownedOf(ctx.db, actor.id);
  if (!owned.has(definition.id)) fail(`Learn ${definition.name} first`);
  if (
    !readyOf(ctx.db, actor.id, owned)[definition.seat].includes(definition.id)
  )
    fail(`${definition.name} is not on one of your keys`);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const stunned =
    ctx.db.combatAction.characterId.find(actor.id)?.stunnedUntilMicros ?? 0n;
  if (stunned > now) fail("You are stunned");
  const wait = waitSeconds(
    ctx.db.abilityWait.key.find(abilityKey(actor.id, definition.id))
      ?.readyMicros ?? 0n,
    now,
  );
  if (wait) fail(`${definition.name} again in ${wait} s`);
  const helm =
    ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id;
  if (definition.seat === "helm") {
    if (!helm) fail("Occupy the helm first");
    if (!pilotHoldsHelm(ctx, actor.id, actor.shipId))
      fail(
        pilotRefusal(ctx, actor.id, `${SHIP_WITHOUT_POWER}. ${POWER_HELP}`),
      );
  }
  if (definition.seat === "foot" && helm) fail("Not at the helm");
  USE[definition.id]!(ctx, actor, definition, owned, args.aim);
}

const USE: Readonly<
  Record<
    string,
    (
      ctx: Context,
      actor: Actor,
      ability: AbilityDefinition,
      owned: ReadonlySet<string>,
      aim: number,
    ) => void
  >
> = {
  brace(ctx, actor, { id, lastsMs, waitMs }) {
    if (ctx.db.evaBody.characterId.find(actor.id))
      fail("You need a deck under your feet");
    if (ctx.db.couchSeat.characterId.find(actor.id)) fail("Stand up first");
    showCue(ctx, actor.id, id, lastsMs);
    setWait(ctx, actor.id, id, waitMs);
  },
  "cover-me"(ctx, actor, { id, lastsMs, waitMs }, owned) {
    const { coverReachM, covers, coversMastered } = ABILITY_RULES;
    const people = peopleNear(ctx, actor, coverReachM)
      .slice(0, owned.has("cover-me+") ? coversMastered : covers)
      .map((body) => body.id);
    if (!people.length) fail(`Nobody is within ${coverReachM} m`);
    showCue(ctx, actor.id, id, lastsMs, people.join(","));
    setWait(ctx, actor.id, id, waitMs);
  },
  [RALLY](ctx, actor, { id, lastsMs, waitMs }, _owned, aim) {
    placeGear(ctx, actor, id, inFront(ctx, actor, aim), lastsMs);
    setWait(ctx, actor.id, id, waitMs);
  },
  "throw-medkit"(ctx, actor, { id, waitMs }) {
    const now = ctx.timestamp.microsSinceUnixEpoch,
      { throwReachM } = ABILITY_RULES;
    const busy = waitSeconds(
      ctx.db.medkitWait.characterId.find(actor.id)?.readyMicros ?? 0n,
      now,
    );
    if (busy) fail(`Next medkit in ${busy} s`);
    if (!takeCarriedMedkit(ctx, actor.id)) fail("You carry no medkit");
    const hurt = peopleNear(ctx, actor, throwReachM).filter((body) => {
      const row = ctx.db.characterVitals.characterId.find(body.id);
      return !!row && settledVitals(vitalsOf(row), now).health < row.maxHealth;
    });
    if (!hurt.length) fail(`Nobody within ${throwReachM} m is hurt`);
    const target = hurt.find((body) =>
      clearThrow(ctx, actor, body, throwReachM),
    );
    if (!target) fail("Something is in the way");
    showCue(ctx, actor.id, id, throwKit(ctx, actor, target), target.id);
    setWait(ctx, actor.id, id, waitMs);
  },
  [TRIAGE](ctx, actor, { id, lastsMs, waitMs }, _owned, aim) {
    const busy = waitSeconds(
      ctx.db.medkitWait.characterId.find(actor.id)?.readyMicros ?? 0n,
      ctx.timestamp.microsSinceUnixEpoch,
    );
    if (busy) fail(`Next medkit in ${busy} s`);
    if (!takeCarriedMedkit(ctx, actor.id)) fail("You carry no medkit");
    const at = inFront(ctx, actor, aim);
    takeCarriedMedkit(ctx, actor.id, true);
    placeGear(ctx, actor, id, at, lastsMs);
    setWait(ctx, actor.id, id, waitMs);
  },
  [NUMB](ctx, actor, { id, lastsMs, waitMs }) {
    showCue(ctx, actor.id, id, lastsMs, "0");
    setWait(ctx, actor.id, id, waitMs);
  },
  "slow-dose"(ctx, actor, _ability, owned) {
    const medkit = takeCarriedMedkit(ctx, actor.id);
    if (!medkit) fail("You carry no medkit");
    const row = ctx.db.characterVitals.characterId.find(actor.id);
    const vitals =
      row && settledVitals(vitalsOf(row), ctx.timestamp.microsSinceUnixEpoch);
    if (!vitals || vitals.health >= vitals.maxHealth) {
      const set = ctx.db.slowDose.characterId.find(actor.id);
      if (set && !set.untilMicros) {
        ctx.db.slowDose.characterId.delete(actor.id);
        return;
      }
      if (!owned.has("slow-dose+")) fail("Health is already full");
      if (set) fail("A dose is already working");
      ctx.db.slowDose.insert({
        characterId: actor.id,
        perSecond: 0,
        untilMicros: 0n,
        paidMicros: 0n,
      });
      return;
    }
    startMedkit(ctx, actor, medkit, true);
  },
  "jury-rig"(ctx, actor, { id, waitMs }, owned) {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    const reach = createReachChecker(ctx, actor, now, ABILITY_RULES.rigReachM);
    const mastered = owned.has("jury-rig+");
    let destroyed = false,
      spent = false;
    const part = [...ctx.db.shipComponentDamage.by_ship.filter(actor.shipId)]
      .filter((d) => {
        if (d.state === "detached" || d.performance >= 1 || !reach(d.objectId))
          return false;
        if (ctx.db.juryRig.id.find(d.id)) spent = true;
        else if (d.hp <= 0 && !mastered) destroyed = true;
        else return true;
        return false;
      })
      .sort(
        (a, b) => a.performance - b.performance || (a.id < b.id ? -1 : 1),
      )[0];
    if (!part)
      fail(
        spent
          ? "This part was rigged before. It needs a repair now"
          : destroyed
            ? "This part is destroyed. Master Jury Rig to make it work"
            : "Stand beside a damaged part of your ship",
      );
    const broken = part.hp <= 0,
      ms = broken ? ABILITY_RULES.rigDestroyedMs : waitMs;
    ctx.db.juryRig.insert({
      id: part.id,
      shipId: actor.shipId,
      characterId: actor.id,
      untilMicros: now + micros(ms),
    });
    setPerformance(
      ctx,
      part.id,
      broken ? ABILITY_RULES.riggedDestroyed : ABILITY_RULES.rigged,
    );
    showCue(ctx, actor.id, id, ms, part.objectId);
    setWait(ctx, actor.id, id, waitMs);
  },
  "push-it"(ctx, actor, { id, lastsMs, waitMs }, owned) {
    const now = ctx.timestamp.microsSinceUnixEpoch,
      { shipId } = actor,
      { rigReachM, pushStops, pushes, pushesMastered } = ABILITY_RULES,
      mastered = owned.has("push-it+");
    const rig = readShipArmament(ctx, shipId),
      binding = shipPrefabBinding(ctx.db, shipId),
      deckId = ctx.db.constructionLocation.characterId.find(actor.id)?.deckId;
    if (
      !rig ||
      !binding ||
      !deckId ||
      !ownedGameShipAccess(ctx, shipId, deckId, now).useObjects
    )
      fail("You may not touch the machines of this ship");
    const reach = createReachChecker(ctx, actor, now, rigReachM);
    const at: [number, number] = [actor.localX, actor.localY];
    let worn = false;
    const parts = prefabShipObjects(rig.doc, binding.catalog)
      .filter((o) => {
        const part = o.kind === "component" && rig.installed(o.sourceId);
        if (
          !part ||
          !(
            part.power.generationKw > 0 ||
            part.shield?.role === "generator" ||
            part.propulsion?.role === "main"
          ) ||
          !(mastered || reach(o.id))
        )
          return false;
        const damage = ctx.db.shipComponentDamage.id.find(`${shipId}|${o.id}`);
        if (!damage || damage.hp > damage.maxHp * pushStops) return true;
        worn = true;
        return false;
      })
      .map((o) => ({ id: o.id, far: partDistanceM(rig.doc, o, at) }))
      .sort((a, b) => a.far - b.far || (a.id < b.id ? -1 : 1))
      .slice(0, mastered ? pushesMastered : pushes);
    if (!parts.length)
      fail(
        worn
          ? "It is too damaged for that"
          : "Stand beside a reactor, shield generator or engine of your ship",
      );
    for (const part of parts) {
      const row = {
        id: `${shipId}|${part.id}`,
        shipId,
        objectId: part.id,
        characterId: actor.id,
        untilMicros: now + micros(lastsMs),
      };
      if (ctx.db.pushedPart.id.find(row.id)) ctx.db.pushedPart.id.update(row);
      else ctx.db.pushedPart.insert(row);
    }
    showCue(ctx, actor.id, id, lastsMs, parts.map((p) => p.id).join(","));
    setWait(ctx, actor.id, id, waitMs);
    wakeShipPower(ctx.db, shipId);
  },
  [EMERGENCY_RESTART](ctx, actor, { id, lastsMs, waitMs }) {
    const { shipId } = actor,
      now = ctx.timestamp.microsSinceUnixEpoch,
      deckId = ctx.db.constructionLocation.characterId.find(actor.id)?.deckId;
    if (!deckId || !ownedGameShipAccess(ctx, shipId, deckId, now).useObjects)
      fail("You may not touch the machines of this ship");
    const { dead, canWake } = shipPowerIsDead(ctx, shipId);
    if (!dead) fail("This ship still has power");
    if (!canWake) fail("No reactor and no battery is left to wake");
    ctx.db.emergencyPower.insert({
      shipId,
      untilMicros: now + micros(lastsMs),
    });
    recordLifecycleEvent(
      ctx,
      { objectId: shipId, objectKind: "ship", ownerId: shipId },
      "object.updated",
      { causationId: `emergency-power:${shipId}@${now}`, actorId: actor.id },
      { event: "power.emergency", seconds: lastsMs / 1000 },
    );
    showCue(ctx, actor.id, id, lastsMs);
    setWait(ctx, actor.id, id, waitMs);
    wakeShipPower(ctx.db, shipId);
  },
  [SCOOP](ctx, actor, ability) {
    if (isShipLockedInTransit(ctx.db, actor.shipId)) fail("You jump already");
    offerScoop(ctx, actor, ability);
  },
  [VENT_ARC]: (ctx, actor, ability, _owned, aim) =>
    ventArc(ctx, actor, ability, aim),
  [SHARED_AIR]: offerAir,
  "map-swap"(ctx, actor, { id, lastsMs, waitMs }) {
    const system = ctx.db.worldAdmission.characterId.find(actor.id)?.systemId;
    if (!system) fail("You are not in a system");
    showCue(ctx, actor.id, id, lastsMs, system);
    setWait(ctx, actor.id, id, waitMs);
  },
  [AIR_CACHE](ctx, actor, { id, lastsMs, waitMs }) {
    placeCache(ctx, actor.id, lastsMs);
    setWait(ctx, actor.id, id, waitMs);
  },
  "throw-line"(ctx, actor, { id, lastsMs, waitMs }, owned, aim) {
    const { lineReachM } = ABILITY_RULES,
      line = lineFrom(ctx, actor);
    if (!line) fail("Stand at an open airlock of a ship");
    const holdsKg = owned.has("throw-line+")
      ? ABILITY_RULES.lineMassMasteredKg
      : ABILITY_RULES.lineMassKg;
    if (throwAtPile(ctx, actor, line, aim, holdsKg)) {
      setWait(ctx, actor.id, id, waitMs);
      return;
    }
    const people = [...ctx.db.evaBody.iter()]
      .map((body) => ({ body, far: line.farM(body) }))
      .filter(
        ({ body, far }) =>
          far <= lineReachM &&
          ctx.db.character.id.find(body.characterId)?.connected &&
          !isDead(ctx, body.characterId),
      )
      .sort(
        (a, b) =>
          a.far - b.far || (a.body.characterId < b.body.characterId ? -1 : 1),
      );
    if (!people.length) fail(`Nobody is outside within ${lineReachM} m`);
    const target = people.find(({ body }) => line.clear(body))?.body;
    if (!target) fail("Something is in the way");
    showCue(ctx, actor.id, id, lastsMs, target.characterId);
    setWait(ctx, actor.id, id, waitMs);
  },
  "shift-shields"(ctx, actor, { id, waitMs }, owned, aim) {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    const rows = shieldSectorsOf(ctx, actor.shipId);
    if (rows.length !== SHIELD_SECTORS || rows.some((r) => !r.powered))
      fail("Your shields are down");
    const bySector = [...rows].sort((a, b) => a.sector - b.sector);
    const sector = shieldSectorOf([-Math.sin(aim), Math.cos(aim)]);
    const before = bySector.map((r) => r.chargeHp);
    const after = shiftShieldCharge(before, bySector[0]!.capacityHp, sector);
    if (after.every((hp, i) => hp === before[i]))
      fail("There is no charge to move");
    for (const row of bySector) {
      const chargeHp = after[row.sector]!;
      if (chargeHp !== row.chargeHp)
        ctx.db.shieldSector.key.update({
          ...row,
          chargeHp,
          updatedMicros: now,
        });
    }
    flashShields(
      ctx,
      actor.shipId,
      shieldSide(sector).map((lit) => ({
        sector: lit,
        strength: after[lit]! / bySector[lit]!.capacityHp,
        absorbed: Math.max(0, after[lit]! - before[lit]!),
      })),
    );
    if (owned.has("shift-shields+")) {
      const focus = {
        shipId: actor.shipId,
        sector,
        untilMicros: now + micros(waitMs),
      };
      if (ctx.db.shieldFocus.shipId.find(actor.shipId))
        ctx.db.shieldFocus.shipId.update(focus);
      else ctx.db.shieldFocus.insert(focus);
    }
    setWait(ctx, actor.id, id, waitMs);
    wakeShipPower(ctx.db, actor.shipId);
  },
  "called-shot"(ctx, actor, { id, lastsMs, waitMs }, _owned, aim) {
    const part = partInSight(ctx, actor.shipId, actor.id, aim);
    if (!part) fail("Aim at a ship you can see");
    showCue(ctx, actor.id, id, lastsMs, `${part.shipId}|${part.objectId}`);
    setWait(ctx, actor.id, id, waitMs);
  },
  [CONVOY](ctx, actor, { id, lastsMs, waitMs }) {
    if (isShipLockedInTransit(ctx.db, actor.shipId)) fail("You jump already");
    const system = shipMotionOf(ctx.db, actor.shipId)?.systemId;
    if (!system) fail("You are not in a system");
    // Pressed again while it stands: everybody is on their own.
    if (pactsOf(ctx.db, id, actor.shipId).some((pact) => !pact.used)) {
      leaveAll(ctx, id, actor.shipId);
      ctx.db.abilityCue.key.delete(abilityKey(actor.id, id));
    } else showCue(ctx, actor.id, id, lastsMs, system);
    setWait(ctx, actor.id, id, waitMs);
  },
  [OVERCHARGE](ctx, actor, { id, lastsMs, waitMs }) {
    const { shipId } = actor,
      now = ctx.timestamp.microsSinceUnixEpoch;
    if (!readShipArmament(ctx, shipId)?.arcs.some((a) => a.rangeM > 0))
      fail("Your ship has no guns");
    if (ctx.db.gunOvercharge.shipId.find(shipId)) fail("Your guns are locked");
    ctx.db.gunOvercharge.insert({
      ...{ shipId, phase: "glow", startedMicros: now },
      untilMicros: now + micros(ABILITY_RULES.overGlowMs),
    });
    showCue(ctx, actor.id, id, lastsMs);
    setWait(ctx, actor.id, id, waitMs);
  },
  [BREAK_LOCK](ctx, actor, { id, lastsMs, waitMs }, _owned, aim) {
    const { shipId } = actor,
      { breakHeat, breakPushS, breakMostMps } = ABILITY_RULES,
      burner = burnerOf(ctx.db, shipId),
      pose = shipMotionOf<ShipMotionRow>(ctx.db, shipId);
    if (!pose || isShipLockedInTransit(ctx.db, shipId))
      fail("Not while you jump");
    if (!prefabPowerReady(ctx, shipId)) fail(pilotRefusal(ctx, actor.id, "Break Lock requires a powered helm"));
    if (burner && burner.heat >= breakHeat)
      fail("The engines are too hot. Let them cool below half");
    // To the side you look at, with what the side jets of this ship can do.
    const side = Math.sin(aim) > 0 ? -1 : 1,
      flight = shipPart(ctx.db, "constructionFlightCompiled", shipId),
      push = flight
        ? Number(
            (JSON.parse(flight.envelopeJson) as FlightEnvelope)[
              side > 0 ? "right" : "left"
            ],
          ) || 0
        : 0,
      kick = Math.min(breakMostMps, push * breakPushS) * side;
    if (!kick) fail("Your ship has no side jets");
    saveShipMotion(ctx.db, {
      ...pose,
      vx: pose.vx + Math.cos(pose.heading) * kick,
      vy: pose.vy + Math.sin(pose.heading) * kick,
    });
    for (const lock of [...ctx.db.shipMissileLock.iter()])
      if (lock.targetShipId === shipId) releaseLock(ctx, lock);
    for (const missile of [
      ...ctx.db.shipMissileFlight.by_target_ship.filter(shipId),
    ])
      ctx.db.shipMissileFlight.id.update({ ...missile, targetShipId: "" });
    for (const missile of [...ctx.db.shipMissileDue.iter()])
      if (missile.targetShipId === shipId)
        ctx.db.shipMissileDue.id.update({ ...missile, targetShipId: "" });
    saveAfterburner(ctx.db, {
      shipId,
      ...{ characterId: actor.id, connectionId: "" },
      ...burner,
      ...{ heat: 1, locked: true, requested: false, mode: "", brakeMode: "" },
    });
    showCue(ctx, actor.id, id, lastsMs, String(side));
    setWait(ctx, actor.id, id, waitMs);
  },
  "redline+"(ctx, actor, { id, lastsMs, waitMs }) {
    const burner = burnerOf(ctx.db, actor.shipId);
    if (!burner || burner.heat < 0.05) fail("The engines are cold");
    const vent = {
      shipId: actor.shipId,
      untilMicros: ctx.timestamp.microsSinceUnixEpoch + micros(lastsMs),
    };
    if (ctx.db.engineVent.shipId.find(actor.shipId))
      ctx.db.engineVent.shipId.update(vent);
    else ctx.db.engineVent.insert(vent);
    saveAfterburner(ctx.db, {
      ...burner,
      heat: 0,
      locked: false,
      requested: false,
      mode: "",
      brakeMode: "",
    });
    showCue(ctx, actor.id, id, lastsMs);
    setWait(ctx, actor.id, id, waitMs);
    wakeShipPower(ctx.db, actor.shipId);
  },
};

/** Give a damaged part another performance, and everything that depends on it. */
function setPerformance(ctx: Context, id: string, performance: number) {
  const row = ctx.db.shipComponentDamage.id.find(id);
  if (!row || row.performance === performance) return;
  ctx.db.shipComponentDamage.id.update({
    ...row,
    performance,
    revision: row.revision + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  setMountAvailability(ctx, row.shipId, row.objectId, performance);
  markShipSystemsDirty(ctx, row.shipId, "damage");
  wakeShipPower(ctx.db, row.shipId);
}

/** The fittings of main engines that are pushed now. */
export function pushedDrives(ctx: Context, shipId: string) {
  const parts = pushedParts(ctx.db, shipId);
  return new Set(
    parts.size
      ? [...ctx.db.constructionFlightFitting.by_ship.filter(shipId)]
          .filter((f) =>
            parts.has("mount:" + prefabSourceMountId(f.sourceDeviceId)),
          )
          .map((f) => f.id)
      : [],
  );
}
/** Once a second every pushed part pays for it, until its time or its health runs out. */
function stepPushed(ctx: Context, now: bigint) {
  const second = stepStarts(now, 1_000_000n);
  for (const row of [...ctx.db.pushedPart.iter()]) {
    const { id, shipId, objectId } = row,
      worn = () => {
        const part = ctx.db.shipComponentDamage.id.find(id);
        return (
          !!part && part.hp <= part.maxHp * (ABILITY_RULES.pushStops + 1e-9)
        );
      };
    if (row.untilMicros > now && !worn()) {
      if (second) wearComponent(ctx, shipId, objectId, ABILITY_RULES.pushWear);
      if (!worn()) continue;
    }
    ctx.db.pushedPart.id.delete(id);
    wakeShipPower(ctx.db, shipId);
    if (![...ctx.db.pushedPart.by_ship.filter(shipId)].length)
      ctx.db.abilityCue.key.delete(abilityKey(row.characterId, "push-it"));
  }
}

/**
 * Redline: a pilot who learned it keeps the burner lit at the heat limit while every lit engine has
 * health left. Once a second each of them pays for it.
 */
export function redline(
  ctx: Context,
  burner: { shipId: string; characterId: string; heat: number },
  mains: ReadonlySet<string>,
) {
  const { shipId } = burner;
  if (!hasTalent(ctx.db, burner.characterId, "redline")) return false;
  const parts = new Set<string>();
  for (const f of ctx.db.constructionFlightFitting.by_ship.filter(shipId)) {
    const mount = mains.has(f.id) && prefabSourceMountId(f.sourceDeviceId);
    if (mount) parts.add("mount:" + mount);
  }
  const rows = [...parts].map((id) => ({
    id,
    row: ctx.db.shipComponentDamage.id.find(shipId + "|" + id),
  }));
  if (
    !rows.length ||
    rows.some(
      ({ row }) =>
        row && row.hp <= row.maxHp * (ABILITY_RULES.redlineStops + 1e-9),
    )
  )
    return false;
  if (
    burner.heat >= 1 &&
    stepStarts(ctx.timestamp.microsSinceUnixEpoch, 1_000_000n)
  )
    for (const { id } of rows)
      wearComponent(ctx, shipId, id, ABILITY_RULES.redlineWear);
  return true;
}

/** Choose what lies on an ability key. */
export function readyAbility(
  ctx: Context,
  args: { ability: string; slot: number },
) {
  const definition = abilityOf(args.ability);
  if (!definition) fail("Unknown ability");
  const { seat, id } = definition;
  if (args.slot >= ABILITY_SLOTS[seat]) fail("Unknown key");
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const owned = ownedOf(ctx.db, actor.id);
  if (!owned.has(id)) fail(`Learn ${definition.name} first`);
  const now = ctx.timestamp.microsSinceUnixEpoch,
    fight = [
      ctx.db.characterVitals.characterId.find(actor.id)?.lastDamageMicros,
      ctx.db.combatAction.characterId.find(actor.id)?.shotMicros,
    ].reduce<bigint>((last, at) => (at && at > last ? at : last), 0n),
    wait =
      fight && waitSeconds(fight + micros(ABILITY_SWAP_AFTER_FIGHT_MS), now);
  if (wait) fail(`You were just in a fight. Change your keys in ${wait} s`);
  const ready = readyOf(ctx.db, actor.id, owned);
  const row = {
    characterId: actor.id,
    foot: ready.foot.join(","),
    helm: ready.helm.join(","),
    [seat]: placeAbility(ready[seat], id, args.slot).join(","),
    choices: ctx.db.abilityReady.characterId.find(actor.id)?.choices ?? "",
  };
  if (ctx.db.abilityReady.characterId.find(actor.id))
    ctx.db.abilityReady.characterId.update(row);
  else ctx.db.abilityReady.insert(row);
}

/** Skills without a button that the player switches on and off. */
const CHOICES: ReadonlySet<string> = new Set([PARTING_SHOT]);
export function setSkillChoice(
  ctx: Context,
  args: { ability: string; on: boolean },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  if (!CHOICES.has(args.ability)) fail("Unknown ability");
  if (!hasTalent(ctx.db, actor.id, args.ability))
    fail("Learn this skill first");
  const old = ctx.db.abilityReady.characterId.find(actor.id),
    others = listOf(old?.choices).filter((id) => id !== args.ability),
    choices = [...others, ...(args.on ? [args.ability] : [])].join(",");
  if (old) ctx.db.abilityReady.characterId.update({ ...old, choices });
  else
    ctx.db.abilityReady.insert({
      ...{ characterId: actor.id, foot: "", helm: "", choices },
    });
}

/** The place on the deck where somebody sets a thing down: in front of them, or at their feet when
 * something is in the way. */
function inFront(ctx: Context, actor: Actor, aim: number) {
  if (ctx.db.evaBody.characterId.find(actor.id) || !deckOf(ctx, actor.id))
    fail("You need a deck under your feet");
  if (ctx.db.couchSeat.characterId.find(actor.id)) fail("Stand up first");
  const { gearAheadM, gearRadiusM } = ABILITY_RULES,
    ahead = (m: number) => ({
      localX: actor.localX - Math.sin(aim) * m,
      localY: actor.localY + Math.cos(aim) * m,
    });
  const at = clearThrow(ctx, actor, ahead(gearAheadM + gearRadiusM), 2)
    ? ahead(gearAheadM)
    : actor;
  return { x: at.localX, y: at.localY };
}
/** The open outside door a person aboard stands at, and what a line from it reaches. */
function lineFrom(ctx: Context, actor: Actor) {
  if (
    ctx.db.evaBody.characterId.find(actor.id) ||
    stationPlaceOf(ctx, actor.id) ||
    ctx.db.constructionLocation.characterId.find(actor.id)?.instanceId !==
      actor.shipId ||
    isShipLockedInTransit(ctx.db, actor.shipId)
  )
    return undefined;
  const { shipId } = actor,
    binding = shipPrefabBinding(ctx.db, shipId),
    motion = shipMotionOf(ctx.db, shipId);
  if (!binding || !motion) return undefined;
  const open = openExteriorDoors(ctx.db, binding);
  const door = binding.eva.entries
    .map((entry) => ({
      entry,
      far: Math.hypot(
        entry.inside[0] - actor.localX,
        entry.inside[1] - actor.localY,
      ),
    }))
    .filter(
      ({ entry, far }) =>
        open.has(entry.id) &&
        far <= ABILITY_RULES.lineDoorM &&
        !activeDockedCollarPartner(ctx.db, shipId, entry.id),
    )
    .sort((a, b) => a.far - b.far)[0]?.entry;
  if (!door) return undefined;
  const [x, y] = shipToWorld(motion, door.outside);
  return {
    shipId,
    door,
    systemId: motion.systemId,
    /** Ship-local heading from the door to there. */
    toward: (at: { x: number; y: number }) => {
      const [localX, localY] = worldToShip(motion, [at.x, at.y]);
      return Math.atan2(door.outside[0] - localX, localY - door.outside[1]);
    },
    farM: (body: { systemId: string; x: number; y: number }) =>
      body.systemId === motion.systemId
        ? Math.hypot(body.x - x, body.y - y)
        : Infinity,
    clear: (body: { x: number; y: number }) =>
      !hullBetween(ctx, motion.systemId, { x, y }, body),
  };
}
/** Pull in the loose crate or wreckage you look at. False when a person is nearer
 * to where you look, or nothing floats there. */
function throwAtPile(
  ctx: Context,
  actor: Actor,
  line: NonNullable<ReturnType<typeof lineFrom>>,
  aim: number,
  holdsKg: number,
) {
  const { lineReachM } = ABILITY_RULES,
    now = ctx.timestamp.microsSinceUnixEpoch;
  /** How far it is off the way the thrower looks. */
  const off = (at: { x: number; y: number }) => {
      const turn = line.toward(at) - aim;
      return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    },
    nearest = <T extends { systemId: string; x: number; y: number }>(
      all: T[],
    ) => all.sort((a, b) => off(a) - off(b) || line.farM(a) - line.farM(b))[0];
  const pile = nearest(
    [...ctx.db.salvageContainer.by_system.filter(line.systemId)]
      .filter((row) => !row.shipId && row.expiresMicros > now)
      .filter((row) => line.farM(row) <= lineReachM)
      // An emptied one is still there for the server, but nobody sees it.
      .filter((row) => holdsLoot(ctx, row.containerId)),
  );
  if (!pile) return false;
  const person = nearest(
    [...ctx.db.evaBody.iter()].filter(
      (body) =>
        line.farM(body) <= lineReachM &&
        !!ctx.db.character.id.find(body.characterId)?.connected &&
        !isDead(ctx, body.characterId),
    ),
  );
  const may = canAccessShipCargo(ctx, line.shipId, actor, now),
    heavy = pileMassKg(ctx, pile) > holdsKg;
  // Somebody to save goes before goods that cannot come in.
  if (person && (!may || heavy || off(person) <= off(pile))) return false;
  if (!may) fail("You may not use the hold of this ship");
  if (heavy) fail(`It is too heavy for your line. It holds ${holdsKg} kg`);
  if (!line.clear(pile)) fail("Something is in the way");
  const seconds = linePile(
    ctx,
    actor.id,
    line.shipId,
    line.door.id,
    pile.id,
    line.farM(pile),
  );
  showCue(ctx, actor.id, "line-haul", seconds * 1000);
  return true;
}
/** What somebody offers with this skill now. */
function offerOf(
  ctx: Context,
  characterId: string,
  ability: string,
  refusal: string,
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const giver = ctx.db.character.id.find(characterId),
    offer = giver && ctx.db.abilityCue.key.find(abilityKey(giver.id, ability));
  if (
    !giver ||
    giver.id === actor.id ||
    !giver.connected ||
    isDead(ctx, giver.id) ||
    !offer ||
    offer.untilMicros <= ctx.timestamp.microsSinceUnixEpoch
  )
    fail(refusal);
  return { actor, giver, offer };
}
/** Hold on to the line that somebody throws you. It ends by itself at the door. */
export function acceptLine(ctx: Context, args: { characterId: string }) {
  const none = "Nobody throws you a line",
    { actor, giver, offer } = offerOf(
      ctx,
      args.characterId,
      "throw-line",
      none,
    ),
    body = ctx.db.evaBody.characterId.find(actor.id);
  if (!body || offer.target !== actor.id) fail(none);
  const line = lineFrom(ctx, giver);
  if (!line) fail(`${giver.name} left the airlock`);
  if (line.farM(body) > ABILITY_RULES.lineReachM) fail("The line is too short");
  if (!line.clear(body)) fail("Something is in the way");
  reelToDoor(ctx, body, giver.id, line.shipId, line.door.hatch);
  ctx.db.abilityCue.key.delete(offer.key);
}
/** What happens when somebody says yes to an offer made to them alone. */
const TAKEN: Readonly<
  Record<string, (ctx: Context, giver: Actor, taker: Actor) => void>
> = {
  [SHARED_AIR]: joinSuits,
  [SCOOP]: takeScoop,
  [BRING_ABOARD]: agreeToRescue,
  [DRONE_FOREMAN]: takeDrones,
  [UMBRELLA]: (ctx, giver, taker) => join(ctx, UMBRELLA, giver, taker),
};
/** Say yes to what somebody else offers with a skill. */
export function acceptSkillOffer(
  ctx: Context,
  args: { characterId: string; ability: string },
) {
  const taken = Object.hasOwn(TAKEN, args.ability) && TAKEN[args.ability];
  if (!taken && args.ability !== CONVOY) fail("Unknown ability");
  const over = "This offer is over",
    { actor, giver, offer } = offerOf(
      ctx,
      args.characterId,
      args.ability,
      over,
    );
  if (!taken) return join(ctx, CONVOY, giver, actor);
  if (offer.target !== actor.id) fail(over);
  ctx.db.abilityCue.key.delete(offer.key);
  taken(ctx, giver, actor);
}
/** Take the map that somebody beside you offers, or from anywhere in the system once they mastered
 * it. It pays no experience. */
export function acceptMap(ctx: Context, args: { characterId: string }) {
  const { actor, giver, offer } = offerOf(
    ctx,
    args.characterId,
    "map-swap",
    "Nobody offers you a map",
  );
  if (
    !hasTalent(ctx.db, giver.id, "map-swap+") &&
    (apartM(ctx, giver, actor) ?? Infinity) > ABILITY_RULES.mapReachM
  )
    fail(`Stand within ${ABILITY_RULES.mapReachM} m`);
  if (
    ctx.db.worldAdmission.characterId.find(actor.id)?.systemId !== offer.target
  )
    fail("That map is of another system");
  if (!copyExploration(ctx, giver.id, actor.id, offer.target))
    fail("You already know everything on this map");
}

/** World tick: heal by slow doses, start those set in advance, end rigs and take away old signs. */
export function stepAbilities(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    { db } = ctx;
  stepThrownKits(ctx);
  if (db.slowDose.count())
    for (const dose of [...db.slowDose.iter()]) stepDose(ctx, dose, now);
  // Nothing below needs more than a quarter of a second.
  if (!stepStarts(now, 250_000n)) return;
  if (db.juryRig.count())
    for (const rig of [...db.juryRig.iter()]) {
      const part = db.shipComponentDamage.id.find(rig.id);
      if (!part) db.juryRig.id.delete(rig.id);
      else if (rig.untilMicros && rig.untilMicros <= now) {
        db.juryRig.id.update({ ...rig, untilMicros: 0n });
        setPerformance(ctx, rig.id, part.hp <= 0 ? 0 : ABILITY_RULES.rigSpent);
      }
    }
  if (db.pushedPart.count()) stepPushed(ctx, now);
  stepGear(ctx);
  stepCaches(ctx);
  stepWakes(ctx);
  stepPacts(ctx);
  stepOvercharge(ctx);
  stepFieldWork(ctx);
  stepLinks(ctx);
  stepNumb(
    ctx,
    (id, damage, cause) =>
      void damageCharacter(ctx, id, damage, cause, {
        bypassArmor: true,
        waited: true,
      }),
  );
  const shipComputerOffline = (shipId: string) =>
    !prefabPowerReady({ db }, shipId) &&
    (!db.shipSystemsDirty?.shipId.find(shipId) ||
      !db.shipPowerState?.shipId.find(shipId)?.corePowered);
  if (db.abilityCue.count())
    for (const cue of [...db.abilityCue.iter()])
      if (cue.untilMicros <= now) db.abilityCue.key.delete(cue.key);
      else if (
        cue.ability === "called-shot" ||
        cue.ability === BREAK_LOCK ||
        cue.ability === CONVOY ||
        cue.ability === UMBRELLA
      ) {
        const shipId = flownShip(db, cue.characterId);
        if (!shipId || shipComputerOffline(shipId))
          db.abilityCue.key.delete(cue.key);
      }
  if (db.shieldFocus.count())
    for (const row of [...db.shieldFocus.iter()])
      if (row.untilMicros <= now || shipComputerOffline(row.shipId))
        db.shieldFocus.shipId.delete(row.shipId);
  if (db.emergencyPower.count())
    for (const row of [...db.emergencyPower.iter()])
      if (row.untilMicros <= now) endEmergencyPower(ctx, row.shipId);
  if (db.engineVent.count())
    for (const row of [...db.engineVent.iter()])
      if (row.untilMicros <= now) db.engineVent.shipId.delete(row.shipId);
}
function stepDose(
  ctx: Context,
  dose: {
    characterId: string;
    perSecond: number;
    untilMicros: bigint;
    paidMicros: bigint;
  },
  now: bigint,
) {
  const { characterId: id } = dose,
    row = ctx.db.characterVitals.characterId.find(id),
    vitals = row && settledVitals(vitalsOf(row), now);
  if (!vitals) return;
  if (isDead(ctx, id) || !hasTalent(ctx.db, id, "slow-dose")) {
    ctx.db.slowDose.characterId.delete(id);
    return;
  }
  if (!dose.untilMicros) {
    if (
      vitals.health >= vitals.maxHealth * ABILITY_RULES.doseBelow ||
      !hasTalent(ctx.db, id, "slow-dose+") ||
      (ctx.db.medkitWait.characterId.find(id)?.readyMicros ?? 0n) > now ||
      ctx.db.medkitUse.characterId.find(id)
    )
      return;
    const medkit = takeCarriedMedkit(ctx, id, true);
    if (medkit)
      startDose(ctx, id, medkitEffect(medkit.definitionId)!.healAmount);
    return;
  }
  const end = dose.untilMicros < now ? dose.untilMicros : now;
  // Four writes a second, like ordinary recovery.
  if (end - dose.paidMicros < 250_000n && end < dose.untilMicros) return;
  if (vitals.health < vitals.maxHealth && end > dose.paidMicros)
    ctx.db.characterVitals.characterId.update({
      ...row!,
      ...healCharacter(
        vitals,
        (dose.perSecond * Number(end - dose.paidMicros)) / 1e6,
        now,
      ).vitals,
    });
  if (end >= dose.untilMicros) ctx.db.slowDose.characterId.delete(id);
  else ctx.db.slowDose.characterId.update({ ...dose, paidMicros: end });
}
export const abilityProjection = t.row("OwnAbilityRow", {
  ability: t.string().primaryKey(),
  /** The key it lies on, from 0; -1 when it is not ready. */
  slot: t.i32(),
  readyMicros: t.u64(),
  /** Slow Dose: a medkit is set in advance. A skill without a button: it is switched on. */
  armed: t.bool(),
});
export function ownAbilitiesView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const owned = ownedOf(ctx.db, actor.id);
  const ready = readyOf(ctx.db, actor.id, owned);
  return [...owned].flatMap((id) => {
    const definition = abilityOf(id);
    // A choice lies on no key: only whether it is switched on.
    if (CHOICES.has(id))
      return [
        {
          ...{ ability: id, slot: -1, readyMicros: 0n },
          armed: chosen(ctx.db, actor.id, id),
        },
      ];
    if (!definition) return [];
    const medkit = id === "slow-dose";
    return [
      {
        ability: id,
        slot: ready[definition.seat].indexOf(id),
        readyMicros:
          (medkit
            ? ctx.db.medkitWait.characterId.find(actor.id)?.readyMicros
            : ctx.db.abilityWait.key.find(abilityKey(actor.id, id))
                ?.readyMicros) ?? 0n,
        armed:
          medkit &&
          ctx.db.slowDose.characterId.find(actor.id)?.untilMicros === 0n,
      },
    ];
  });
}
export const abilityCueProjection = t.row("VisibleAbilityCueRow", {
  key: t.string().primaryKey(),
  characterId: t.string(),
  ability: t.string(),
  target: t.string(),
  startedMicros: t.u64(),
  untilMicros: t.u64(),
  /** Who offers this to the viewer, from however far; empty for every other sign. */
  name: t.string(),
});
/** The pilot of a ship near enough to come along, who does not yet. */
function inReachOfOffer(ctx: ReadContext, giverId: string, id: string) {
  const from = flownShip(ctx.db, giverId),
    to = flownShip(ctx.db, id);
  return (
    !!from &&
    !!to &&
    from !== to &&
    !pactsOf(ctx.db, CONVOY, from).some((p) => p.otherShipId === to) &&
    shipsApartM(ctx.db, from, to) <= PACT_REACH_M[CONVOY]!.offer
  );
}
/** Signs whose target is people. */
const NAMES_PEOPLE: ReadonlySet<string> = new Set([
  ...["cover-me", "throw-medkit", "throw-line", TREAT, AIR_HOSE, SHARED_AIR],
  ...[SCOOP, "scoop-ready", DRONE_FOREMAN, BRING_ABOARD],
]);
/** Abilities that work now on bodies the viewer sees, the viewer included, and what somebody out of
 * sight offers to the viewer. */
export function visibleCuesView(ctx: ReadContext, bodies: Iterable<string>) {
  const seen = new Set(bodies),
    me = activeCharacterFor(ctx.db, ctx.sender);
  const system = me && ctx.db.worldAdmission.characterId.find(me.id)?.systemId;
  const offers = [
    ...(me ? ctx.db.abilityCue.by_target.filter(me.id) : []),
    ...(system ? ctx.db.abilityCue.by_target.filter(system) : []),
  ].filter(
    ({ characterId, ability }) =>
      characterId !== me!.id &&
      (ability === "throw-line" ||
        Object.hasOwn(TAKEN, ability) ||
        (ability === CONVOY && inReachOfOffer(ctx, characterId, me!.id)) ||
        (ability === "map-swap" &&
          hasTalent(ctx.db, characterId, "map-swap+"))),
  );
  const offered = new Set(offers.map(({ key }) => key));
  if (me) seen.add(me.id);
  // People the viewer does not see are not named as targets, and a marked part shows to nobody
  // but the one who marked it.
  const shown = (ability: string, target: string, by: string) =>
    NAMES_PEOPLE.has(ability)
      ? listOf(target)
          .filter((id) => seen.has(id))
          .join(",")
      : ability === "called-shot" && by !== me?.id
        ? ""
        : target;
  return [
    ...offers.filter(({ characterId }) => !seen.has(characterId)),
    ...[...seen].flatMap((id) => [
      ...ctx.db.abilityCue.by_character.filter(id),
    ]),
  ].map(
    ({ key, characterId, ability, target, startedMicros, untilMicros }) => ({
      key,
      characterId,
      ability,
      target: shown(ability, target, characterId),
      startedMicros,
      untilMicros,
      name: offered.has(key)
        ? (ctx.db.character.id.find(characterId)?.name ?? "")
        : "",
    }),
  );
}
