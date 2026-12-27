/** An edited station has one public walkable shell per revision. Room contents
 * travel through a personal view, never in the immutable plan procedure. */
import { t, type ViewCtx, type InferSchema } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { stationPlace, stationSight } from "./station-visit";
import {
  isDeveloperStationRevision,
  parseStationPlanBlueprint,
  STATION_BLUEPRINT_SCHEMA,
} from "@sidereal/sim/station-blueprint";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { STATION_SHOPS } from "@sidereal/content/station-shops";

export function visitorStationShell(canonical: string) {
  const plan = parseStationPlanBlueprint(canonical);
  // Floors, links, walls and approaches are needed for prediction, even while
  // the next room is loading. No author notes or nested blueprint fields.
  const shell = {
    ...plan,
    fixtures: [],
    rooms: plan.rooms.map(
      ({
        id,
        wing,
        deck,
        rect,
        kind,
        district,
        access,
        storeys,
        outer,
        roof,
        glassMode,
      }) => ({
        id,
        wing,
        deck,
        rect,
        kind,
        district,
        access,
        storeys,
        outer,
        roof,
        glassMode,
        // Unknown rooms all look alike to the map, including their doors.
        secret: true,
        name: "",
        code: "",
      }),
    ),
    furnish: { rooms: {}, blockers: {}, high: {}, hung: {}, goods: {} },
    people: { posts: [], keepers: [] },
  };
  return JSON.stringify({
    schema: STATION_BLUEPRINT_SCHEMA,
    baseRevision: plan.baseRevision,
    visitor: true,
    plan: shell,
  });
}

export const stationRoomProjection = t.row("StationRoomContent", {
  key: t.string().primaryKey(),
  stationId: t.string(),
  planId: t.string(),
  planRevision: t.u32(),
  roomId: t.string(),
  contentJson: t.string(),
});
const byStation = new WeakMap<CompiledStation, Map<string, string>>();
function roomJson(station: CompiledStation, roomId: string) {
  let byRoom = byStation.get(station);
  if (!byRoom) byStation.set(station, (byRoom = new Map()));
  const previous = byRoom.get(roomId);
  if (previous) return previous;
  const { plan, furnish } = station,
    room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return;
  const { name, code, area, screenTheme, lineM, floor } = room;
  const furniture = plan.furnish?.rooms[roomId];
  const replacesFurniture = !!plan.furnish?.blockers[roomId];
  // A post can be seen here, never its patrol or the names of people elsewhere.
  const posts =
    plan.people?.posts.flatMap(
      ({
        place,
        id,
        planId,
        trade,
        role,
        name,
        bodyType,
        manner,
        reaction,
        hair,
        clothes,
      }) => {
        const here =
          "seat" in place
            ? place.seat.split("/")[0]
            : station.roomAt(place.deck, ...place.at)?.id;
        return here === roomId
          ? [
              {
                place,
                id,
                planId,
                trade,
                role,
                name,
                bodyType,
                manner,
                reaction,
                hair,
                clothes,
              },
            ]
          : [];
      },
    ) ?? [];
  const keepers =
    plan.people?.keepers.filter((k) =>
      STATION_SHOPS.some(
        (s) =>
          s.id === k.shopId &&
          s.planId === plan.id &&
          "room" in s.place &&
          s.place.room === roomId,
      ),
    ) ?? [];
  const json = JSON.stringify({
    room: {
      name,
      code,
      area,
      screenTheme,
      lineM,
      floor,
      secret: !!room.secret,
      factionId: room.factionId,
    },
    fixtures: plan.fixtures.filter((f) => f.room === roomId),
    furniture,
    hung: plan.furnish?.hung[roomId],
    high: plan.furnish?.high[roomId],
    goods: Object.fromEntries(
      (furnish?.rooms[roomId] ?? []).flatMap(([kind]) =>
        plan.furnish?.goods[kind] ? [[kind, plan.furnish.goods[kind]]] : [],
      ),
    ),
    replacesFurniture,
    blockers: station.decks
      .get(room.deck)!
      .blockers.filter(
        (b) => b.room === roomId && (replacesFurniture || b.kind !== "furnish"),
      ),
    posts,
    keepers,
  });
  byRoom.set(roomId, json);
  return json;
}
export function ownStationRooms(
  ctx: Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">,
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  const visit = ctx.db.stationVisit.characterId.find(actor.id);
  if (!visit || visit.stationId !== actor.shipId) return [];
  const host = ctx.db.stationPlanHost.stationId.find(visit.stationId);
  if (!host || !isDeveloperStationRevision(host.planRevision)) return [];
  const place = stationPlace(ctx, actor);
  if (!place) return [];
  const { stationId, planId, planRevision } = host;
  return [...stationSight(ctx, place).rooms].flatMap((roomId) => {
    const contentJson = roomJson(place.station, roomId);
    return contentJson
      ? [
          {
            key: JSON.stringify([stationId, planRevision, roomId]),
            stationId,
            planId,
            planRevision,
            roomId,
            contentJson,
          },
        ]
      : [];
  });
}
