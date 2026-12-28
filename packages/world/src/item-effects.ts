/**
 * Item effects on the server: which items have one, and what is at work on whom. The numbers are in
 * `@sidereal/content/item-effects`. This module stays low, so that damage may import it; the world
 * step that burns is in `./item-effect-steps`.
 */
import {
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  EMERGENCY_SHIELD,
  type ItemEffect,
} from "@sidereal/content/item-effects";
import { absorb, raisesShield, readEffects } from "@sidereal/sim/item-effects";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Pick<Context, "db" | "timestamp">;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type ActiveEffect = NonNullable<
  ReturnType<Context["db"]["activeEffect"]["id"]["find"]>
>;

export const effectsOfItem = (db: Db["db"], itemId: string): ItemEffect[] => {
  const row = db.itemEffect?.itemId.find(itemId);
  return row ? readEffects(row.effectsJson) : [];
};
export const activeOn = (
  db: ReadContext["db"],
  targetId: string,
  effect: ItemEffect | "arrival",
) => db.activeEffect?.id.find(`${targetId}|${effect}`) ?? undefined;

/** Start an effect, unless it is at work or has to pause. */
export function startEffect(
  ctx: Db,
  effect: ItemEffect | "arrival",
  target: { id: string; drone: boolean },
  source: { id: string; weaponId: string },
  for_: {
    lastsMs: number;
    pauseMs: number;
    amount?: number;
    stepMs?: number;
    /** Who has to pause, when that is not the target. */
    pauses?: string;
  },
): ActiveEffect | undefined {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    who = for_.pauses ?? target.id,
    old = activeOn(ctx.db, who, effect),
    arenaId = target.drone
      ? ctx.db.stationDrone.id.find(target.id)?.arenaId
      : "";
  if (!ctx.db.activeEffect || (old && old.readyMicros > now)) return;
  if (arenaId === undefined) return;
  const row: ActiveEffect = {
    id: `${who}|${effect}`,
    targetId: target.id,
    arenaId,
    effect,
    sourceId: source.id,
    weaponId: source.weaponId,
    startedMicros: now,
    untilMicros: now + BigInt(for_.lastsMs) * 1000n,
    readyMicros: now + BigInt(for_.pauseMs) * 1000n,
    amount: for_.amount ?? 0,
    stepMicros: for_.stepMs ? now + BigInt(for_.stepMs) * 1000n : 0n,
  };
  return old
    ? ctx.db.activeEffect.id.update(row)
    : ctx.db.activeEffect.insert(row);
}

/** What is left of the damage after the shield that is up, if any. */
export function shieldDamage(ctx: Db, characterId: string, damage: number) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    row = damage > 0 ? activeOn(ctx.db, characterId, "shield") : undefined;
  if (!row || row.untilMicros <= now || !(row.amount > 0)) return damage;
  const left = absorb(damage, row.amount);
  ctx.db.activeEffect.id.update({
    ...row,
    amount: left.shield,
    untilMicros: left.shield > 0 ? row.untilMicros : now,
  });
  return left.damage;
}
/** Raise the shield of what the character wears, when a hit left them low. */
export function raiseShield(
  ctx: Db,
  characterId: string,
  health: number,
  maxHealth: number,
) {
  if (
    !ctx.db.itemEffect ||
    !raisesShield(health, maxHealth) ||
    // The pause is the cheap check, so look at the gear last.
    (activeOn(ctx.db, characterId, "shield")?.readyMicros ?? 0n) >
      ctx.timestamp.microsSinceUnixEpoch
  )
    return;
  for (const item of ctx.db.inventoryItem.by_character.filter(characterId))
    if (
      item.equipmentSlot &&
      effectsOfItem(ctx.db, item.id).includes("shield")
    ) {
      // Two pieces with a shield are not worth more than one.
      startEffect(
        ctx,
        "shield",
        { id: characterId, drone: false },
        { id: characterId, weaponId: "" },
        { ...EMERGENCY_SHIELD, amount: EMERGENCY_SHIELD.absorbs },
      );
      return;
    }
}

export const activeEffectProjection = t.row("VisibleActiveEffect", {
  id: t.string().primaryKey(),
  targetId: t.string(),
  effect: t.string(),
  startedMicros: t.u64(),
  untilMicros: t.u64(),
  /** Only of the viewer's own shield. */
  shieldLeft: t.f64(),
});
/** What is at work on the bodies and drones that the viewer sees. Never who caused it. Drones are
 * found by their arena: they move at every step, and this view must not run again each time. */
export function visibleActiveEffects(
  ctx: Pick<ReadContext, "db">,
  visible:
    | {
        /** Undefined: for several readers. */
        actor?: { id: string };
        bodies: readonly { body: { id: string } }[];
      }
    | undefined,
  arenas: readonly string[],
  behindGlass: readonly { body: { id: string } }[] = [],
) {
  const { by_target, by_arena } = ctx.db.activeEffect;
  return [
    ...(visible?.bodies ?? []).flatMap((b) => [...by_target.filter(b.body.id)]),
    ...arenas.flatMap((id) => [...by_arena.filter(id)]),
    // A landing is part of drawing a person through the glass. No combat
    // effects cross that boundary, even when the person is in plain sight.
    ...behindGlass.flatMap(({ body }) => {
      const arrival = activeOn(ctx.db, body.id, "arrival");
      return arrival ? [arrival] : [];
    }),
  ].map((row) => ({
    // The row can be kept under the one who caused it, and that is not shown.
    id: `${row.targetId}|${row.effect}|${row.startedMicros}`,
    targetId: row.targetId,
    effect: row.effect,
    startedMicros: row.startedMicros,
    untilMicros: row.untilMicros,
    shieldLeft: row.targetId === visible?.actor?.id ? row.amount : 0,
  }));
}
