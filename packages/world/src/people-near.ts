/** Who stands near somebody, on the same deck or outside in space, and whether they can be reached. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { canReachOnDeck } from "@sidereal/sim/construction-collision";
import { isDead } from "./combat-damage";
import { constructionCollision } from "./construction-doors";
import { apartM } from "./cover";
import { stationPlaceOf, stationReach } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

/** Living people in reach, the nearest first. */
export const peopleNear = (ctx: Context, actor: Actor, reachM: number) =>
  (ctx.db.evaBody.characterId.find(actor.id)
    ? [...ctx.db.evaBody.iter()].flatMap(
        (eva) => ctx.db.character.id.find(eva.characterId) ?? [],
      )
    : [...ctx.db.character.by_ship.filter(actor.shipId)]
  )
    .filter((other) => other.id !== actor.id && other.connected)
    .map((body) => ({ body, far: apartM(ctx, actor, body) ?? Infinity }))
    .filter(({ body, far }) => far <= reachM && !isDead(ctx, body.id))
    .sort((a, b) => a.far - b.far || (a.body.id < b.body.id ? -1 : 1))
    .map(({ body }) => body);
/** Nothing solid stands between two people in reach of each other. */
export function clearThrow(
  ctx: Context,
  from: Actor,
  to: Pick<Actor, "localX" | "localY">,
  reachM: number,
) {
  if (ctx.db.evaBody.characterId.find(from.id)) return true;
  const place = stationPlaceOf(ctx, from.id);
  if (place)
    return stationReach(
      ctx,
      place,
      { deck: place.deck, x: to.localX, y: to.localY },
      reachM,
    );
  const instance = ctx.db.constructionInstance.id.find(from.shipId),
    deckId = ctx.db.constructionLocation.characterId.find(from.id)?.deckId;
  if (!instance || !deckId) return false;
  const at = (body: Pick<Actor, "localX" | "localY">) => ({
    shipId: instance.id,
    deckId,
    position: [body.localX, body.localY] as [number, number],
  });
  return canReachOnDeck(
    constructionCollision(ctx, instance, deckId),
    at(from),
    at(to),
    reachM,
  );
}
