/** What a character knows of a station, over real websockets (#1808): only their own client reads it, a
 * kiosk gives its map to whoever stands at it, and nothing is sent while nothing is new. */
import assert from "node:assert/strict";
import { mapSourceDistance, stationMapRooms } from "@sidereal/sim/station-map";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import type { stationPlayer } from "./station-smoke";
import { tables } from "../packages/net/src/generated";

type Player = Awaited<ReturnType<typeof stationPlayer>>;

export async function stationMapSmoke(
  p: Player,
  /** Somebody who has not been on the station. */
  other: Player,
  wait: Parameters<typeof stationPlayer>[1],
  put: (characterId: string, x: number, y: number) => void,
) {
  const station = stationStructure("keystone", 3)!,
    kiosk = station.plan.fixtures.find(
      ({ kind, room }) => kind === "map-kiosk" && room === "arrivals",
    )!,
    wing = station.plan.wings.find(({ id }) => id === kiosk.wing)!,
    [x, y] = wingToStation(wing, [kiosk.at[0] + 1.6, kiosk.at[1]]),
    map = () => [...p.c.db.ownStationMaps.iter()][0],
    ready = new Set<Player>();
  for (const player of [p, other])
    player.c
      .subscriptionBuilder()
      .onApplied(() => ready.add(player))
      .subscribe([tables.ownStationMaps]);
  await wait(() => ready.size === 2, "maps read");
  await wait(() => !!map()?.seen.includes("arrivals"), "the hall is known");
  const walked = map()!;
  assert(!walked.seen.includes("medical"), "a room they never saw");
  assert(walked.told.length > 0, "names read on signs");
  await assert.rejects(p.c.reducers.takeStationMap({ fixtureId: kiosk.id }));
  put(p.actor().id, x, y);
  await wait(
    () =>
      mapSourceDistance(station, kiosk, {
        deck: kiosk.deck,
        x: p.at()[0],
        y: p.at()[1],
      }) < 1.6,
    "at the kiosk",
  );
  await p.c.reducers.takeStationMap({ fixtureId: kiosk.id });
  const open = stationMapRooms(station.plan, "public");
  await wait(
    () => open.every((id) => map()?.seen.includes(id)),
    "every public place",
  );
  assert(!map()!.seen.includes("vault"), "no staff area at a public kiosk");
  let sent = 0;
  p.c.db.ownStationMaps.onUpdate(() => sent++);
  p.c.db.ownStationMaps.onInsert(() => sent++);
  await new Promise((done) => setTimeout(done, 2_000));
  assert.equal(sent, 0, "nothing new, nothing sent");
  assert.equal(other.c.db.ownStationMaps.count(), 0n, "only their own map");
  return {
    seen: walked.seen.length,
    told: walked.told.length,
    kiosk: open.length,
  };
}
