/**
 * Server adapter for handheld weapon damage (2026-09-28).
 *
 * The accepted shot's authoritative end point (`resolveShotImpact`) decides what takes damage:
 * - a character body: health from `character_vitals` (friendly fire is on, owner decision
 *   2026-09-28, so crewmates are hit like anyone else). At zero health the character dies: control
 *   is released like a disconnect and walking, aiming, firing, piloting and interacting are
 *   refused until the tick respawns them (`./character-death`, `RESPAWN_MICROS`). Inventory is
 *   never dropped.
 * - a placed prefab component (`mount:<id>`) on the shooter's ship, including the shooter's own:
 *   catalogue hp minus the flat per-hit armour. The catalogue damage state sets its performance;
 *   components with flight fittings (engines, RCS nozzles, the flight computer) lose availability
 *   through the server IFCS damage producer, so the ship recompiles on the flight-dirty path.
 *   Generator damage changes the finite S4-2 power solve; it never permanently damages other fittings.
 * Structure hits (walls, hull, glass, hatches) are recorded on the impact row only: prefab ships
 * have no pressure/breach model, and per-tile hull hp is deferred.
 */
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { headMarkOf, headMatches } from "./construction-instance-head";
import { shipPart, updatePart } from "./ship-parts-kept";
import { weaponPassesOver } from "./developer-safety";
import { stationDeckOf, stationStructureOf } from "./station-visit";
import { stationDeckElevation } from "@sidereal/sim/station-structure";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { SenderError, t } from "spacetimedb/server";
import { investigate } from "./station-witness";
import { stationPlaceOf } from "./station-visit";
import type world from "./index";
import {
  sharedShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  evaSuitCheck,
  isNightGoggles,
  isVisoredHelmet,
} from "@sidereal/content/crew-wardrobe";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { shipToWorld, type EvaShipModel } from "@sidereal/sim/eva";
import { vitalLoss } from "@sidereal/sim/ship-fight";
import { GUN_PLATFORM } from "@sidereal/sim/gun-platform";
import { EVA_SUIT_RESOURCES, evaExposureKind } from "@sidereal/sim/eva-suit";
import { isBreathablePressure } from "@sidereal/sim/compartment-pressure";
import { characterInteriorExposure, isAirUnsafe } from "./compartment-pressure";
import { stepRescueSuits, wearsRescueSuit } from "./rescue-suit";
import { parseFactoryMachineBeamId } from "@sidereal/sim/factory-line-designs";
import { damageFactoryMachineByShot } from "./factory-lines";
import {
  availabilityLoss,
  catalogDamageStates,
  characterArmorMitigation,
  characterBeamTarget,
  componentDamageState,
  componentHitDamage,
  freshVitals,
  hitCharacter,
  mitigateCharacterDamage,
  settledVitals,
  MAX_CHARACTER_ARMOR_MITIGATION,
  REGEN_PER_SECOND,
  conditionOf,
  type CharacterTarget,
} from "@sidereal/sim/combat-damage";
import { beamDirection } from "@sidereal/sim/prefab-beam";
import { queueFlightDamage } from "./construction-flight-availability";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { noteSafetyChecked, safetyCheckDue, wakeShipPower } from "./ship-rest";
import { releaseForDeath, vitalsOf } from "./character-death";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { guardianOf } from "./cover";
import {
  SHIELD_PATIENT,
  bracedUntil,
  cueUntil,
  effectsOf,
  hasTalent,
  stopDose,
} from "./ability-state";
import { justStood, standsAgain } from "./last-stand";
import { forgetNumb, keepsForLater } from "./numb";
import { noteFoes } from "./placed-gear";
import { settleShipLoss } from "./ship-lost";
import { wornFigures } from "./item-gear";
import { figuresNow, noRecoveryUntil } from "./substances";
import { recordLifecycleEvent, type LifecycleCause } from "./lifecycle";
import { spawnShipWreckSalvage } from "./salvage";
import { shedPart } from "./scrap";
import { raiseShield, shieldDamage } from "./item-effects";
import { takeStrike } from "./first-shot";
import type { Strike } from "@sidereal/sim/first-shot";

import { bodyInStance } from "./crew-stance";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { guestSight } from "./visitor-ship";
import { isShipCrew } from "./ship-crew-access";
import { activeCharacterFor } from "./active-character";
import { isQuantumTankPart } from "@sidereal/content/jump-parts";
import { interruptJumpDriveOnHit, spillQuantumFuel } from "./gate-hold";
import { leastHealth } from "./own-station";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { noteShipHit } from "./ship-wounds";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Stored condition (a hit or respawn commits it in the same transaction); enforcement reads this.
 * Rows stored as "downed" before death existed count as dead. */
export function isDead(ctx: Pick<ReadContext, "db">, characterId: string) {
  const state = ctx.db.characterVitals.characterId.find(characterId)?.state;
  return !!state && conditionOf(state) === "dead";
}

/** Reducer guard: the sender's active character must be alive to act in the world. */
export function requireAlive(ctx: Pick<ReadContext, "db" | "sender">) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (actor && isDead(ctx, actor.id)) throw new SenderError("You are dead");
}

