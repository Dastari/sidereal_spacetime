/** From where a hit came, and the first shot rule (#887). Rules: `sim/first-shot`. */
import {
  Range,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  firstShotLimit,
  forgottenAt,
  struckBy,
  type Strike,
} from "@sidereal/sim/first-shot";
import type world from "./index";
import { activeCharacterFor } from "./active-character";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Note a hit and say how much of the damage counts. */
export function takeStrike(
  ctx: Context,
  characterId: string,
  hit: {
    damage: number;
    health: number;
    lastHurtMicros: bigint;
    /** Another person did it. Drones warn first and keep their own rules. */
    byPerson: boolean;
    strike?: Strike;
  },
): number {
  const { characterStruck, combatAction } = ctx.db;
  if (!characterStruck) return hit.damage;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    row = characterStruck.characterId.find(characterId) ?? undefined;
  let struck: ReturnType<typeof struckBy> | undefined = row;
  if (hit.strike) {
    struck = struckBy(
      row,
      hit.strike,
      {
        health: hit.health,
        lastHurtMicros: hit.lastHurtMicros,
        lastFiredMicros:
          combatAction?.characterId.find(characterId)?.shotMicros ?? 0n,
      },
      now,
    );
    const next = {
      characterId,
      hitMicros: struck.hitMicros,
      sides: struck.sides,
      space: struck.space,
      openedMicros: struck.openedMicros,
      floorHealth: struck.floorHealth,
      expiresMicros: forgottenAt(now),
    };
    if (row) characterStruck.characterId.update(next);
    else characterStruck.insert(next);
  }
  return hit.byPerson
    ? firstShotLimit(struck, hit.health, hit.damage, now)
    : hit.damage;
}

/** World step: forget old hits. Looks at the rows that are due, never at everybody. */
export function stepStruck(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [
    ...ctx.db.characterStruck.by_expiry.filter(
      new Range(null, { tag: "included", value: now }),
    ),
  ])
    ctx.db.characterStruck.characterId.delete(row.characterId);
}

export function ownStruckView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    row = actor && ctx.db.characterStruck.characterId.find(actor.id);
  return row
    ? [
        {
          characterId: row.characterId,
          hitMicros: row.hitMicros,
          sides: row.sides,
          space: row.space,
        },
      ]
    : [];
}
