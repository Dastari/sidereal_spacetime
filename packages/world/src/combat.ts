import { batchHullHits, blastGlass, deckHits } from "./surface-damage";
import { EXTINGUISHER, FIRE, SPRAY_MS } from "@sidereal/sim/ship-fire";
import { houseShot } from "./port-house";
import {
  actorDeckIndexFromLocation,
  applyShipVoxelDamage,
} from "./ship-voxel-damage";
import { isTestCopy, noteReload } from "./armoury";
import { fitsStationStairs, stationDeckOf } from "./station-visit";
import { stoppedReload } from "@sidereal/sim/abilities";
import { outOfNotice } from "@sidereal/sim/first-shot";
import { CAMERA_HEALTH } from "@sidereal/sim/station-cameras";
import {
  arenaAround,
  countShot,
  dronesNear,
  hitDrone,
  nothingIsLost,
  shotsAreFree,
} from "./drones";
import { firesQuietly } from "./station-sight";
import { BLAST_CARRIES_M, shotCarriesM } from "@sidereal/content/weapon-noise";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { bangAt, bangOf } from "./station-hearing";
import { attackedPerson, shotAtCamera } from "./station-watch";
import { completedWorldSteps } from "./world-clock";
import { showSoon } from "./combat-told";
import { noteStationFight } from "./station-ways";
import { calibreBallisticsForWeapon } from "@sidereal/sim/combat-damage";
import {
  SenderError,
  t,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import {
  LAB_WEAPONS,
  breaching,
  keepsakeShot,
  weaponMode,
  type WeaponDefinition,
} from "@sidereal/content/weapons";
import {
  ammoRefillSpec,
  compatibleAmmoItemIds,
  weaponCalibre,
  weaponSupplyKind,
  weaponSupportsPassiveRecovery,
} from "@sidereal/content/weapon-ammunition";
import {
  normalizedAim,
  aimIsFresh,
  canReloadWeapon,
  settledWeaponEnergy,
  validateWeaponShot,
  pelletAngles,
  throwLanding,
  reloadUntil,
  blastDamage,
  spinStep,
} from "@sidereal/sim/combat";
import {
  applyEvaHullHit,
  resolveStructureImpact,
  resolveShotImpact,
  standsInTheOpen,
  type ShotHit,
} from "./combat-impact";
import { itemDefinitions, registryReader } from "./item-definitions";
import { startShotEffects } from "./item-effect-steps";
import { wornFigures } from "./item-gear";
import { figuresNow, reloadTimeNow } from "./substances";
import { resolveWeaponDefinition } from "@sidereal/sim/pinned-definitions";
import {
  applyShotDamage,
  damageCharacter,
  isDead,
  type AppliedDamage,
} from "./combat-damage";
import { evaWeaponRecoilImpulseNs } from "@sidereal/sim/eva-suit";
import { activeCharacterFor } from "./active-character";
import { handsBusy, hasTalent } from "./ability-state";
import { armsFull, requireFreeArms } from "./crew-carry";
import { blastGear, hitGear } from "./placed-gear";
import { isVaulting } from "./crew-stance";
import { applyEvaRecoil, resolveEvaShot } from "./eva";
import { ensureStarterAmmo } from "./personal-kit";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { recordLifecycleEvent } from "./lifecycle";
import { interruptMedkit } from "./medkit-use";
import { makeRoomNowAndThen, RECEIPTS_KEPT } from "./receipt-limits";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
function actorFor(ctx: ReadContext) {
  return activeCharacterFor(ctx.db, ctx.sender);
}
function available(
  ctx: ReadContext,
  actor: NonNullable<ReturnType<typeof actorFor>>,
) {
  return (
    actor.connected &&
    !isDead(ctx, actor.id) &&
    // Cycling an airlock (either way) is not a firing position.
    !ctx.db.evaAirlockCycle.characterId.find(actor.id) &&
    !ctx.db.couchSeat.characterId.find(actor.id) &&
    ctx.db.station.shipId.find(actor.shipId)?.occupantId !== actor.id
  );
}
/** Stunned characters cannot aim or fire (stun gun, baton). Views have no clock: reducers only. */
export function isStunned(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
  now: bigint,
) {
  const row = ctx.db.combatAction.characterId.find(characterId);
  return !!row && row.stunnedUntilMicros > now;
}
export function clearAim(ctx: Context, characterId: string) {
  const aim = ctx.db.combatAim.characterId.find(characterId);
  if (!aim?.active && !aim?.weaponDrawn) return;
  ctx.db.combatAim.characterId.update({
    ...aim,
    active: false,
    weaponDrawn: false,
  });
  showSoon(characterId);
}
function upsertAim(
  ctx: Context,
  characterId: string,
  active: boolean,
  angle: number,
  now: bigint,
  weaponDrawn = active,
) {
  if (
    active &&
    ctx.db.crewStance?.characterId.find(characterId)?.crouched &&
    !fitsStationStairs(ctx, characterId, "standing")
  )
    throw new SenderError("Move clear of the steps to aim");
  const row = {
    characterId,
    active,
    angle,
    updatedMicros: now,
    updatedStep: completedWorldSteps(ctx.db) ?? 0,
    weaponDrawn,
  };
  if (ctx.db.combatAim.characterId.find(characterId))
    ctx.db.combatAim.characterId.update(row);
  else ctx.db.combatAim.insert(row);
  showSoon(characterId);
}
/** UI capture releases targeting atomically while the weapon stays in hand.
 * No new bearing, ammo grant, standing clearance or firing permission. */
export function holdWeapon(ctx: Context) {
  const actor = actorFor(ctx);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !available(ctx, actor) ||
    armsFull(ctx.db, actor.id) ||
    isStunned(ctx, actor.id, now)
  ) {
    clearAim(ctx, actor.id);
    return;
  }
  const previous = ctx.db.combatAim.characterId.find(actor.id);
  upsertAim(ctx, actor.id, false, previous?.angle ?? 0, now, true);
}
export function setAim(ctx: Context, args: { active: boolean; angle: number }) {
  const actor = actorFor(ctx);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  let angle: number;
  try {
    angle = normalizedAim(args.angle);
  } catch {
    throw new SenderError("Invalid aim angle");
  }
  if (args.active && isDead(ctx, actor.id))
    throw new SenderError("You are dead");
  if (args.active && !available(ctx, actor))
    throw new SenderError("Stand up before aiming");
  if (args.active) requireFreeArms(ctx.db, actor.id, false);
  if (
    args.active &&
    isStunned(ctx, actor.id, ctx.timestamp.microsSinceUnixEpoch)
  )
    throw new SenderError("You are stunned");
  if (args.active) ensureStarterAmmo(ctx, actor.id);
  upsertAim(
    ctx,
    actor.id,
    args.active,
    angle,
    ctx.timestamp.microsSinceUnixEpoch,
  );
}
export const combatProjection = t.row("CombatStatus", {
  characterId: t.string().primaryKey(),
  aimActive: t.bool(),
  aimAngle: t.f64(),
  weaponItemId: t.string(),
  weaponDefinitionId: t.string(),
  energy: t.f64(),
  capacity: t.f64(),
  shotCost: t.f64(),
  cooldownMs: t.u32(),
  rangeMeters: t.f64(),
  revision: t.u64(),
  shotSequence: t.u64(),
  lastShotAngle: t.f64(),
  kept: t.f64(),
});
export function combatView(ctx: ReadContext) {
  const actor = actorFor(ctx);
  if (!actor?.connected) return [];
  const aim = ctx.db.combatAim.characterId.find(actor.id),
    item = [...ctx.db.inventoryItem.by_character.filter(actor.id)].find(
      (i) => i.equipmentSlot === "hand",
    ),
    base = item && itemDefinitions(ctx).weapon(item),
    energy = item && ctx.db.weaponEnergy.itemId.find(item.id),
    definition =
      item?.definitionId === EXTINGUISHER
        ? {
            capacity: 1,
            shotCost: Math.min(
              energy?.energy || 1,
              SPRAY_MS / 1000 / FIRE.duration,
            ),
            cooldownMs: SPRAY_MS,
            rangeMeters: FIRE.distance,
          }
        : item &&
          base &&
          keepsakeShot(
            item.definitionId,
            base,
            energy,
            energy?.energy ?? base.capacity,
            aim?.angle,
            false,
          );
  return [
    {
      characterId: actor.id,
      aimActive: !!aim?.active && available(ctx, actor),
      aimAngle: aim?.angle ?? 0,
      weaponItemId: definition ? item!.id : "",
      weaponDefinitionId: definition ? item!.definitionId : "",
      energy: definition ? (energy?.energy ?? definition.capacity) : 0,
      capacity: definition?.capacity ?? 0,
      shotCost: definition?.shotCost ?? 0,
      cooldownMs: definition?.cooldownMs ?? 0,
      rangeMeters: definition?.rangeMeters ?? 0,
      revision: energy?.revision ?? 0n,
      shotSequence: energy?.shotSequence ?? 0n,
      lastShotAngle: energy?.lastShotAngle ?? 0,
      kept: definition ? (energy?.kept ?? 0) : 0,
    },
  ];
}

