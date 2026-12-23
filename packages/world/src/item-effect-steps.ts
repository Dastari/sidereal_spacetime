/** Effects that start with a shot, and the world step that lets a fire burn. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import {
  BURNING,
  KNOCKOUT,
  type ItemEffect,
} from "@sidereal/content/item-effects";
import type { WeaponDefinition } from "@sidereal/content/weapons";
import { burnStep, effectStarts } from "@sidereal/sim/item-effects";
import { damageCharacter, isDead } from "./combat-damage";
import { hitDrone } from "./drones";
import { effectsOfItem, startEffect } from "./item-effects";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** The effects of the gun on the first body or drone that the shot struck. */
export function startShotEffects(
  ctx: Context,
  shot: {
    actor: { id: string; localX: number; localY: number };
    item: { id: string; definitionId: string };
    definition: WeaponDefinition;
    sequence: bigint;
    hits: readonly { kind: string; targetId: string; distanceM: number }[];
    stun: (characterId: string, stunMs: number) => void;
  },
) {
  const { actor, item, definition } = shot,
    effects = effectsOfItem(ctx.db, item.id);
  if (!effects.length) return;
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
  if (
    comesUp("knockout", KNOCKOUT.chancePerSecond) &&
    startEffect(ctx, "knockout", target, source, {
      lastsMs: KNOCKOUT.stunMs,
      pauseMs: KNOCKOUT.pauseMs,
    })
  )
    if (drone)
      hitDrone(ctx, {
        droneId: hit.targetId,
        characterId: actor.id,
        from: { x: actor.localX, y: actor.localY },
        damage: 0,
        distanceM: hit.distanceM,
        weaponId: item.definitionId,
        how: "shot",
        stunMs: KNOCKOUT.stunMs,
      });
    else shot.stun(hit.targetId, KNOCKOUT.stunMs);
}

/** World step: burn, and clear what is over. */
export function stepItemEffects(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.activeEffect.iter()]) {
    const gone = row.arenaId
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
