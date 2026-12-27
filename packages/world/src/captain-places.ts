import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { MASTERS } from "@sidereal/content/npcs";
import { visitOf } from "./station-sight";
import { stationEvacuated } from "./station-state";
import {
  stationPlaceOf,
  stationSight,
  type StationPlace,
} from "./station-visit";
import { stationKnownTo } from "./station-near";

type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export function captainPlace(ctx: Read, place: StationPlace, npcId: string) {
  const index = MASTERS.findIndex((m) => m.id === npcId);
  if (index < 0 || place.hangarId) return;
  const row = ctx.db.merchantCaptain.id.find(npcId),
    { station, stationId } = place;
  if (
    !row ||
    row.stationId !== stationId ||
    !(row.stage === "bar" || row.stage === "berth" || row.stage === "waiting")
  )
    return;
  const port = ctx.db.stationPlanHost.stationId.find(stationId);
  if (
    !port ||
    !stationKnownTo(ctx.db, port, ctx.sender) ||
    stationEvacuated(ctx, stationId)
  )
    return;
  const bar = row.stage === "bar",
    outpost = station.plan.id === "tumbe";
  const room = outpost ? (bar ? "hall" : "quay") : bar ? "zenith" : "wharf";
  const deck = station.rooms.get(room)?.deck;
  const x = outpost
    ? bar
      ? 19.9 + (index % 3)
      : 12 + index * 1.5
    : bar
      ? 213
      : 116 + index * 1.4;
  const y = outpost
    ? bar
      ? 10.9 - Math.floor(index / 3) * 1.4
      : 20.8
    : bar
      ? 81 + index * 2
      : 132;
  if (deck === undefined || station.roomAt(deck, x, y)?.id !== room) return;
  return { npcId, stationId, room, deck, x, y };
}
export function visibleCaptains(ctx: Read) {
  const visit = visitOf(ctx),
    place = visit && stationPlaceOf(ctx, visit.characterId);
  if (!place) return [];
  const sight = stationSight(ctx, place);
  return [...ctx.db.merchantCaptain.by_port.filter(place.stationId)].flatMap(
    ({ id }) => {
      const spot = captainPlace(ctx, place, id);
      return spot && sight.seesRoom(spot.room) ? [spot] : [];
    },
  );
}