type Actor = NonNullable<ReturnType<typeof actorFor>>;
export type WeaponArgs = {
  itemId: string;
  expectedRevision: bigint;
  operationId: string;
};
type DeckAim = { aimDistance: number; aimHeight: number };
export type FireWithAimArgs = WeaponArgs & { aimAngle: number };

/** Shared intent checks of fire/reload: alive, standing, the item in hand is a weapon, a fresh
 * operation id (a replay of the same request is a no-op, returning undefined). */
function weaponIntent(
  ctx: Context,
  args: WeaponArgs,
  kind: string,
  aimAngle?: number,
  deckAim?: DeckAim,
) {
  const actor = actorFor(ctx);
  if (actor && isDead(ctx, actor.id)) throw new SenderError("You are dead");
  if (!actor || !available(ctx, actor))
    throw new SenderError("Stand on deck before firing");
  const defs = itemDefinitions(ctx);
  const item = ctx.db.inventoryItem.id.find(args.itemId),
    definition = item && defs.weapon(item);
  if (
    !item ||
    item.characterId !== actor.id ||
    item.equipmentSlot !== "hand" ||
    !definition
  )
    throw new SenderError("Equip a supported weapon");
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(args.operationId))
    throw new SenderError("Invalid operation ID");
  const request = JSON.stringify({
      ...(kind === "fire" ? {} : { kind }),
      itemId: args.itemId,
      expectedRevision: args.expectedRevision.toString(),
      operationId: args.operationId,
      ...(aimAngle === undefined ? {} : { aimAngle }),
      ...deckAim,
    }),
    id = actor.id + ":" + args.operationId,
    previous = ctx.db.combatReceipt.id.find(id);
  if (previous) {
    if (previous.request !== request)
      throw new SenderError("Operation ID already used");
    return undefined;
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (isStunned(ctx, actor.id, now)) throw new SenderError("You are stunned");
  const busy =
    armsFull(ctx.db, actor.id, defs.item(item).twoHanded) ??
    handsBusy(ctx.db, actor.id, now, kind === "reload");
  if (busy) throw new SenderError(busy);
  if (isVaulting(ctx.db, actor.id, now))
    throw new SenderError("Not on the way over");
  const old = ctx.db.weaponEnergy.itemId.find(item.id);
  if ((old?.revision ?? 0n) !== args.expectedRevision)
    throw new SenderError("Weapon revision conflict");
  const action = ctx.db.combatAction.characterId.find(actor.id);
  // The action slot owns the charge until it has gone off. A new shot or
  // spin-up must not replace it, even after swapping to another weapon.
  if (
    action?.mode === "thrown" &&
    !action.detonated &&
    action.detonateMicros > 0n &&
    weaponCalibre(
      ctx.db.combatActionPin.characterId.find(actor.id)?.definitionId ??
        action.definitionId,
    )?.id === "sidereal-launch-charge" &&
    (kind !== "reload" || actor.shipId !== action.shipId)
  )
    throw new SenderError("Charge still armed");
  if (action?.reloadItemId === item.id && action.reloadUntilMicros > now) {
    if (kind === "reload" && hasTalent(ctx.db, actor.id, "half-load")) {
      stopReload(ctx, action, definition, now);
      receipt(ctx, actor, id, request, now);
      return undefined;
    }
    throw new SenderError("Reloading");
  }
  // The reload of a weapon that was put away goes on while another one is reloaded.
  if (old && old.checkpointMicros > now) throw new SenderError("Reloading");
  const energy = old
    ? settledWeaponEnergy(
        item.definitionId,
        old.energy,
        definition.capacity,
        old.checkpointMicros,
        old.lastShotMicros,
        now,
      )
    : definition.capacity;
  return {
    actor,
    item,
    definition,
    weaponRevision: defs.pin(item).weaponRevision,
    old,
    energy,
    now,
    id,
    request,
  };
}