/** Further from the line of a shot than this nobody is hit, not even in the middle of a vault. */
const BESIDE_SHOT_M = 5;
/** Characters a beam fired by `actor` can hit: same ship, same deck, standing on it. */
export function characterTargets(
  ctx: Context,
  actor: { id: string; shipId: string },
  /** Leaves out who is far beside it, before anything else is read of them. */
  beam?: { from: readonly [number, number]; angle: number; reachM: number },
): CharacterTarget[] {
  if (!actor.shipId) return [];
  const [dx, dy] = beam ? beamDirection(beam.angle) : [0, 0];
  const beside = (body: { localX: number; localY: number }) => {
    if (!beam) return false;
    const x = body.localX - beam.from[0],
      y = body.localY - beam.from[1],
      along = x * dx + y * dy;
    return (
      along < -BESIDE_SHOT_M ||
      along > beam.reachM + BESIDE_SHOT_M ||
      Math.abs(x * dy - y * dx) > BESIDE_SHOT_M
    );
  };
  const own = ctx.db.constructionLocation.characterId.find(actor.id);
  const stationDeck = stationDeckOf(ctx, actor.id);
  const visit = stationDeck
    ? ctx.db.stationVisit.characterId.find(actor.id)
    : undefined;
  const station = visit ? stationStructureOf(ctx, visit.stationId) : undefined;
  const deckElevationM =
    station && visit
      ? stationDeckElevation(station.plan, visit.deck)
      : undefined;
  // On a station somebody may stand on a platform or lower stair of the same deck.
  const feet = (id: string) =>
    stationDeck ? (ctx.db.stationVisit.characterId.find(id)?.z ?? 0) : 0;
  const from = feet(actor.id);
  const targets: CharacterTarget[] = [];
  let count = 0;
  for (const other of ctx.db.character.by_ship.filter(actor.shipId)) {
    if (++count > 256) break;
    if (other.id === actor.id || !other.connected || beside(other)) continue;
    if (isDead(ctx, other.id)) continue; // a dead body lies below the beam
    if (ctx.db.evaBody.characterId.find(other.id)) continue; // outside the hull
    if (stationDeckOf(ctx, other.id) !== stationDeck) continue;
    const location = ctx.db.constructionLocation.characterId.find(other.id);
    if (
      !!own !== !!location ||
      (own &&
        location &&
        (own.instanceId !== location.instanceId ||
          own.deckId !== location.deckId))
    )
      continue;
    const { x, y, topM } = bodyInStance(
      ctx.db,
      other,
      ctx.timestamp.microsSinceUnixEpoch,
    );
    targets.push(
      characterBeamTarget(
        other.id,
        x,
        y,
        topM,
        feet(other.id),
        from,
        deckElevationM,
      ),
    );
  }
  return targets;
}

export interface AppliedDamage {
  damage: number;
  targetState: string;
  targetHp: number;
  targetMaxHp: number;
}
const NO_DAMAGE: AppliedDamage = {
  damage: 0,
  targetState: "",
  targetHp: 0,
  targetMaxHp: 0,
};

export interface DamageCharacterOptions {
  /** Bypass equipped combat armor mitigation (e.g. vacuum/hypoxia environmental exposure). */
  bypassArmor?: boolean;
  /** Fraction `[0, 1]` of equipped character armour mitigation pierced by this calibre. */
  armorPenetration?: number;
  /** It waited already (Numb) and lands now. */
  waited?: boolean;
  /** A hit by somebody: from where, and whether they could be noticed. */
  strike?: Strike;
}

export interface ShotBallistics {
  /** Fraction `[0, 1]` of equipped character armour mitigation pierced by this calibre. */
  characterArmorPenetration?: number;
  /** Multiplier on flat ship-component armour (default `1`). */
  componentArmorMultiplier?: number;
}

const MAX_EQUIPPED_ARMOR_SCAN = 256;

function equippedArmorMitigationFor(
  ctx: Pick<Context, "db">,
  characterId: string,
): number {
  if (!ctx.db.inventoryItem?.by_character) return 0;
  const equipped: { definitionId: string; equipmentSlot: string }[] = [];
  let count = 0;
  for (const item of ctx.db.inventoryItem.by_character.filter(characterId)) {
    if (++count > MAX_EQUIPPED_ARMOR_SCAN) break;
    if (item.equipmentSlot && item.equipmentSlot.length > 0) {
      equipped.push({
        definitionId: item.definitionId,
        equipmentSlot: item.equipmentSlot,
      });
    }
  }
  if (equipped.length === 0) return 0;
  return characterArmorMitigation(
    equipped,
    wornFigures(ctx.db, characterId).armour / 100,
  ).mitigation;
}

