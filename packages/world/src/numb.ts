/** Numb (#1465): for five seconds damage waits, then all of it lands over ten. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { NUMB, abilityKey, cueUntil, showCue } from "./ability-state";
import type { LifecycleCause } from "./lifecycle";

type Context = ReducerCtx<InferSchema<typeof world>>;
/** What others see while the damage lands. */
export const NUMB_LANDS = "numb-lands";
const PAY_STEP_MICROS = 1_000_000n;

const rowsOf = (ctx: Context, characterId: string) => [
  ...ctx.db.numbDamage.by_character.filter(characterId),
];
const sumOf = (rows: readonly { left: number }[]) =>
  rows.reduce((sum, { left }) => sum + left, 0);
/** The sign carries the damage that waits. */
const show = (
  ctx: Context,
  characterId: string,
  ability: string,
  untilMicros: bigint,
) => {
  const total = Math.ceil(sumOf(rowsOf(ctx, characterId)) - 1e-9),
    now = ctx.timestamp.microsSinceUnixEpoch;
  showCue(
    ctx,
    characterId,
    ability,
    Number(untilMicros - now) / 1000,
    String(total),
  );
};

/** Keeps a hit for later. False when it lands now. */
export function keepsForLater(
  ctx: Context,
  characterId: string,
  damage: number,
  cause: LifecycleCause | undefined,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    untilMicros = damage > 0 ? cueUntil(ctx.db, characterId, NUMB, now) : 0n;
  if (!untilMicros) return false;
  const actorId = cause?.actorId ?? "",
    key = JSON.stringify([characterId, actorId]),
    old = ctx.db.numbDamage.key.find(key);
  const row = {
    key,
    characterId,
    actorId,
    causationId: cause?.causationId ?? "numb:" + characterId,
    left: damage + (old?.left ?? 0),
    untilMicros,
    paidMicros: untilMicros,
  };
  if (old) ctx.db.numbDamage.key.update(row);
  else ctx.db.numbDamage.insert(row);
  show(ctx, characterId, NUMB, untilMicros);
  return true;
}
/** Somebody died: what still waited dies with them. */
export function forgetNumb(ctx: Context, characterId: string) {
  if (!ctx.db.numbDamage?.count()) return;
  for (const { key } of rowsOf(ctx, characterId))
    ctx.db.numbDamage.key.delete(key);
  for (const sign of [NUMB, NUMB_LANDS])
    ctx.db.abilityCue.key.delete(abilityKey(characterId, sign));
}

/** World tick: what waited long enough lands, once a second. `land` is the ordinary damage. */
export function stepNumb(
  ctx: Context,
  land: (characterId: string, damage: number, cause: LifecycleCause) => void,
) {
  if (!ctx.db.numbDamage.count()) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    over = BigInt(ABILITY_RULES.numbPaysMs) * 1000n,
    paid = new Map<string, bigint>();
  for (const { key } of [...ctx.db.numbDamage.iter()]) {
    // A death on the way takes the others along.
    const row = ctx.db.numbDamage.key.find(key);
    if (!row || now < row.paidMicros + PAY_STEP_MICROS) continue;
    const end = row.untilMicros + over,
      upTo = now < end ? now : end,
      due =
        upTo >= end
          ? row.left
          : (row.left * Number(upTo - row.paidMicros)) /
            Number(end - row.paidMicros);
    if (upTo >= end) ctx.db.numbDamage.key.delete(key);
    else
      ctx.db.numbDamage.key.update({
        ...row,
        left: row.left - due,
        paidMicros: upTo,
      });
    paid.set(row.characterId, end);
    land(row.characterId, due, {
      causationId: row.causationId,
      ...(row.actorId && { actorId: row.actorId }),
    });
  }
  for (const [characterId, end] of paid) {
    if (rowsOf(ctx, characterId).length)
      show(ctx, characterId, NUMB_LANDS, end);
    else ctx.db.abilityCue.key.delete(abilityKey(characterId, NUMB_LANDS));
  }
}