/** Half Load: reload again to stop early. The rounds that are in stay in; the supply is spent. With
 * the mastery the others stay with the gun for a later reload. */
function stopReload(
  ctx: Context,
  action: CombatActionRow,
  definition: WeaponDefinition,
  now: bigint,
) {
  const row = ctx.db.weaponEnergy.itemId.find(action.reloadItemId);
  if (!row || !action.reloadStartMicros) throw new SenderError("Reloading");
  const { reloadStartMicros: start, reloadUntilMicros: until } = action;
  const energy = stoppedReload(
    action.reloadFromEnergy,
    row.energy,
    definition.shotCost,
    Number(now - start) / Number(until - start),
  );
  if (energy <= action.reloadFromEnergy)
    throw new SenderError("No round is in yet");
  ctx.db.weaponEnergy.itemId.update({
    ...row,
    energy,
    checkpointMicros: now,
    revision: row.revision + 1n,
    ...(action.reloadPaid &&
      hasTalent(ctx.db, action.characterId, "half-load+") && {
        kept: row.kept + row.energy - energy,
      }),
  });
  writeAction(ctx, action.characterId, (old) => ({
    ...old,
    reloadUntilMicros: now,
    reloadStartMicros: 0n,
  }));
}

function receipt(
  ctx: Context,
  actor: Actor,
  id: string,
  request: string,
  now: bigint,
) {
  const { combatReceipt } = ctx.db;
  makeRoomNowAndThen(
    "combat:" + actor.id,
    () => combatReceipt.by_character.filter(actor.id),
    (old) => combatReceipt.id.delete(old.id),
    RECEIPTS_KEPT,
    now,
  );
  combatReceipt.insert({
    id,
    characterId: actor.id,
    request,
    createdMicros: now,
  });
}

type EvaBodyRow = NonNullable<
  ReturnType<Context["db"]["evaBody"]["characterId"]["find"]>
>;
type CombatActionRow = NonNullable<
  ReturnType<Context["db"]["combatAction"]["characterId"]["find"]>
>;
export function emptyAction(characterId: string): CombatActionRow {
  return {
    characterId,
    shipId: "",
    deckId: "",
    definitionId: "",
    mode: "",
    shotSequence: 0n,
    shotMicros: 0n,
    originX: 0,
    originY: 0,
    pointsJson: "[]",
    landX: 0,
    landY: 0,
    detonateMicros: 0n,
    detonated: false,
    blastRadiusM: 0,
    reloadSequence: 0n,
    reloadItemId: "",
    reloadUntilMicros: 0n,
    stunnedUntilMicros: 0n,
    stunSequence: 0n,
    spinItemId: "",
    spinStartMicros: 0n,
    spinShotMicros: 0n,
    reloadStartMicros: 0n,
    reloadFromEnergy: 0,
    reloadPaid: false,
  };
}
function writeAction(
  ctx: Context,
  characterId: string,
  patch: (row: CombatActionRow) => CombatActionRow,
) {
  const old = ctx.db.combatAction.characterId.find(characterId);
  const next = patch(old ?? emptyAction(characterId));
  if (old) ctx.db.combatAction.characterId.update(next);
  else ctx.db.combatAction.insert(next);
  showSoon(characterId);
}

/** Stun a struck character: no aiming or firing until the stun ends; their aim drops now. */
export function stun(
  ctx: Context,
  characterId: string,
  stunMs: number,
  now: bigint,
) {
  if (!(stunMs > 0) || isDead(ctx, characterId)) return;
  const shorter = 1 - figuresNow(ctx, characterId).stun / 100;
  const until = now + BigInt(Math.round(stunMs * shorter)) * 1000n;
  writeAction(ctx, characterId, (row) => ({
    ...row,
    stunnedUntilMicros:
      row.stunnedUntilMicros > until ? row.stunnedUntilMicros : until,
    stunSequence: row.stunSequence + 1n,
    spinStartMicros: 0n,
  }));
  clearAim(ctx, characterId);
}

const merge = (a: AppliedDamage, b: AppliedDamage): AppliedDamage => ({
  damage: a.damage + b.damage,
  targetState: b.targetState || a.targetState,
  targetHp: b.targetMaxHp ? b.targetHp : a.targetHp,
  targetMaxHp: b.targetMaxHp || a.targetMaxHp,
});
const NO_DAMAGE: AppliedDamage = {
  damage: 0,
  targetState: "",
  targetHp: 0,
  targetMaxHp: 0,
};
const round6 = (n: number) => Math.round(n * 1e6) / 1e6 + 0;

/** Resolve the rays of an accepted shot (beam, melee reach or pellets) with the same authoritative
 * hit resolution as every handheld shot, apply damage (friendly fire on) and any stun. */