export function damageCharacter(
  ctx: Context,
  characterId: string,
  damage: number,
  cause?: LifecycleCause,
  options?: DamageCharacterOptions,
): AppliedDamage {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    damage > 0 &&
    cause &&
    !options?.bypassArmor &&
    weaponPassesOver(ctx, characterId)
  )
    return NO_DAMAGE;
  const row = ctx.db.characterVitals.characterId.find(characterId);
  const exposed = evaExposureFor(ctx, characterId) !== "none";
  const baseVitals = row
    ? exposed
      ? { ...vitalsOf(row), lastDamageMicros: now, checkpointMicros: now }
      : vitalsOf(row)
    : freshVitals(now);
  // Unattributed EVA collision impacts (`eva.ts:applyImpact`) omit `cause` while the character
  // has an active `evaBody`; keep them unmitigated so hull-impact damage stays coupled to suit
  // seal degradation. Combat hits (including EVA gunfire) always supply a `cause`.
  const implicitEvaImpactBypass =
    options?.bypassArmor === undefined &&
    cause === undefined &&
    !!ctx.db.evaBody?.characterId.find(characterId);
  const bypassArmor = options?.bypassArmor ?? implicitEvaImpactBypass;
  // Bad air is not a hit.
  const hit = !bypassArmor || !!cause?.actorId;
  if (hit && damage > 0 && justStood(ctx.db, characterId, now))
    return NO_DAMAGE;
  const mitigation =
    !bypassArmor && damage > 0
      ? bracedUntil(ctx.db, characterId, now) ||
        cueUntil(ctx.db, characterId, SHIELD_PATIENT, now)
        ? MAX_CHARACTER_ARMOR_MITIGATION
        : equippedArmorMitigationFor(ctx, characterId)
      : 0;
  const armorPenetration =
    !bypassArmor && options?.armorPenetration !== undefined
      ? options.armorPenetration
      : 0;
  // A shield stands in front of the armour, so it is worth the same to everybody.
  const passed = bypassArmor ? damage : shieldDamage(ctx, characterId, damage);
  const weakened =
    passed > 0
      ? mitigateCharacterDamage(passed, mitigation, armorPenetration)
      : passed;
  const landed = bypassArmor
    ? weakened
    : takeStrike(ctx, characterId, {
        damage: weakened,
        health: settledVitals(baseVitals, now).health,
        lastHurtMicros: row?.lastDamageMicros ?? 0n,
        byPerson: !!cause?.actorId && cause.actorId !== characterId,
        strike: options?.strike,
      });
  // Cover Me: a share of what is left after armour lands on the guardian, and is never passed on.
  const guardian =
      cause && !bypassArmor && landed > 0
        ? guardianOf(ctx, characterId)
        : undefined,
    covered =
      guardian && !weaponPassesOver(ctx, guardian)
        ? landed * ABILITY_RULES.coverShare
        : 0;
  if (covered)
    damageCharacter(ctx, guardian!, covered, cause, { bypassArmor: true });
  const effectiveDamage = landed - covered;
  if (cause?.actorId) noteFoes(ctx, characterId, cause.actorId);
  if (
    !options?.waited &&
    conditionOf(baseVitals.state) !== "dead" &&
    keepsForLater(ctx, characterId, effectiveDamage, cause)
  ) {
    const waits = {
      hitSequence: 0n,
      lastHitDamage: 0,
      ...row,
      characterId,
      ...settledVitals(baseVitals, now),
      lastDamageMicros: now,
      checkpointMicros: now,
    };
    if (row) ctx.db.characterVitals.characterId.update(waits);
    else ctx.db.characterVitals.insert(waits);
    stopDose(ctx.db, characterId);
    return { ...NO_DAMAGE, damage: effectiveDamage };
  }
  const struck = hitCharacter(baseVitals, effectiveDamage, now),
    result = standsAgain(ctx, characterId, struck, {
      now,
      hit,
    });
  const next = {
    characterId,
    ...result.vitals,
    hitSequence: (row?.hitSequence ?? 0n) + (result.applied > 0 ? 1n : 0n),
    lastHitDamage:
      result.applied > 0 ? result.applied : (row?.lastHitDamage ?? 0),
  };
  if (row) ctx.db.characterVitals.characterId.update(next);
  else ctx.db.characterVitals.insert(next);
  if (result.killed && ctx.db.witnessReport) {
    const place = stationPlaceOf(ctx, characterId);
    if (place) investigate(ctx, place.stationId, place.station, place, "trace");
  }
  // Damage that waited is no new hit.
  if (result.applied > 0 && !options?.waited) stopDose(ctx.db, characterId);
  // One lifecycle event per applied hit: the killing hit is the death.
  if (result.applied > 0)
    recordLifecycleEvent(
      ctx,
      {
        objectId: characterId,
        objectKind: "character",
        frameId: ctx.db.character.id.find(characterId)?.shipId,
      },
      result.killed ? "combat.death" : "combat.after_damage",
      cause ?? { causationId: "damage:" + characterId },
      {
        damage: result.applied,
        rawDamage: damage,
        mitigation,
        ...(armorPenetration > 0 ? { armorPenetration } : {}),
        health: result.vitals.health,
      },
    );
  if (result.killed) {
    forgetNumb(ctx, characterId);
    releaseForDeath(ctx, characterId);
    const shipId = ctx.db.character.id.find(characterId)?.shipId;
    // The last one who could have saved a ship without power.
    if (shipId)
      settleShipLoss(ctx, shipId, { causationId: "crew-lost:" + shipId });
  } else if (result.applied > 0 && !bypassArmor)
    raiseShield(
      ctx,
      characterId,
      result.vitals.health,
      result.vitals.maxHealth,
    );
  return {
    damage: result.applied,
    targetState: result.killed ? "dead" : "",
    targetHp: 0,
    targetMaxHp: 0,
  };
}

type PrefabBinding = {
  doc: ShipPrefabDocumentV1;
  catalog: string;
};
const bindings = new Map<
  string,
  {
    source: string;
    blueprintId?: string;
    blueprintSha256?: string;
    partsMark?: bigint;
    binding: PrefabBinding | null;
  }
>();
/** Parsed prefab binding of a construction instance, cached per instance revision. */
export function prefabBindingOf(instance: {
  id: string;
  revision: bigint;
  documentJson: string;
  blueprintId?: string;
  blueprintSha256?: string;
}): PrefabBinding | undefined {
  const key = instance.id + ":" + instance.revision;
  const cached = bindings.get(key);
  if (cached) {
    if (headMatches(cached, instance)) return cached.binding ?? undefined;
    if (cached.source === instance.documentJson) {
      cached.partsMark = headMarkOf(instance);
      return cached.binding ?? undefined;
    }
  }
  const source = instance.documentJson;
  if (bindings.size >= 512) bindings.clear();
  const entry = {
    source,
    blueprintId: instance.blueprintId,
    blueprintSha256: instance.blueprintSha256,
    partsMark: headMarkOf(instance),
    binding: parseBinding(source) ?? null,
  };
  bindings.set(key, entry);
  return entry.binding ?? undefined;
}
function parseBinding(documentJson: string): PrefabBinding | undefined {
  try {
    const binding = (
      JSON.parse(documentJson) as {
        prefab?: { document?: unknown; catalog?: unknown };
      }
    ).prefab;
    if (!binding || typeof binding.catalog !== "string") return;
    return {
      doc: sharedShipPrefab(binding.document, binding.catalog),
      catalog: binding.catalog,
    };
  } catch {
    return;
  }
}

const criticalMountsCache = new WeakMap<
  PrefabBinding["doc"],
  readonly PrefabBinding["doc"]["mounts"][number][]
>();

