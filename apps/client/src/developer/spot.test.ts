import { expect, test } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { roomRows } from "@sidereal/sim/station-dress";
import { stationPostPlace, stationPosts } from "@sidereal/sim/station-posts";
import { compileStation } from "@sidereal/sim/station-structure";
import { stationSpot } from "./spot";

test("a press in a station means who works there, else what stands there, else the room", () => {
  const station = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH),
    post = stationPosts(KEYSTONE_PLAN).find((p) => "at" in p.place)!,
    p = stationPostPlace(station, post)!;
  expect(stationSpot(station, p.deck, [p.x + 0.2, p.y])).toMatchObject({
    post: post.id,
  });
  expect(stationSpot(station, p.deck, [-9999, 0])).toBeUndefined();

  // All over a few rooms: a piece is the one of its room at its place in the list.
  const found = new Set<string>();
  for (const room of [...station.rooms.values()].slice(0, 5)) {
    const xs = room.polygon.map(([x]) => x),
      ys = room.polygon.map(([, y]) => y);
    for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 1.1)
      for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 1.1) {
        const spot = stationSpot(station, room.deck, [x, y]);
        if (!spot?.pick) continue;
        found.add(spot.pick.kind);
        const at = station.rooms.get(spot.pick.id)!;
        expect(at.deck).toBe(room.deck);
        if (spot.pick.kind === "piece")
          expect(roomRows(KEYSTONE_PLAN, at.id)[spot.pick.piece]).toEqual(
            spot.row,
          );
        else expect(spot.name).toBe(at.name);
      }
  }
  expect([...found].sort()).toEqual(["piece", "room"]);
});
