import type { DbConnection } from "@sidereal/net";
import { hearPeople } from "@sidereal/content/npcs";
import type {
  StationPost,
  StationKeeper,
} from "@sidereal/content/station-posts";
import type {
  StationFixture,
  StationRoom,
} from "@sidereal/content/station-plan";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import {
  hostedStation,
  type StationBlocker,
} from "@sidereal/sim/station-structure";
import { visitorRooms } from "@sidereal/sim/station-blueprint";

type RoomRow = Pick<
  ReturnType<DbConnection["db"]["ownStationRooms"]["iter"]> extends Iterable<
    infer Row
  >
    ? Row
    : never,
  "stationId" | "planId" | "planRevision" | "roomId" | "contentJson"
>;
/** The shell and rooms can arrive in either order. Only a first visit to a
 * room of this immutable revision changes the collision and paint inputs. */
export function addStationRooms(rows: Iterable<RoomRow>) {
  for (const ref of rows) {
    const { roomId } = ref,
      station = hostedStation(ref);
    if (!station) continue;
    const { plan, furnish } = station,
      loaded = visitorRooms(plan),
      room = station.rooms.get(roomId);
    if (!loaded || loaded.has(roomId) || !room || !furnish) continue;
    const data = JSON.parse(ref.contentJson) as {
      room: Partial<StationRoom>;
      fixtures: StationFixture[];
      replacesFurniture: boolean;
      furniture?: StationFurnish["rooms"][string];
      hung?: StationFurnish["hung"][string];
      high?: StationFurnish["high"][string];
      goods: StationFurnish["goods"];
      blockers: StationBlocker[];
      posts: StationPost[];
      keepers: StationKeeper[];
    };
    const deck = station.decks.get(room.deck)!;
    Object.assign(room, data.room);
    Object.assign(
      plan.rooms.find((r) => r.id === roomId)!,
      data.room,
    );
    plan.fixtures.push(...data.fixtures);
    if (data.furniture) furnish.rooms[roomId] = data.furniture;
    if (data.hung) furnish.hung[roomId] = data.hung;
    if (data.high) furnish.high[roomId] = data.high;
    Object.assign(furnish.goods, data.goods);
    if (data.posts.length || data.keepers.length) {
      plan.people = {
        posts: [...(plan.people?.posts ?? []), ...data.posts],
        keepers: [...(plan.people?.keepers ?? []), ...data.keepers],
      };
      hearPeople(plan);
    }
    deck.blockers = deck.blockers
      .filter(
        (b) =>
          b.room !== roomId ||
          (!data.replacesFurniture && b.kind === "furnish"),
      )
      .concat(data.blockers);
    loaded.add(roomId);
  }
}