function resolvePrefabBinding(
  db: Pick<ReadContext, "db">["db"],
  shipId: string,
): PrefabBinding | undefined {
  const fast = db.constructionInstance
    ? shipPrefabBinding(db, shipId)
    : undefined;
  if (fast) return { doc: fast.doc, catalog: fast.catalog.revision };
  const instance = db.constructionInstance?.id.find(shipId);
  return instance ? prefabBindingOf(instance) : undefined;
}

/**
 * Determine whether a prefab ship has suffered catastrophic destruction:
 * all reactor mounts destroyed (or, for reactorless craft, all damageable mounts destroyed).
 */
export function isShipDestroyed(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  binding?: PrefabBinding,
): boolean {
  const resolved = binding ?? resolvePrefabBinding(ctx.db, shipId);
  if (!resolved) return false;

  let criticalMounts = criticalMountsCache.get(resolved.doc);
  if (!criticalMounts) {
    const damageableMounts = resolved.doc.mounts.filter((m) => {
      const def = prefabComponentDefinition(m.component, resolved.catalog);
      return !!def && def.integrity.hp > 0;
    });
    const reactorMounts = damageableMounts.filter((m) => {
      const def = prefabComponentDefinition(m.component, resolved.catalog);
      return def?.kind === "reactor" || m.component.startsWith("reactor.");
    });
    criticalMounts =
      reactorMounts.length > 0 ? reactorMounts : damageableMounts;
    criticalMountsCache.set(resolved.doc, criticalMounts);
  }
  if (criticalMounts.length === 0) return false;

  return criticalMounts.every((m) => {
    const dmg = ctx.db.shipComponentDamage?.id.find(`${shipId}|mount:${m.id}`);
    return !!dmg && (dmg.state === "destroyed" || dmg.hp <= 0);
  });
}

/** Remaining component integrity as a whole percentage: 0 once the ship is
 * disabled, never 100 with damage, -1 when nothing aboard can be damaged.
 * Structure voxels have no ship total, so they are not part of it. */
export function shipHullPercent(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
): number {
  const binding = resolvePrefabBinding(ctx.db, shipId);
  if (!binding) return -1;
  let hp = 0,
    total = 0;
  // Every hit on a gun platform goes on to its reactor, and nothing else ends it.
  const core = !!ctx.db.defensePlatform?.shipId.find(shipId);
  for (const mount of binding.doc.mounts) {
    if (core && !mount.component.startsWith("reactor.")) continue;
    const pristine =
      prefabComponentDefinition(mount.component, binding.catalog)?.integrity
        .hp ?? 0;
    if (pristine <= 0) continue;
    const row = ctx.db.shipComponentDamage.id.find(
      `${shipId}|mount:${mount.id}`,
    );
    const max = row?.maxHp ?? pristine;
    total += max;
    hp += Math.max(0, Math.min(max, row?.hp ?? max));
  }
  if (!total) return -1;
  if (hp >= total) return 100;
  if (hp <= 0 || isShipDestroyed(ctx, shipId, binding)) return 0;
  return Math.max(1, Math.min(99, Math.round((100 * hp) / total)));
}

/** Beside the widest place of the hull. In the middle of a large ship nobody could reach it. */
const LOOT_GAP_M = 3;
function besideHull({ hull }: EvaShipModel): [number, number] {
  let side: readonly number[] = [0, 0];
  for (const { outline } of hull)
    for (const corner of outline.outer) if (corner[0] > side[0]!) side = corner;
  return [side[0]! + LOOT_GAP_M, side[1]!];
}

/**
 * Authoritative ship-destruction hook (matching `releaseForDeath` -> `spawnCorpseSalvage`):
 * idempotently spawns a space salvage wreck at the ship's current motion coordinates,
 * transferring unowned ship cargo while preserving item UUIDs. Safe in minimal fixtures.
 */