function resolveRays(
  ctx: Context,
  actor: Actor,
  weaponDefinitionId: string,
  definition: WeaponDefinition,
  angle: number,
  now: bigint,
  evaBody: EvaBodyRow | null | undefined,
  causationId: string,
  reach: number,
  slope: number,
) {
  const angles =
    weaponMode(definition) === "pellets"
      ? pelletAngles(angle, definition.pellets ?? 1, definition.spreadRad ?? 0)
      : [angle];
  const ballistics = calibreBallisticsForWeapon(weaponDefinitionId);
  const hits: ShotHit[] = [];
  let equipmentHit: ShotHit | undefined;
  let applied = NO_DAMAGE;
  for (const a of angles) {
    // EVA shooters fire in the world frame: the ray stops at the first other EVA body.
    const hit: ShotHit = evaBody
      ? resolveEvaShot(ctx, evaBody, a, definition.rangeMeters)
      : resolveShotImpact(ctx, actor, a, reach, slope);
    hits.push(hit);
    const cause = { causationId, actorId: actor.id };
    // A deck hit remains inside its frame. Only an incoming EVA ray can
    // strike the outer shield or the hull underneath it.
    const result =
      evaBody && hit.kind === "ship"
        ? applyEvaHullHit(
            ctx,
            evaBody,
            hit,
            definition.damage,
            cause,
            weaponDefinitionId,
          )
        : applyShotDamage(
            ctx,
            actor,
            hit,
            definition.damage,
            cause,
            ballistics,
            // A shot that hits had a clear way. The arena keeps its own rules.
            {
              angle: a + Math.PI,
              space: !!evaBody,
              hidden:
                hit.kind === "character" &&
                outOfNotice(hit.distanceM, true) &&
                !arenaAround(ctx, hit.targetId),
            },
          );
    if (result) applied = merge(applied, result);
    if (hit.kind === "object" && result?.damage) equipmentHit ??= hit;
    const melee = weaponMode(definition) === "melee",
      quiet = melee || firesQuietly(ctx, actor.id, weaponDefinitionId);
    if (hit.kind === "character" && result?.damage)
      attackedPerson(ctx, actor.id, hit.targetId, quiet);
    if (hit.kind === "camera") {
      const left = shotAtCamera(ctx, actor.id, hit.targetId, definition.damage);
      if (left)
        applied = merge(applied, {
          damage: definition.damage,
          targetState: left.broken ? "destroyed" : "damaged",
          targetHp: left.health,
          targetMaxHp: CAMERA_HEALTH,
        });
    }
    if (hit.kind === "gear")
      applied = merge(
        applied,
        hitGear(ctx, hit.targetId, definition.damage, actor.id) ?? NO_DAMAGE,
      );
    if (hit.kind === "drone")
      applied = merge(applied, {
        ...NO_DAMAGE,
        damage: hitDrone(ctx, {
          droneId: hit.targetId,
          characterId: actor.id,
          from: { x: actor.localX, y: actor.localY },
          damage: definition.damage,
          distanceM: hit.distanceM,
          weaponId: weaponDefinitionId,
          how: melee ? "melee" : "shot",
          stunMs: definition.stunMs,
        }),
      });
    if (hit.kind === "character" && definition.stunMs)
      stun(ctx, hit.targetId, definition.stunMs, now);
  }
  if (!evaBody && weaponMode(definition) !== "melee")
    houseShot(ctx, actor.id, hits);
  // The impact row reports the ray nearest the aim (the middle pellet).
  const main = hits[Math.floor((hits.length - 1) / 2)];
  return { hits, main, applied, equipmentHit };
}

/** What the barrels of this gun do when the trigger is pulled now. */
function barrels(
  ctx: Context,
  characterId: string,
  itemId: string,
  spinUpMs: number,
  now: bigint,
) {
  const row = ctx.db.combatAction.characterId.find(characterId),
    own = row?.spinItemId === itemId;
  return spinStep(
    {
      startMicros: own ? row.spinStartMicros : 0n,
      shotMicros: own ? row.spinShotMicros : 0n,
    },
    spinUpMs,
    now,
  );
}

type WeaponIntent = NonNullable<ReturnType<typeof weaponIntent>>;

