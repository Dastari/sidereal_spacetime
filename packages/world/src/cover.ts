/** Cover Me (#471): who stands in for whom. Damage asks here on every hit. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { stationDeckOf } from "./station-visit";

type Context = Pick<ReducerCtx<InferSchema<typeof world>>, "db" | "timestamp">;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
type Body = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

/** Metres between two bodies on the same deck, or both in open space; otherwise undefined. */
export function apartM(ctx: Pick<Context, "db">, a: Body, b: Body) {
  const eva = ctx.db.evaBody.characterId.find(a.id),
    other = ctx.db.evaBody.characterId.find(b.id);
  if (eva || other)
    return eva && other && eva.systemId === other.systemId
      ? Math.hypot(eva.x - other.x, eva.y - other.y)
      : undefined;
  return a.shipId &&
    a.shipId === b.shipId &&
    deckOf(ctx, a.id) === deckOf(ctx, b.id)
    ? Math.hypot(a.localX - b.localX, a.localY - b.localY)
    : undefined;
}
/** The deck somebody aboard a ship or station stands on, or "". */
export const deckOf = (
  ctx: Parameters<typeof stationDeckOf>[0] & Pick<ReadContext, "db">,
  id: string,
) =>
  stationDeckOf(ctx, id) ??
  ctx.db.constructionLocation.characterId.find(id)?.deckId ??
  "";
/** The living guardian in reach who takes half of what hits this character now. */
export function guardianOf(ctx: Context, characterId: string) {
  if (!ctx.db.abilityCue?.count()) return undefined;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    body = ctx.db.character.id.find(characterId);
  if (!body) return undefined;
  for (const cue of ctx.db.abilityCue.iter()) {
    if (
      cue.ability !== "cover-me" ||
      cue.untilMicros <= now ||
      !cue.target.split(",").includes(characterId)
    )
      continue;
    const guardian = ctx.db.character.id.find(cue.characterId),
      health =
        guardian &&
        ctx.db.characterVitals.characterId.find(guardian.id)?.health;
    if (
      guardian?.connected &&
      // Nobody has a row for their health before the first hit.
      health !== 0 &&
      (apartM(ctx, guardian, body) ?? Infinity) <= ABILITY_RULES.coverReachM
    )
      return guardian.id;
  }
}
