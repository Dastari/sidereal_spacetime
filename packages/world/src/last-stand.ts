/** Last Stand (#1465): once in ten minutes a hit that would kill leaves somebody on one knee. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import type { CharacterHitResult } from "@sidereal/sim/combat-damage";
import {
  LAST_STAND,
  abilityKey,
  hasTalent,
  setWait,
  showCue,
} from "./ability-state";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** For a second after it, no further hit harms them. The other pellets of the same shot are no
 * exception, and bad air still counts. */
export function justStood(
  db: Partial<Pick<Context["db"], "abilityCue">>,
  characterId: string,
  now: bigint,
) {
  const cue = db.abilityCue?.key.find(abilityKey(characterId, LAST_STAND));
  if (!cue) return false;
  const since = now - cue.startedMicros;
  return since >= 0n && since < BigInt(ABILITY_RULES.lastStandSafeMs) * 1000n;
}

/** What a hit leaves of somebody: the hit as it is, or the last ten health. */
export function standsAgain(
  ctx: Context,
  characterId: string,
  struck: CharacterHitResult,
  { now, hit }: { now: bigint; hit: boolean },
): CharacterHitResult {
  if (!struck.killed || !hit || !hasTalent(ctx.db, characterId, LAST_STAND))
    return struck;
  const { lastStandHealth, lastStandMs, lastStandWaitMs } = ABILITY_RULES;
  const key = abilityKey(characterId, LAST_STAND);
  if ((ctx.db.abilityWait.key.find(key)?.readyMicros ?? 0n) > now)
    return struck;
  setWait(ctx, characterId, LAST_STAND, lastStandWaitMs);
  showCue(ctx, characterId, LAST_STAND, lastStandMs);
  return {
    killed: false,
    applied: Math.max(0, struck.applied - lastStandHealth),
    vitals: {
      ...struck.vitals,
      health: lastStandHealth,
      state: "active",
      downedUntilMicros: 0n,
    },
  };
}