function executeShot(
  ctx: Context,
  intent: WeaponIntent,
  angle: number,
  writeAim: boolean,
  target?: DeckAim,
) {
  const {
    actor,
    item,
    definition: base,
    weaponRevision,
    old,
    energy,
    now,
    id,
    request,
  } = intent;
  const definition = keepsakeShot(
    item.definitionId,
    base,
    old,
    energy,
    angle,
    false,
  );
  const evaBody = ctx.db.evaBody.characterId.find(actor.id);
  // A thrown charge lands and detonates on a deck; space has no deck to land on yet.
  if (evaBody && weaponMode(definition) === "thrown")
    throw new SenderError("Nothing to throw at in EVA");
  const free = shotsAreFree(ctx, actor.id);
  try {
    validateWeaponShot(
      item.definitionId,
      free ? definition.capacity : energy,
      definition.shotCost,
      definition.cooldownMs,
      old?.lastShotMicros ?? 0n,
      now,
      !!old?.shotSequence,
    );
  } catch (error) {
    throw new SenderError((error as Error).message);
  }
  const turning = definition.spinUpMs
    ? barrels(ctx, actor.id, item.id, definition.spinUpMs, now)
    : "fire";
  // The trigger is held while the barrels come up to speed: nothing is fired or spent.
  if (turning === "wait") return;
  interruptMedkit(ctx, actor.id, "fired");
  noteStationFight(ctx, actor.id);
  if (writeAim) upsertAim(ctx, actor.id, true, angle, now);
  if (turning === "start") {
    writeAction(ctx, actor.id, (action) => ({
      ...action,
      shipId: evaBody ? "" : actor.shipId,
      definitionId: item.definitionId,
      spinItemId: item.id,
      spinStartMicros: now,
      spinShotMicros: 0n,
    }));
    receipt(ctx, actor, id, request, now);
    return;
  }
  const row = {
    itemId: item.id,
    energy: free ? energy : energy - definition.shotCost,
    checkpointMicros: now,
    lastShotMicros: now,
    revision: (old?.revision ?? 0n) + 1n,
    shotSequence: (old?.shotSequence ?? 0n) + 1n,
    lastShotAngle: angle,
    kept: old?.kept ?? 0,
  };
  if (old) ctx.db.weaponEnergy.itemId.update(row);
  else ctx.db.weaponEnergy.insert(row);
  const mode = weaponMode(definition);
  const deckId =
    stationDeckOf(ctx, actor.id) ??
    ctx.db.constructionLocation.characterId.find(actor.id)?.deckId ??
    "";
  let point: [number, number],
    kind: string,
    distanceM: number,
    targetId: string;
  let applied = NO_DAMAGE;
  let points: [number, number, number, number?][];
  // An aim point caps the beam. Earlier bodies and structure still win.
  const horizontal = Math.max(
    0.0001,
    target?.aimDistance ?? definition.rangeMeters,
  );
  const slope = target ? (target.aimHeight - 1.3) / horizontal : 0;
  const reach = Math.min(
    horizontal,
    definition.rangeMeters / Math.hypot(1, slope),
  );
  let landing: { x: number; y: number } | undefined;
  if (mode === "thrown") {
    // Lands at the first obstacle (body or structure) along the aim, detonates after the fuse.
    const hit = resolveShotImpact(ctx, actor, angle, reach, slope, true);
    const land = throwLanding(
      [actor.localX, actor.localY],
      angle,
      hit.distanceM,
      hit.kind !== "none",
    );
    landing = { x: round6(land.x), y: round6(land.y) };
    countShot(ctx, actor.id, 1, false);
    point = [landing.x, landing.y];
    kind = "thrown";
    distanceM = round6(land.distanceM);
    targetId = "";
    points = [[landing.x, landing.y, 0]];
  } else {
    const rays = batchHullHits(ctx, () =>
      resolveRays(
        ctx,
        actor,
        item.definitionId,
        definition,
        angle,
        now,
        evaBody,
        id,
        reach,
        slope,
      ),
    );
    if (!evaBody)
      deckHits(
        ctx,
        actor,
        deckId,
        item.definitionId,
        rays.hits,
        slope,
        mode !== "melee" &&
          !!target &&
          reach === horizontal &&
          target.aimHeight < 0.02,
        { melee: mode === "melee" },
      );
    applied = rays.applied;
    countShot(
      ctx,
      actor.id,
      1,
      rays.hits.some((h) => h.kind === "drone"),
    );
    point = rays.main.point;
    kind = rays.main.kind;
    distanceM = rays.main.distanceM;
    // The other ship's or asteroid's identity is not disclosed through the shooter's impact row.
    // Nor another character's id: a crewmate hit reports only the damage dealt.
    targetId =
      rays.main.kind === "ship" ||
      rays.main.kind === "character" ||
      rays.main.kind === "gear" ||
      rays.main.kind === "asteroid"
        ? ""
        : rays.main.targetId;
    if (!evaBody)
      startShotEffects(ctx, {
        actor,
        deckId,
        item,
        definition,
        sequence: row.shotSequence,
        hits: rays.hits,
        equipmentHit: rays.equipmentHit,
        stun: (characterId, ms) => stun(ctx, characterId, ms, now),
      });
    points = rays.hits.map((h) => {
      const deckContact =
        target &&
        h.kind === "none" &&
        reach === horizontal &&
        target.aimHeight < 0.02;
      const p: [number, number, number, number?] = [
        h.point[0],
        h.point[1],
        h.kind !== "none" || deckContact ? 1 : 0,
      ];
      if (target)
        p.push(round6(Math.max(0, 1.3 + slope * Math.min(h.distanceM, reach))));
      return p;
    });
    if (evaBody) {
      const impulseNs = evaWeaponRecoilImpulseNs(definition);
      if (impulseNs > 0) applyEvaRecoil(ctx, evaBody, angle, impulseNs);
    }
  }
  const impact = {
    characterId: actor.id,
    itemId: item.id,
    shotSequence: row.shotSequence,
    shipId: evaBody ? "" : actor.shipId,
    x: point[0],
    y: point[1],
    distanceM,
    kind,
    targetId,
    createdMicros: now,
    ...applied,
  };
  if (ctx.db.combatImpact.characterId.find(actor.id))
    ctx.db.combatImpact.characterId.update(impact);
  else ctx.db.combatImpact.insert(impact);
  showSoon(actor.id);
  if (!evaBody)
    bangOf(
      ctx,
      actor.id,
      shotCarriesM(
        item.definitionId,
        firesQuietly(ctx, actor.id, item.definitionId),
      ),
    );
  writeAction(ctx, actor.id, (action) => ({
    ...action,
    // EVA shots are in the world frame; decks never draw them.
    shipId: evaBody ? "" : actor.shipId,
    deckId,
    definitionId: item.definitionId,
    mode,
    shotSequence: row.shotSequence,
    shotMicros: now,
    originX: actor.localX,
    originY: actor.localY,
    pointsJson: JSON.stringify(points),
    landX: landing?.x ?? 0,
    landY: landing?.y ?? 0,
    detonateMicros: landing
      ? now + BigInt(Math.round(definition.fuseMs ?? 0)) * 1000n
      : 0n,
    detonated: false,
    blastRadiusM: landing ? (definition.blastRadiusM ?? 0) : 0,
    spinShotMicros: definition.spinUpMs ? now : 0n,
  }));
  const actionPin = {
    characterId: actor.id,
    definitionId: item.definitionId,
    weaponRevision,
    blastDamage: landing ? definition.damage : 0,
  };
  if (ctx.db.combatActionPin.characterId.find(actor.id))
    ctx.db.combatActionPin.characterId.update(actionPin);
  else ctx.db.combatActionPin.insert(actionPin);
  receipt(ctx, actor, id, request, now);
}

export function fire(ctx: Context, args: WeaponArgs) {
  const intent = weaponIntent(ctx, args, "fire");
  if (!intent) return;
  const aim = ctx.db.combatAim.characterId.find(intent.actor.id);
  const currentStep = completedWorldSteps(ctx.db);
  if (
    !aim ||
    !aimIsFresh(
      aim.active,
      aim.updatedMicros,
      intent.now,
      aim.updatedStep,
      currentStep,
    )
  )
    throw new SenderError("Aim intent expired");
  executeShot(ctx, intent, aim.angle, false);
}

export function fireAt(ctx: Context, args: FireWithAimArgs & DeckAim) {
  const { aimDistance, aimHeight, aimAngle } = args;
  if (
    ![aimDistance, aimHeight, aimAngle].every(Number.isFinite) ||
    aimDistance < 0 ||
    aimHeight < 0 ||
    aimHeight > 4
  )
    throw new SenderError("Invalid deck aim");
  const angle = normalizedAim(aimAngle);
  const target = { aimDistance, aimHeight };
  const intent = weaponIntent(ctx, args, "fireAt", angle, target);
  if (!intent) return;
  if (ctx.db.evaBody.characterId.find(intent.actor.id))
    throw new SenderError("Deck aim requires a deck");
  executeShot(ctx, intent, angle, true, target);
}

export function fireWithAim(ctx: Context, args: FireWithAimArgs) {
  let angle: number;
  try {
    angle = normalizedAim(args.aimAngle);
  } catch {
    throw new SenderError("Invalid aim angle");
  }
  const intent = weaponIntent(ctx, args, "fireWithAim", angle);
  if (!intent) return;
  executeShot(ctx, intent, angle, true);
}

/**
 * Consume one compatible refill unit (projectile magazine or battery cell) from the actor's
 * carried inventory inside the reload transaction. Never mints free ammo; never pulls from
 * uncarried crates or ground items. Without one, a gun that `hasKept` rounds takes those.
 */
