/**
 * What a forbidden substance does to a character (#718). The numbers are in
 * `@sidereal/content/contraband`, the rules in `@sidereal/sim/contraband`. This
 * module stays low, so that damage and combat may import it.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  endBoost,
  SUBSTANCE_REFUSALS,
  substanceFigures,
  type SubstanceState,
  takeSubstance,
  withSubstance,
} from "@sidereal/sim/contraband";
import { activeCharacterFor } from "./active-character";
import { wornFigures } from "./item-gear";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Now = Pick<Context, "db" | "timestamp">;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const ms = (micros: bigint) => Number(micros) / 1000;
const micros = (at: number) => BigInt(Math.round(at)) * 1000n;
const nowMs = (ctx: Now) => ms(ctx.timestamp.microsSinceUnixEpoch);

/** Older test databases have no such table. */
const rowOf = (ctx: Now, characterId: string) =>
  ctx.db.substanceState?.characterId.find(characterId) ?? undefined;
export function substanceOn(
  ctx: Now,
  characterId: string,
): SubstanceState | undefined {
  const row = rowOf(ctx, characterId);
  return (
    row && {
      substanceId: row.substanceId,
      strength: row.strength,
      boostUntil: ms(row.boostUntilMicros),
      comedownFrom: ms(row.comedownFromMicros),
      comedownUntil: ms(row.comedownUntilMicros),
    }
  );
}
function save(ctx: Now, characterId: string, s: SubstanceState, start: bigint) {
  const row = {
    characterId,
    substanceId: s.substanceId,
    strength: s.strength,
    startedMicros: start,
    boostUntilMicros: micros(s.boostUntil),
    comedownFromMicros: micros(s.comedownFrom),
    comedownUntilMicros: micros(s.comedownUntil),
  };
  if (rowOf(ctx, characterId)) ctx.db.substanceState.characterId.update(row);
  else ctx.db.substanceState.insert(row);
}

/** Take one, or refuse. The caller removes the item in the same transaction. */
export function swallow(ctx: Now, characterId: string, id: string) {
  const got = takeSubstance(substanceOn(ctx, characterId), id, nowMs(ctx));
  if ("refusal" in got) throw new SenderError(SUBSTANCE_REFUSALS[got.refusal]);
  save(ctx, characterId, got.state, ctx.timestamp.microsSinceUnixEpoch);
}
/** The boost stops here; its comedown does not. */
export function cutBoost(ctx: Now, characterId: string) {
  const row = rowOf(ctx, characterId),
    now = nowMs(ctx);
  if (!row || ms(row.boostUntilMicros) <= now) return;
  const s = substanceOn(ctx, characterId)!;
  save(ctx, characterId, endBoost(s, now), row.startedMicros);
}
/** Death ends the boost and the comedown. */
export function clearSubstance(ctx: Now, characterId: string) {
  if (rowOf(ctx, characterId))
    ctx.db.substanceState.characterId.delete(characterId);
}
/** Once per world step. A row lasts minutes, so the table stays tiny. */
export function stepSubstances(ctx: Now) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.substanceState.iter()])
    if (now >= row.comedownUntilMicros)
      ctx.db.substanceState.characterId.delete(row.characterId);
}

/** The figures of a character now: gear and substance, within the limits. */
export const figuresNow = (ctx: Now, characterId: string) =>
  withSubstance(
    wornFigures(ctx.db, characterId),
    substanceOn(ctx, characterId),
    nowMs(ctx),
  );
/** A reload, longer while a comedown lasts. The gun's own roll is in `reloadMs`. */
export const reloadTimeNow = (
  ctx: Now,
  characterId: string,
  reloadMs: number,
) => {
  const { reload = 0 } = substanceFigures(
    substanceOn(ctx, characterId),
    nowMs(ctx),
  );
  return Math.round(reloadMs * (1 - reload / 100));
};
/** Up to when no health returns, or undefined when it does. */
export const noRecoveryUntil = (ctx: Now, characterId: string) => {
  const row = rowOf(ctx, characterId);
  return row && figuresNow(ctx, characterId).recovery <= -100
    ? row.comedownUntilMicros
    : undefined;
};

export function ownSubstanceState(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const row = actor && ctx.db.substanceState.characterId.find(actor.id);
  return row ? [row] : [];
}
