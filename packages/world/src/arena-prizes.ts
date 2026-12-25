/**
 * Prizes for beating the drones of an arena (`@sidereal/content/arena-prizes`). The world step only
 * writes down who won what: the item is made when the winner collects it at the console
 * (`arena-prize-desk.ts`), so full bags lose nothing.
 */
import {
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  nextArenaPrize,
  PRIZES_A_DAY,
  sameDay,
  type ClearedWave,
} from "@sidereal/content/arena-prizes";
import { activeCharacterFor } from "./active-character";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

export function winArenaPrize(
  ctx: Context,
  characterId: string,
  wave: ClearedWave,
) {
  if (!ctx.db.arenaPrize) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    won = [...ctx.db.arenaPrize.by_character.filter(characterId)];
  if (won.filter((p) => sameDay(p.wonMicros, now)).length >= PRIZES_A_DAY)
    return;
  const idOf = (definitionId: string) => `${characterId}|${definitionId}`,
    prize = nextArenaPrize(
      wave,
      (id) =>
        won.some((p) => p.definitionId === id) ||
        !!ctx.db.uniqueGrant.id.find(idOf(id)),
    );
  if (prize)
    ctx.db.arenaPrize.insert({
      id: idOf(prize.definitionId),
      characterId,
      definitionId: prize.definitionId,
      level: prize.level,
      collected: false,
      wonMicros: now,
    });
}

export function ownArenaPrizes(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor
    ? [...ctx.db.arenaPrize.by_character.filter(actor.id)].map(
        ({ definitionId, level, collected }) => ({
          definitionId,
          level,
          collected,
        }),
      )
    : [];
}