export function handleShipDestruction(
  ctx: Context,
  shipId: string,
  cause: LifecycleCause = { causationId: "ship-destroyed:" + shipId },
  lootTableJson?: string,
  lootLevel?: number,
  parts?: readonly string[],
) {
  if (
    !shipId ||
    !ctx.db.salvageContainer ||
    !ctx.db.inventoryContainer ||
    typeof ctx.newUuidV4 !== "function"
  )
    return undefined;

  const motion = shipMotionOf(ctx.db, shipId);
  const ship = ctx.db.ship?.id.find(shipId);
  const systemId = motion?.systemId ?? "";
  const x = motion?.x ?? ship?.x;
  const y = motion?.y ?? ship?.y;
  if (
    !systemId ||
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    return undefined;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  let alreadyActive = false;
  if (ctx.db.salvageContainer.by_system) {
    for (const existing of ctx.db.salvageContainer.by_system.filter(systemId)) {
      if (
        existing.kind === "ship_wreck" &&
        existing.sourceId === shipId &&
        existing.expiresMicros > now
      ) {
        alreadyActive = true;
        break;
      }
    }
  }

  const eva = shipPrefabBinding(ctx.db, shipId)?.eva;
  const [lootX, lootY] = eva
    ? shipToWorld(
        { vx: 0, vy: 0, omega: 0, heading: 0, ...motion, x, y },
        besideHull(eva),
      )
    : [x, y];
  const wreck = spawnShipWreckSalvage(
    ctx,
    shipId,
    systemId,
    lootX,
    lootY,
    lootTableJson,
    cause,
    lootLevel,
    parts,
  );

  if (!alreadyActive && ctx.db.objectLifecycle) {
    recordLifecycleEvent(
      ctx,
      {
        objectId: shipId,
        objectKind: "ship",
        frameId: systemId,
        ownerId: ship?.owner ? ship.owner.toHexString() : "",
      },
      "object.destroyed",
      cause,
      { wreckId: wreck.id, x, y, systemId },
    );
  }

  return wreck;
}

/** How the cause of the damage to a part begins that was stripped to mend another one. */
export const STRIPPED = "strip:";
/** Damage a placed component (`mount:<id>`) of the prefab ship `shipId`. */
const WHOLE_HIT = { share: 1, vitalS: 0 };
export function damageComponent(
  ctx: Context,
  shipId: string,
  objectId: string,
  damage: number,
  disclose: boolean,
  cause: LifecycleCause = { causationId: "damage:" + shipId },
  armorMultiplier = 1,
  /** What of it counts, and how long a part lasts at least that the ship cannot do without (s). */
  { share, vitalS } = WHOLE_HIT,
  wreck?: { scrap: boolean },
): AppliedDamage {
  if (!objectId.startsWith("mount:")) return NO_DAMAGE;
  const instance = ctx.db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  const mount = binding?.doc.mounts.find(
    (m) => m.id === objectId.slice("mount:".length),
  );
  const definition =
    mount && prefabComponentDefinition(mount.component, binding!.catalog);
  if (!binding || !mount || !definition) return NO_DAMAGE;
  // A salvage hit must not consume an inventory item left in a fitted socket.
  if (
    wreck &&
    ctx.db.shipMountSlot?.key?.find(mountSlotKey(shipId, mount.id))
      ?.socketedItemId
  )
    return NO_DAMAGE;
  const id = shipId + "|" + objectId;
  const row = ctx.db.shipComponentDamage.id.find(id);
  const maxHp = row?.maxHp ?? definition.integrity.hp;
  const before = row?.hp ?? maxHp;
  const platform = !!ctx.db.defensePlatform?.shipId.find(shipId);
  const wanted = Math.min(
    Math.max(
      0,
      before - leastHealth(ctx.db, shipId, { id: mount.component, hp: maxHp }),
    ),
    componentHitDamage(damage, definition.integrity.armor, armorMultiplier) *
      (platform ? GUN_PLATFORM.damageShare : share),
  );
  const { loss, usedS } = vitalS
    ? vitalLoss(
        wanted,
        maxHp,
        Number(row?.vitalMicros ?? 0n) / 1e6,
        Number(ctx.timestamp.microsSinceUnixEpoch) / 1e6,
        vitalS,
      )
    : { loss: wanted, usedS: 0 };
  // What is left of a part after the last hit is nothing, not a trace.
  const hp = before - loss < 1e-6 ? 0 : before - loss;
  const applied = before - hp;
  const state = componentDamageState(
    hp,
    maxHp,
    catalogDamageStates(binding.catalog),
  );
  if (applied > 0) {
    // Nobody can come back to a computer's warship: it is lost once, not with every hit on its wreck.
    const wreckAlready =
      !!wreck || (platform && isShipDestroyed(ctx, shipId, binding));
    if (!wreck) ctx.db.shipTow?.shipId.delete(shipId);
    // Wear is no hit: a pushed reactor may fill the jump drive.
    if (
      !wreck &&
      armorMultiplier > 0 &&
      (definition.kind === "reactor" ||
        definition.kind === "warp-drive" ||
        mount.component.startsWith("reactor.") ||
        mount.component.startsWith("warp-drive."))
    ) {
      interruptJumpDriveOnHit(
        ctx,
        shipId,
        definition.kind === "warp-drive" ||
          mount.component.startsWith("warp-drive.")
          ? "drive_hit"
          : "reactor_hit",
      );
    }
    if (
      !wreck &&
      state.state === "destroyed" &&
      isQuantumTankPart(mount.component)
    )
      spillQuantumFuel(ctx, shipId);
    // Old zero-health rows stay repairable. Only new exterior losses
    // leave a socket that requires a complete replacement.
    const exterior = mount.attach === "top" || mount.attach === "face";
    const detached = hp === 0 && exterior;
    const next = {
      id,
      shipId,
      objectId,
      componentId: mount.component,
      catalog: binding.catalog,
      hp,
      maxHp,
      state: detached ? "detached" : state.state,
      performance: state.performance,
      revision: (row?.revision ?? 0n) + 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      vitalMicros: vitalS
        ? BigInt(Math.round(usedS * 1e6))
        : (row?.vitalMicros ?? 0n),
    };
    if (row) ctx.db.shipComponentDamage.id.update(next);
    else ctx.db.shipComponentDamage.insert(next);
    if (exterior) noteShipHit(ctx, shipId);
    if (detached) {
      const slot = ctx.db.shipMountSlot?.key?.find(
        mountSlotKey(shipId, mount.id),
      );
      if (slot?.socketedItemId) {
        // A fitted item has no container membership. Its frame stays put.
        ctx.db.inventoryItem.id.delete(slot.socketedItemId);
        ctx.db.inventoryItemPin?.itemId.delete(slot.socketedItemId);
        ctx.db.shipMountSlot.key.update({
          ...slot,
          socketedItemId: "",
          componentDefinitionId: "",
          revision: slot.revision + 1n,
        });
      }
    }
    wakeShipPower(ctx.db, shipId);
    recordLifecycleEvent(
      ctx,
      {
        objectId: id,
        objectKind: "component",
        definitionRef: binding.catalog + "/" + mount.component,
        frameId: shipId,
        ownerId: shipId,
      },
      "combat.after_damage",
      cause,
      {
        damage: applied,
        hp,
        maxHp,
        state: next.state,
        previousState: row?.state ?? "pristine",
      },
    );
    // S4-1: the compiled systems budget follows the damage state.
    if (state.performance !== (row?.performance ?? 1)) {
      markShipSystemsDirty(ctx, shipId, "damage");
      // Tank and generator damage change actuator supply (prefab-flight-supply): recompile flight.
      markShipFlightDirty(ctx, shipId);
    }
    const lost = state.state === "destroyed" && row?.state !== "destroyed";
    // A part that was stripped for another has nothing left to lose into space (#1465).
    const parts =
      lost &&
      (!wreck || wreck.scrap) &&
      !cause.causationId.startsWith(STRIPPED) &&
      shipPrefabBinding(ctx.db, shipId);
    if (parts) shedPart(ctx, shipId, parts, objectId, mount.component);
    // A repaired and destroyed ship meets the repeat limits of the experience.
    if (!wreckAlready) settleShipLoss(ctx, shipId, cause);
  }
  return {
    damage: applied,
    // Only the ship's owner learns its systems' state (passengers see the damage dealt).
    targetState: disclose ? state.state : "",
    targetHp: disclose ? hp : 0,
    targetMaxHp: disclose ? maxHp : 0,
  };
}

/** Use that costs a part some of its full health. Armour does not help, and nobody attacked. */
export function wearComponent(
  ctx: Context,
  shipId: string,
  objectId: string,
  share: number,
) {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  const mount = binding?.doc.mounts.find((m) => "mount:" + m.id === objectId);
  const hp =
    mount &&
    prefabComponentDefinition(mount.component, binding!.catalog)?.integrity.hp;
  if (hp)
    damageComponent(
      ctx,
      shipId,
      objectId,
      hp * share,
      false,
      { causationId: "wear:" + shipId },
      0,
    );
}

/** Apply an accepted shot's damage to whatever the authoritative beam stopped at. */
export function applyShotDamage(
  ctx: Context,
  actor: {
    id: string;
    shipId: string;
    owner: { isEqual(o: unknown): boolean };
  },
  hit: { kind: string; targetId: string },
  damage: number,
  cause: LifecycleCause = {
    causationId: "shot:" + actor.id,
    actorId: actor.id,
  },
  ballistics?: ShotBallistics,
  strike?: Strike,
): AppliedDamage {
  if (!(damage > 0)) return NO_DAMAGE;
  if (hit.kind === "character")
    return damageCharacter(ctx, hit.targetId, damage, cause, {
      armorPenetration: ballistics?.characterArmorPenetration,
      strike,
    });
  if (hit.kind === "object") {
    const machine = parseFactoryMachineBeamId(hit.targetId);
    if (machine)
      return damageFactoryMachineByShot(
        ctx,
        machine.lineId,
        machine.machineId,
        damage,
        cause,
      );
    const ship = ctx.db.ship.id.find(actor.shipId);
    return damageComponent(
      ctx,
      actor.shipId,
      hit.targetId,
      damage,
      !!ship && actor.owner.isEqual(ship.owner),
      cause,
      ballistics?.componentArmorMultiplier ?? 1,
    );
  }
  return NO_DAMAGE;
}

export function suitExposureFor(ctx: Pick<Context, "db">, characterId: string) {
  const equipped: { slot: string; id: string }[] = [];
  if (ctx.db.inventoryItem?.by_character) {
    for (const item of ctx.db.inventoryItem.by_character.filter(characterId))
      if (item.equipmentSlot)
        equipped.push({ slot: item.equipmentSlot, id: item.definitionId });
  }
  const suitReady = evaSuitCheck(equipped).ready;
  const suit = ctx.db.evaSuit?.characterId.find(characterId);
  return evaExposureKind({
    suitReady,
    helmetSealed: suit?.helmetSealed ?? true,
    sealIntegrity: suit?.sealIntegrity ?? 1,
    oxygenLitres: suit?.oxygenLitres ?? EVA_SUIT_RESOURCES.maxOxygenLitres,
    powerJ: suit?.powerJ ?? EVA_SUIT_RESOURCES.maxPowerJ,
  });
}

/**
 * Close an open visor (owner 2026-12-22: "yes, snap the visor shut when the air goes"). Only a worn
 * helmet that has one; it helps even without a sealed body or a pack. It stays shut until the player
 * opens it. The suit revision does not change, so a seal request on its way still fits, and the
 * owner's client can tell this from its own command.
 */
export function closeVisor(ctx: Context, characterId: string) {
  const suit = ctx.db.evaSuit.characterId.find(characterId);
  if (!suit || suit.helmetSealed || !wearsVisor(ctx, characterId)) return;
  ctx.db.evaSuit.characterId.update({ ...suit, helmetSealed: true });
}

/** A helmet with a visor is on the head. */
export const wearsVisor = (ctx: Pick<Context, "db">, characterId: string) =>
  onTheHead(ctx, characterId, isVisoredHelmet);
export const wearsNightGoggles = (
  ctx: Pick<Context, "db">,
  characterId: string,
) => onTheHead(ctx, characterId, isNightGoggles);
function onTheHead(
  ctx: Pick<Context, "db">,
  characterId: string,
  kind: (definitionId: string) => boolean,
) {
  for (const item of ctx.db.inventoryItem?.by_character.filter(characterId) ??
    [])
    if (item.equipmentSlot === "helmet" && kind(item.definitionId)) return true;
  return false;
}

function interiorExposureFor(ctx: Pick<Context, "db">, characterId: string) {
  const interior = characterInteriorExposure(ctx, characterId);
  if (interior === "none" || wearsRescueSuit(ctx, characterId))
    return "none" as const;
  const suitExposure = suitExposureFor(ctx, characterId);
  if (suitExposure === "none") return "none" as const;
  if (interior === "hypoxia") return "hypoxia" as const;
  return suitExposure;
}

function evaExposureFor(ctx: Pick<Context, "db">, characterId: string) {
  const body = ctx.db.evaBody?.characterId.find(characterId);
  if (body)
    return body.phase === "bay"
      ? ("none" as const)
      : suitExposureFor(ctx, characterId);
  return interiorExposureFor(ctx, characterId);
}

/**
 * Scheduled step: settle regeneration at most 4 Hz per character (skipping exposed EVA bodies),
 * apply bounded 4 Hz vacuum/hypoxia exposure damage to EVA bodies, and push component
 * performance to flight fittings through the server damage producer. Respawn is `stepRespawns`.
 */
export function stepDamage(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let count = 0;
  for (const row of ctx.db.characterVitals.iter()) {
    if (++count > 4096) break;
    if (conditionOf(row.state) === "dead" || row.health >= row.maxHealth)
      continue;
    if (evaExposureFor(ctx, row.characterId) !== "none") continue;
    if (now - row.checkpointMicros < 250_000n) continue;
    // Hit a moment ago: nothing returns yet, whatever they wear.
    const vitals = vitalsOf(row);
    if (settledVitals(vitals, now) === vitals) continue;
    // One write for the whole comedown: health starts to return after it.
    const until = noRecoveryUntil(ctx, row.characterId);
    if (until !== undefined && until > now) {
      ctx.db.characterVitals.characterId.update({
        ...row,
        checkpointMicros: until,
      });
      continue;
    }
    const settled = settledVitals(
      vitals,
      now,
      REGEN_PER_SECOND * (1 + figuresNow(ctx, row.characterId).recovery / 100),
    );
    if (
      settled.health !== row.health ||
      settled.checkpointMicros !== row.checkpointMicros
    )
      ctx.db.characterVitals.characterId.update({ ...row, ...settled });
  }
  stepRescueSuits(ctx);
  // One clock follows a character through an airlock, even when the
  // exposure changes kind. Zero means safe. Otherwise this is the next
  // damage deadline, including a single breath reserve on initial exposure.
  const step = EVA_SUIT_RESOURCES.exposureStepMicros;
  const exposed = new Set<string>();
  function applyExposure(
    characterId: string,
    owner: Context["sender"],
    outside: boolean,
  ) {
    if (isDead(ctx, characterId) || !isAirUnsafe(ctx, characterId)) return;
    // Before the exposure is read, so that a full suit never starts the breath reserve.
    closeVisor(ctx, characterId);
    const exposure = outside
      ? suitExposureFor(ctx, characterId)
      : interiorExposureFor(ctx, characterId);
    if (exposure === "none") return;
    exposed.add(characterId);
    const suit = ctx.db.evaSuit.characterId.find(characterId);
    const due = suit?.lastExposureMicros ?? 0n;
    if (due > now) return;
    const lastExposureMicros =
      now +
      (due === 0n
        ? EVA_SUIT_RESOURCES.breathReserveMicros +
          BigInt(effectsOf(ctx.db, characterId).breathMs) * 1000n
        : step);
    if (suit)
      ctx.db.evaSuit.characterId.update({ ...suit, lastExposureMicros });
    else
      ctx.db.evaSuit.insert({
        characterId,
        owner,
        mode: "hold",
        facing: 0,
        facingActive: false,
        omega: 0,
        massKg: 110,
        oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres,
        powerJ: EVA_SUIT_RESOURCES.maxPowerJ,
        propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
        helmetSealed: true,
        sealIntegrity: 1,
        maglockRequested: true,
        lastExposureMicros,
        nightVision: false,
        lamp: false,
        revision: 0n,
      });
    if (due === 0n) return;
    const rate =
      exposure === "vacuum"
        ? EVA_SUIT_RESOURCES.vacuumDamagePerSec
        : EVA_SUIT_RESOURCES.hypoxiaDamagePerSec;
    damageCharacter(
      ctx,
      characterId,
      (rate * Number(step)) / 1e6,
      {
        causationId: `${outside ? "eva" : "interior"}-exposure:${exposure}:${characterId}@${now}`,
      },
      { bypassArmor: true },
    );
  }
  let evaCount = 0;
  for (const body of ctx.db.evaBody?.iter() ?? []) {
    if (++evaCount > 4096) break;
    // Pad aprons have station air. Keep the suit on for immediate egress.
    if (body.phase !== "bay") applyExposure(body.characterId, body.owner, true);
  }
  const hazardShips = new Set<string>();
  let atmCount = 0;
  for (const row of ctx.db.prefabCompartmentAtmosphere?.iter() ?? []) {
    if (++atmCount > 4096) break;
    if (!isBreathablePressure(row.pressureKpa)) hazardShips.add(row.shipId);
  }
  for (const shipId of hazardShips) {
    let charCount = 0;
    for (const actor of ctx.db.character.by_ship.filter(shipId)) {
      if (++charCount > 256) break;
      // Nobody dies of bad air while logged off. The breath reserve starts when they are back.
      if (actor.connected && !ctx.db.evaBody?.characterId.find(actor.id))
        applyExposure(actor.id, actor.owner, false);
    }
  }
  // A repressurised ship disappears from hazardShips altogether.
  let suitCount = 0;
  for (const suit of ctx.db.evaSuit?.iter?.() ?? []) {
    if (++suitCount > 4096) break;
    if (suit.lastExposureMicros && !exposed.has(suit.characterId))
      ctx.db.evaSuit.characterId.update({ ...suit, lastExposureMicros: 0n });
  }
  count = 0;
  const ships = new Map<string, string>();
  for (const row of ctx.db.shipComponentDamage.iter()) {
    if (++count > 1024) break;
    if (row.performance >= 1) continue;
    ships.set(
      row.shipId,
      `${ships.get(row.shipId) ?? ""}${row.id}:${row.revision}:${row.performance},`,
    );
  }
  const tick = now / 50_000n;
  for (const [shipId, damage] of ships) {
    const fitted =
        ctx.db.constructionFlightBinding &&
        shipPart(ctx.db, "constructionFlightBinding", shipId),
      state = `${fitted?.instanceRevision}/${fitted?.revision}/${damage}`;
    if (
      SETTLED_DAMAGE.get(shipId) === state &&
      !safetyCheckDue(shipId, "damage", tick)
    )
      continue;
    if (pushFittingDamage(ctx, shipId)) SETTLED_DAMAGE.delete(shipId);
    else {
      if (SETTLED_DAMAGE.size >= 1024) SETTLED_DAMAGE.clear();
      SETTLED_DAMAGE.set(shipId, state);
      noteSafetyChecked(shipId, "damage", tick);
    }
  }
}
/** The damage of a ship that all its fittings have already taken. A damaged ship keeps its damage for
 * a long time, and reading all its parts at every step only said that again (#616). */
const SETTLED_DAMAGE = new Map<string, string>();

/**
 * Lower each installed flight fitting of a damaged prefab ship to its target availability: its
 * own mount's physical damage-state performance. Transient power is supplied separately by S4-2. Damage never raises availability (no repair yet).
 * Returns whether a fitting still has to lose something.
 */
function pushFittingDamage(ctx: Context, shipId: string): boolean {
  let open = false;
  const instance = ctx.db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  if (!binding) return false;
  const performance = new Map<string, number>();
  let revision = 0n;
  for (const row of ctx.db.shipComponentDamage.by_ship.filter(shipId)) {
    performance.set(row.objectId.slice("mount:".length), row.performance);
    if (row.revision > revision) revision = row.revision;
  }
  const perf = (mountId: string) => performance.get(mountId) ?? 1;
  const fittings = [
    ...ctx.db.constructionFlightFitting.by_ship.filter(shipId),
  ].filter((f) => f.installed && f.sourceDeviceId.startsWith("mount-"));
  const mountOf = (sourceDeviceId: string) =>
    sourceDeviceId.slice("mount-".length).split("#")[0];
  for (const fitting of fittings) {
    const target = perf(mountOf(fitting.sourceDeviceId));
    const loss = availabilityLoss(fitting.availability, target);
    if (loss === undefined) continue;
    open = true;
    // One event per fitting revision: while it is queued (or once consumed) nothing more is
    // queued; consumption bumps the fitting revision and the next tick queues any remainder.
    const id = `combat-damage:${fitting.id}:${fitting.revision}`;
    if (
      ctx.db.constructionFlightDamageEvent.id.find(id) ||
      ctx.db.constructionFlightReceipt.id.find(
        JSON.stringify(["server-flight-damage", id]),
      )
    )
      continue;
    try {
      queueFlightDamage(ctx, {
        id,
        sourceEventId: `combat-damage:${shipId}:${revision}`,
        shipId,
        fittingId: fitting.id,
        expectedFittingRevision: fitting.revision,
        lossFraction: loss,
      });
    } catch {
      // A full queue retries next tick; the world step must never abort on it.
    }
  }
  return open;
}

/** The fittings of one part get this availability, after a repair or while the part is rigged. */
export function setMountAvailability(
  ctx: Context,
  shipId: string,
  objectId: string,
  availability: number,
) {
  const { db } = ctx;
  const binding = db.constructionFlightBinding.shipId.find(shipId);
  if (!binding) return;
  const mount = "mount-" + objectId.slice("mount:".length);
  for (const f of db.constructionFlightFitting.by_ship.filter(shipId)) {
    if (
      !f.installed ||
      f.sourceDeviceId.split("#")[0] !== mount ||
      (f.kind !== "actuator" && f.kind !== "computer")
    )
      continue;
    updatePart(db, "constructionFlightFitting", {
      ...f,
      availability,
      revision: f.revision + 1n,
    });
  }
  updatePart(db, "constructionFlightBinding", {
    ...binding,
    revision: binding.revision + 1n,
  });
  markShipFlightDirty(ctx, shipId);
}

export const vitalsProjection = t.row("CharacterVitalsStatus", {
  characterId: t.string().primaryKey(),
  health: t.f64(),
  maxHealth: t.f64(),
  /** active | dead */
  state: t.string(),
  /** While dead: server time (µs since the epoch) of the automatic respawn. */
  downedUntilMicros: t.u64(),
  hitSequence: t.u64(),
  lastHitDamage: t.f64(),
  radiationDose: t.f64(),
  radiationExposed: t.bool(),
});
/** The actor's own health (full health when never hit). */
export function vitalsView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const row = ctx.db.characterVitals.characterId.find(actor.id);
  const fresh = freshVitals(0n);
  const radiation = ctx.db.characterRadiation?.characterId.find(actor.id);
  return [
    {
      characterId: actor.id,
      health: row?.health ?? fresh.health,
      maxHealth: row?.maxHealth ?? fresh.maxHealth,
      state: row ? conditionOf(row.state) : "active",
      downedUntilMicros: row?.downedUntilMicros ?? 0n,
      hitSequence: row?.hitSequence ?? 0n,
      lastHitDamage: row?.lastHitDamage ?? 0,
      radiationDose: radiation?.dose ?? 0,
      radiationExposed: !!radiation?.toldMicros,
    },
  ];
}

