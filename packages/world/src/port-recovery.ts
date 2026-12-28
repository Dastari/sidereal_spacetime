import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { factionDeals } from "./faction-relations";
import { stationKnownTo, type StationPlace } from "./station-near";
import { stationEvacuated } from "./station-state";
import { continueFirstJob, introduceAt } from "./rules/quests";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db">;

export function safeArrival(
  ctx: Reader,
  characterId: string,
  host: StationPlace,
) {
  const actor = ctx.db.character.id.find(characterId);
  return (
    !!actor &&
    stationKnownTo(ctx.db, host, actor.owner) &&
    !stationEvacuated(ctx, host.stationId) &&
    (!host.factionId || factionDeals(ctx, characterId, host.factionId))
  );
}

export function returnPort(ctx: Reader, characterId: string) {
  const saved = ctx.db.characterBackground?.characterId.find(characterId);
  if (!saved?.pirateStart) return;
  for (const id of [saved.lastPort, "nelcynda", "keystone"]) {
    const host = id && ctx.db.stationPlanHost.stationId.find(id);
    if (host && safeArrival(ctx, characterId, host)) return host;
  }
}

export function rememberArrival(
  ctx: Context,
  characterId: string,
  stationId: string,
) {
  const saved = ctx.db.characterBackground?.characterId.find(characterId),
    host = ctx.db.stationPlanHost.stationId.find(stationId);
  if (!host || !safeArrival(ctx, characterId, host)) return;
  if (!saved?.pirateStart) return introduceAt(ctx, characterId, host.planId);
  if (host.stage === "public" && saved.lastPort !== stationId)
    ctx.db.characterBackground.characterId.update({
      ...saved,
      lastPort: stationId,
    });
  if (host.planId === "keystone") {
    const port = ctx.db.stationPlanHost.stationId.find("nelcynda");
    if (!port || !safeArrival(ctx, characterId, port))
      continueFirstJob(ctx, characterId);
  }
}