function consumeCompatibleReloadItem(
  ctx: Context,
  actor: Actor,
  weaponDefinitionId: string,
  causationId: string,
  hasKept = false,
): { id: string; definitionId: string } | undefined {
  const compatibleIds = compatibleAmmoItemIds(weaponDefinitionId);
  if (!compatibleIds.length) return undefined;
  const calibre = weaponCalibre(weaponDefinitionId);
  const supplyKind = weaponSupplyKind(weaponDefinitionId);
  const hasContainers = !!ctx.db.inventoryContainer?.by_character;
  const before = hasContainers
    ? legacyInventorySnapshot(ctx, actor.id)
    : undefined;
  const containers = before?.containers ?? [];
  const items = before
    ? before.items
    : [...ctx.db.inventoryItem.by_character.filter(actor.id)];
  const carriedContainer = (id: string, path: string[] = []): boolean => {
    if (!hasContainers) return true;
    if (path.length > 6 || path.includes(id)) return false;
    const container = containers.find((c) => c.id === id);
    if (!container) return false;
    if (!container.parentItemId) return container.carried;
    const parent = items.find((i) => i.id === container.parentItemId);
    return (
      !!parent &&
      (!!parent.equipmentSlot ||
        carriedContainer(parent.containerId, [...path, id]))
    );
  };
  const pockets = containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  const candidates = items
    .filter(
      (i) =>
        compatibleIds.includes(i.definitionId) &&
        !i.equipmentSlot &&
        !containers.some((c) => c.parentItemId === i.id) &&
        carriedContainer(i.containerId),
    )
    .sort((a, b) => {
      const aPocket = Number(a.containerId === pockets?.id);
      const bPocket = Number(b.containerId === pockets?.id);
      if (aPocket !== bPocket) return bPocket - aPocket;
      if (a.containerId !== b.containerId)
        return a.containerId < b.containerId ? -1 : 1;
      if ((a.y ?? 0) !== (b.y ?? 0)) return (a.y ?? 0) - (b.y ?? 0);
      if ((a.x ?? 0) !== (b.x ?? 0)) return (a.x ?? 0) - (b.x ?? 0);
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  const refill = candidates[0];
  if (!refill) {
    if (hasKept) return undefined;
    if (supplyKind === "magazine") {
      throw new SenderError(
        `No compatible ${calibre?.shortLabel ?? "ammunition"} magazine in carried inventory`,
      );
    }
    throw new SenderError("No power cell in carried inventory");
  }
  const qty = refill.quantity ?? 1;
  const cause = { causationId, actorId: actor.id };
  if (qty > 1) {
    ctx.db.inventoryItem.id.update({ ...refill, quantity: qty - 1 });
    recordLifecycleEvent(
      ctx,
      {
        objectId: refill.id,
        objectKind: "item",
        definitionRef: refill.definitionId,
        frameId: refill.containerId,
      },
      "object.updated",
      cause,
      { quantity: qty - 1, consumed: 1, reloadWeapon: weaponDefinitionId },
    );
  } else {
    ctx.db.inventoryItem.id.delete(refill.id);
    if (ctx.db.inventoryItemPin?.itemId.find(refill.id))
      ctx.db.inventoryItemPin.itemId.delete(refill.id);
    if (ctx.db.inventoryHotbar?.by_character) {
      for (const h of ctx.db.inventoryHotbar.by_character.filter(actor.id))
        if (h.itemId === refill.id)
          ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
    }
    recordLifecycleEvent(
      ctx,
      {
        objectId: refill.id,
        objectKind: "item",
        definitionRef: refill.definitionId,
        frameId: refill.containerId,
      },
      "object.destroyed",
      cause,
      { reason: "consumed", reloadWeapon: weaponDefinitionId },
    );
  }
  if (ctx.db.inventoryState?.characterId) {
    const state = ctx.db.inventoryState.characterId.find(actor.id);
    if (state) {
      ctx.db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
    }
  }
  if (before && ctx.db.inventoryContainerScope) {
    synchronizeLegacyInventory(ctx, actor.id, before);
  }
  if (actor.shipId && ctx.db.constructionFlightDirty) {
    markShipFlightDirty(ctx, actor.shipId);
  }
  return refill;
}

/** Manual reload: consumes a compatible carried magazine (refilling to capacity) or battery cell
 * (adding the cell's energyAmount, clamped to capacity, matching `useInventoryItem`) after the
 * weapon's reload time; firing is refused meanwhile. Weapons without `reloadMs` cannot reload. */
export function reload(ctx: Context, args: WeaponArgs) {
  const intent = weaponIntent(ctx, args, "reload");
  if (!intent) return;
  const {
    actor,
    item,
    definition: base,
    old,
    energy,
    now,
    id,
    request,
  } = intent;
  const definition = keepsakeShot(
    item.definitionId,
    base,
    old,
    energy,
    undefined,
    true,
  );
  if (!definition.reloadMs) throw new SenderError("This weapon has no reload");
  if (
    !canReloadWeapon(
      item.definitionId,
      energy,
      definition.capacity,
      definition.shotCost,
    )
  )
    throw new SenderError("Weapon is full");
  // Existing live starter players onboarded before #312 receive their one-time starter magazines
  // cleanly on first reload/aim so reloads work immediately without destructive migration.
  ensureStarterAmmo(ctx, actor.id);
  const free = nothingIsLost(ctx, actor.id);
  // Rounds kept by Half Load come first when they fill the gun, or when there is nothing else. A new
  // magazine fills it alone, and then they wait for the next reload.
  const kept = free ? 0 : (old?.kept ?? 0),
    need = definition.capacity - energy;
  const consumed =
    free || kept >= need
      ? undefined
      : consumeCompatibleReloadItem(
          ctx,
          actor,
          item.definitionId,
          id,
          kept > 0,
        );
  const used = consumed ? 0 : Math.min(kept, need);
  const refillSpec = consumed
    ? ammoRefillSpec(consumed.definitionId)
    : undefined;
  const nextEnergy = used
    ? energy + used
    : refillSpec?.supplyKind === "battery" && refillSpec.energyAmount
      ? Math.min(definition.capacity, energy + refillSpec.energyAmount)
      : definition.capacity;
  const paid = !free && !(consumed && isTestCopy(ctx, consumed.id));
  noteReload(ctx, actor.id, item.id, {
    before: energy,
    after: nextEnergy,
    paid: paid ? used || (refillSpec?.energyAmount ?? definition.capacity) : 0,
  });
  interruptMedkit(ctx, actor.id, "reloaded");
  const until = reloadUntil(
    now,
    reloadTimeNow(ctx, actor.id, definition.reloadMs),
  );
  const row = {
    itemId: item.id,
    energy: nextEnergy,
    checkpointMicros: until,
    lastShotMicros: old?.lastShotMicros ?? 0n,
    revision: (old?.revision ?? 0n) + 1n,
    shotSequence: old?.shotSequence ?? 0n,
    lastShotAngle: old?.lastShotAngle ?? 0,
    kept: (old?.kept ?? 0) - used,
  };
  if (old) ctx.db.weaponEnergy.itemId.update(row);
  else ctx.db.weaponEnergy.insert(row);
  writeAction(ctx, actor.id, (action) => ({
    ...action,
    shipId: actor.shipId,
    definitionId: item.definitionId,
    reloadSequence: action.reloadSequence + 1n,
    reloadItemId: item.id,
    reloadUntilMicros: until,
    spinStartMicros: 0n,
    reloadStartMicros: now,
    reloadFromEnergy: energy,
    reloadPaid: paid,
  }));
  receipt(ctx, actor, id, request, now);
}

/** Whether somebody caught in a blast had no way to notice who threw it. */
function throwerHidden(
  ctx: Context,
  thrower: Actor | null | undefined,
  action: CombatActionRow,
  body: { id: string; localX: number; localY: number },
) {
  if (arenaAround(ctx, body.id)) return false;
  if (
    !thrower ||
    thrower.shipId !== action.shipId ||
    ctx.db.evaBody.characterId.find(thrower.id) ||
    (stationDeckOf(ctx, thrower.id) ??
      ctx.db.constructionLocation.characterId.find(thrower.id)?.deckId ??
      "") !== action.deckId
  )
    return true;
  const dx = body.localX - thrower.localX,
    dy = body.localY - thrower.localY,
    d = Math.hypot(dx, dy);
  if (outOfNotice(d, true)) return true;
  const way = resolveShotImpact(ctx, thrower, Math.atan2(dx, dy), d);
  return outOfNotice(
    d,
    // People and drones between them hide nobody.
    ["none", "character", "drone"].includes(way.kind) ||
      way.distanceM >= d - 0.35,
  );
}

/** Resolve a thrown charge whose fuse has run out: every standing body on its deck within the blast
 * radius, not shielded by structure, takes falloff damage (friendly fire on, the thrower included). */
function detonate(ctx: Context, action: CombatActionRow) {
  // The rules the charge was thrown with (X-2 pin), not the item's current state.
  const pin = ctx.db.combatActionPin.characterId.find(action.characterId);
  // Another gun may be loading or spinning up by now, so the pin names what was thrown.
  const thrownId = pin?.definitionId ?? action.definitionId;
  const base = pin
    ? resolveWeaponDefinition(
        registryReader(ctx.db),
        pin.definitionId,
        pin.weaponRevision,
      )
    : LAB_WEAPONS[thrownId];
  const definition =
    base && pin && pin.blastDamage > 0
      ? { ...base, damage: pin.blastDamage }
      : base;
  const thrower = ctx.db.character.id.find(action.characterId);
  writeAction(ctx, action.characterId, (row) => ({ ...row, detonated: true }));
  if (!definition || !(action.blastRadiusM > 0)) return;
  const floor = readStationDeckId(action.deckId);
  if (floor)
    bangAt(
      ctx,
      floor.stationId,
      { deck: floor.deck, x: action.landX, y: action.landY },
      BLAST_CARRIES_M,
    );
  let total = NO_DAMAGE;
  let count = 0;
  for (const body of ctx.db.character.by_ship.filter(action.shipId)) {
    if (++count > 256) break;
    if (!body.connected || isDead(ctx, body.id)) continue;
    const deckId =
      stationDeckOf(ctx, body.id) ??
      ctx.db.constructionLocation.characterId.find(body.id)?.deckId ??
      "";
    if (deckId !== action.deckId) continue;
    const dx = body.localX - action.landX,
      dy = body.localY - action.landY,
      d = Math.hypot(dx, dy);
    const damage = blastDamage(
      definition.damage,
      d,
      action.blastRadiusM,
      definition.blastEdgeFraction ?? 1,
    );
    if (!(damage > 0)) continue;
    // Structure between the blast and the body shields it (the same beam model as a shot).
    if (thrower && d > 0.05) {
      const toward = Math.atan2(dx, dy);
      const hit = resolveShotImpact(
        ctx,
        {
          id: thrower.id,
          shipId: action.shipId,
          localX: action.landX,
          localY: action.landY,
        },
        toward,
        d,
      );
      if (!standsInTheOpen(hit) && hit.distanceM < d - 0.35) continue;
    }
    const blastBallistics = calibreBallisticsForWeapon(thrownId);
    const wounded = damageCharacter(
      ctx,
      body.id,
      damage * (1 - wornFigures(ctx.db, body.id).blast / 100),
      {
        causationId: `blast:${action.characterId}:${action.shotSequence}`,
        actorId: action.characterId,
      },
      {
        armorPenetration: blastBallistics?.characterArmorPenetration,
        strike: {
          angle:
            d > 0.05
              ? Math.atan2(
                  action.landX - body.localX,
                  action.landY - body.localY,
                )
              : undefined,
          space: false,
          hidden:
            body.id !== action.characterId &&
            throwerHidden(ctx, thrower, action, body),
        },
      },
    );
    if (wounded.damage) attackedPerson(ctx, action.characterId, body.id);
    total = merge(total, wounded);
  }
  let struck = false;
  for (const drone of dronesNear(ctx, action)) {
    const dx = drone.x - action.landX,
      dy = drone.y - action.landY,
      d = Math.hypot(dx, dy);
    const damage = blastDamage(
      definition.damage,
      d,
      action.blastRadiusM,
      definition.blastEdgeFraction ?? 1,
    );
    if (!(damage > 0)) continue;
    if (thrower && d > 0.05) {
      const wall = resolveShotImpact(
        ctx,
        {
          id: thrower.id,
          shipId: action.shipId,
          localX: action.landX,
          localY: action.landY,
        },
        Math.atan2(dx, dy),
        d,
      );
      if (!standsInTheOpen(wall) && wall.distanceM < d - 0.35) continue;
    }
    struck = true;
    total = merge(total, {
      ...NO_DAMAGE,
      damage: hitDrone(ctx, {
        droneId: drone.id,
        characterId: action.characterId,
        from: { x: action.landX, y: action.landY },
        damage,
        distanceM: Math.hypot(
          drone.x - action.originX,
          drone.y - action.originY,
        ),
        weaponId: thrownId,
        how: "blast",
      }),
    });
  }
  if (struck) countShot(ctx, action.characterId, 0, true);
  for (const hit of blastGear(
    ctx,
    {
      shipId: action.shipId,
      deckId: action.deckId,
      x: action.landX,
      y: action.landY,
    },
    {
      damage: definition.damage,
      radiusM: action.blastRadiusM,
      edge: definition.blastEdgeFraction ?? 1,
    },
    action.characterId,
    (toward, metres) => {
      if (!thrower) return true;
      const wall = resolveShotImpact(
        ctx,
        {
          id: thrower.id,
          shipId: action.shipId,
          localX: action.landX,
          localY: action.landY,
        },
        toward,
        metres,
      );
      return standsInTheOpen(wall) || wall.distanceM >= metres - 0.35;
    },
  ))
    total = merge(total, hit);
  blastGlass(ctx, {
    shipId: action.shipId,
    deckId: action.deckId,
    x: action.landX,
    y: action.landY,
    radiusM: action.blastRadiusM,
    weaponId: thrownId,
    owner: thrower?.owner,
  });
  // A shaped charge follows its last heading into the first solid face. Resolve
  // after checking cover for people and gear. Never cut station or hull panels.
  if (
    thrownId === "legend-pl4-breakwater" &&
    !floor &&
    thrower &&
    thrower.shipId === action.shipId &&
    !stationDeckOf(ctx, thrower.id) &&
    (ctx.db.constructionLocation.characterId.find(thrower.id)?.deckId ?? "") ===
      action.deckId
  ) {
    const dx = action.landX - action.originX,
      dy = action.landY - action.originY;
    if (dx || dy) {
      const hit = resolveStructureImpact(
        ctx,
        {
          id: thrower.id,
          shipId: action.shipId,
          localX: action.landX,
          localY: action.landY,
        },
        Math.atan2(dx, dy),
        action.blastRadiusM,
        0,
      );
      const damage = blastDamage(
        definition.damage,
        hit.distanceM,
        action.blastRadiusM,
        definition.blastEdgeFraction ?? 1,
      );
      if (damage > 0 && hit.kind === "object") {
        total = merge(
          total,
          applyShotDamage(
            ctx,
            thrower,
            hit,
            damage,
            {
              causationId: "charge:" + action.shotSequence,
              actorId: thrower.id,
            },
            calibreBallisticsForWeapon(thrownId),
          ),
        );
      } else if (
        damage > 0 &&
        (hit.kind === "wall" || hit.kind === "glass") &&
        /^wall-\d+$/.test(hit.targetId)
      ) {
        const deckIndex = actorDeckIndexFromLocation(ctx, action.deckId) ?? 0;
        applyShipVoxelDamage(ctx, action.shipId, {
          deckIndex,
          x: hit.point[0],
          y: hit.point[1],
          z: 1.3,
          radiusM: breaching.radius,
          damage: Math.min(1, damage / breaching.full),
        });
      }
    }
  }
  const impact = ctx.db.combatImpact.characterId.find(action.characterId);
  if (impact && impact.shotSequence === action.shotSequence)
    ctx.db.combatImpact.characterId.update({
      ...impact,
      kind: "blast",
      damage: total.damage,
      targetState: total.targetState,
      targetHp: 0,
      targetMaxHp: 0,
    });
}

export const impactProjection = t.row("CombatImpactStatus", {
  characterId: t.string().primaryKey(),
  itemId: t.string(),
  shotSequence: t.u64(),
  shipId: t.string(),
  x: t.f64(),
  y: t.f64(),
  distanceM: t.f64(),
  kind: t.string(),
  targetId: t.string(),
  damage: t.f64(),
  targetState: t.string(),
  targetHp: t.f64(),
  targetMaxHp: t.f64(),
});
/** The actor's own latest shot end point, only while still aboard the ship it was fired on. */
export function impactView(ctx: ReadContext) {
  const actor = actorFor(ctx);
  if (!actor?.connected) return [];
  const row = ctx.db.combatImpact.characterId.find(actor.id);
  // Aboard: only shots fired on this ship. In EVA: only shots fired in space (world frame).
  const inEva = !!ctx.db.evaBody.characterId.find(actor.id);
  if (!row || row.shipId !== (inEva ? "" : actor.shipId)) return [];
  return [
    {
      characterId: row.characterId,
      itemId: row.itemId,
      shotSequence: row.shotSequence,
      shipId: row.shipId,
      x: row.x,
      y: row.y,
      distanceM: row.distanceM,
      kind: row.kind,
      targetId: row.targetId,
      damage: row.damage,
      targetState: row.targetState,
      targetHp: row.targetHp,
      targetMaxHp: row.targetMaxHp,
    },
  ];
}
/** Effective energy is projected at <=4Hz. Passive recovery never changes action CAS revision.
 * Thrown charges detonate here once their fuse has run out. */
export function stepCombat(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const currentStep = completedWorldSteps(ctx.db);
  for (const aim of ctx.db.combatAim.iter()) {
    const actor = ctx.db.character.id.find(aim.characterId);
    if (
      (aim.active || aim.weaponDrawn) &&
      (!actor ||
        !available(ctx, actor) ||
        isStunned(ctx, aim.characterId, now) ||
        !aimIsFresh(true, aim.updatedMicros, now, aim.updatedStep, currentStep))
    )
      clearAim(ctx, aim.characterId);
  }
  const defs = itemDefinitions(ctx);
  for (const old of ctx.db.weaponEnergy.iter()) {
    if (now - old.checkpointMicros < 250_000n) continue;
    const item = ctx.db.inventoryItem.id.find(old.itemId),
      definition = item && defs.weapon(item);
    if (
      !item ||
      !definition ||
      old.energy >= definition.capacity ||
      !weaponSupportsPassiveRecovery(item.definitionId)
    )
      continue;
    const energy = settledWeaponEnergy(
      item.definitionId,
      old.energy,
      definition.capacity,
      old.checkpointMicros,
      old.lastShotMicros,
      now,
    );
    if (energy !== old.energy)
      ctx.db.weaponEnergy.itemId.update({
        ...old,
        energy,
        checkpointMicros: now,
      });
  }
  // Collect first: detonation writes combat_action rows.
  const due: CombatActionRow[] = [];
  let scanned = 0;
  for (const action of ctx.db.combatAction.iter()) {
    if (++scanned > 4096) break;
    if (
      action.detonateMicros > 0n &&
      !action.detonated &&
      now >= action.detonateMicros
    )
      due.push(action);
  }
  for (const action of due) detonate(ctx, action);
}