export const componentDamageProjection = t.row("ShipComponentDamageStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  objectId: t.string(),
  componentId: t.string(),
  hp: t.f64(),
  maxHp: t.f64(),
  state: t.string(),
  performance: t.f64(),
  revision: t.u64(),
});
/** Damaged components of ships the sender owns (passengers see no owner systems state). */
export function componentDamageView(ctx: ReadContext) {
  const rows = [];
  const ships = new Set(
    [...ctx.db.ship.by_owner.filter(ctx.sender)].map((ship) => ship.id),
  );
  // Fault Finder (#471) and the crew (#337) also read the ship of somebody else, while they are
  // aboard with the leave of its owner (#1786).
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (
    actor?.shipId &&
    ((hasTalent(ctx.db, actor.id, "fault-finder") &&
      acceptedPassengerAccess(ctx, actor.id).readInterior) ||
      isShipCrew(ctx, actor, actor.shipId))
  )
    ships.add(actor.shipId);
  for (const shipId of ships) {
    const guest = guestSight(ctx, shipId);
    for (const r of ctx.db.shipComponentDamage.by_ship.filter(shipId)) {
      if (guest && !guest.mount(r.objectId)) continue;
      rows.push({
        id: r.id,
        shipId: r.shipId,
        objectId: r.objectId,
        componentId: r.componentId,
        hp: r.hp,
        maxHp: r.maxHp,
        state: r.state,
        performance: r.performance,
        revision: r.revision,
      });
    }
  }
  return rows;
}
