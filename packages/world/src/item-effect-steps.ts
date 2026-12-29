import { fireCrew, igniteAt } from "./ship-fire";
import { FIRE } from "@sidereal/sim/ship-fire";
/** Effects that start with a shot, and the world step that lets a fire burn. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import {
  BURNING,
  GROUND_FAULT,
  KNOCKOUT,
  type ItemEffect,
} from "@sidereal/content/item-effects";
import type { WeaponDefinition } from "@sidereal/content/weapons";
import { burnStep, effectStarts } from "@sidereal/sim/item-effects";
import { caughtNear } from "./combat-area";
import { damageCharacter, isDead } from "./combat-damage";
import { hitDrone } from "./drones";
import { effectsOfItem, startEffect } from "./item-effects";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** The effects of the gun on the first body or drone that the shot struck. */
export function startShotEffects(
  ctx: Context,
  shot: {
    actor: { id: string; shipId: string; localX: number; localY: number };
    deckId: string;
    item: { id: string; definitionId: string };
    definition: WeaponDefinition;
    sequence: bigint;
    equipmentHit?: { point: readonly [number, number] };
    hits: readonly {
      kind: string;
      targetId: string;
      distanceM: number;
      point: readonly [number, number];
    }[];
    stun: (characterId: string, stunMs: number) => void;
  },
) {
  const { actor, item, definition } = shot,
    effects = effectsOfItem(ctx.db, item.id);
  if (!effects.length) return;
  const impact = shot.equipmentHit ?? shot.hits.find((h) => h.kind !== "none");
  if (
    impact &&
    effects.includes("burning") &&
    actor.shipId &&
    !ctx.db.evaBody.characterId.find(actor.id) &&
    !ctx.db.stationVisit.characterId.find(actor.id) &&
    (shot.equipmentHit ||
      fireCrew(ctx, actor.shipId, ctx.db.character.id.find(actor.id)!)) &&
    ctx.random() < FIRE.burning
  )
    igniteAt(ctx, actor.shipId, ...impact.point);
  const hit = shot.hits.find(
      (h) => h.kind === "character" || h.kind === "drone",
    ),
    seed = ctx.db.itemRoll.itemId.find(item.id)?.seed;
  if (!hit || !seed) return;
  const drone = hit.kind === "drone",
    target = { id: hit.targetId, drone },
    source = { id: actor.id, weaponId: item.definitionId };
  if (!drone && isDead(ctx, hit.targetId)) return;
  const comesUp = (effect: ItemEffect, chancePerSecond: number) =>
    effects.includes(effect) &&
    effectStarts(chancePerSecond, definition, seed, effect, shot.sequence);
  if (comesUp("burning", BURNING.chancePerSecond))
    startEffect(ctx, "burning", target, source, {
      lastsMs: BURNING.steps * BURNING.stepMs,
      pauseMs: BURNING.pauseMs,
      stepMs: BURNING.stepMs,
      amount: burnStep(definition),
    });
  /** One pause for each body, whatever knocked it out. */
  const knockOut = (
    { id, drone }: typeof target,
    distanceM: number,
    from: { x: number; y: number },
    stunMs: number,
  ) => {
    if (
      !startEffect(ctx, "knockout", { id, drone }, source, {
        lastsMs: stunMs,
        pauseMs: KNOCKOUT.pauseMs,
      })
    )
      return;
    if (drone)
      hitDrone(ctx, {
        droneId: id,
        characterId: actor.id,
        from,
        damage: 0,
        distanceM,
        weaponId: item.definitionId,
        how: "shot",
        stunMs,
      });
    else shot.stun(id, stunMs);
  };
  if (comesUp("knockout", KNOCKOUT.chancePerSecond))
    knockOut(
      target,
      hit.distanceM,
      { x: actor.localX, y: actor.localY },
      KNOCKOUT.stunMs,
    );
  if (
    comesUp("groundfault", GROUND_FAULT.chancePerSecond) &&
    startEffect(ctx, "groundfault", target, source, {
      lastsMs: GROUND_FAULT.showsMs,
      pauseMs: GROUND_FAULT.pauseMs,
      pauses: actor.id,
    })
  ) {
    const [x, y] = hit.point;
    for (const near of caughtNear(
      ctx,
      actor.id,
      { shipId: actor.shipId, deckId: shot.deckId, x, y },
      GROUND_FAULT.radiusM,
    ))
      knockOut(near, hit.distanceM, { x, y }, GROUND_FAULT.stunMs);
  }
}

/** World step: burn, and clear what is over. */
export function stepItemEffects(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.activeEffect.iter()]) {
    // A pause of the one who caused it outlives the target.
    const gone = !row.id.startsWith(row.targetId + "|")
      ? false
      : row.arenaId
        ? !ctx.db.stationDrone.id.find(row.targetId)
        : isDead(ctx, row.targetId);
    if (gone || row.readyMicros <= now) {
      ctx.db.activeEffect.id.delete(row.id);
      continue;
    }
    if (!row.stepMicros || row.stepMicros > now) continue;
    const next = row.stepMicros + BigInt(BURNING.stepMs) * 1000n;
    ctx.db.activeEffect.id.update({
      ...row,
      stepMicros: next > row.untilMicros ? 0n : next,
    });
    if (row.arenaId) {
      const by = ctx.db.character.id.find(row.sourceId);
      hitDrone(ctx, {
        droneId: row.targetId,
        characterId: row.sourceId,
        from: { x: by?.localX ?? 0, y: by?.localY ?? 0 },
        damage: row.amount,
        distanceM: 0,
        weaponId: row.weaponId,
        how: "shot",
      });
    } else
      damageCharacter(ctx, row.targetId, row.amount, {
        causationId: `burning:${row.targetId}@${row.startedMicros}`,
        actorId: row.sourceId,
      });
  }
}
