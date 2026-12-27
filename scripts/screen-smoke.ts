/**
 * The wall of screens in the Security HQ over real websockets (#1761): whoever
 * stands before it gets the people in the rooms of its cameras and nobody else,
 * and loses them with the step away from it. Somebody aboard a ship gets nothing.
 */
import assert from "node:assert/strict";
import { stationScreens } from "../packages/content/src/station-screens";
import { tables } from "../packages/net/src/generated";
import { cameraEyes } from "../packages/sim/src/station-cameras";
import { stationPageScreens } from "../packages/sim/src/page-screens";
import { stationStructure } from "../packages/sim/src/station-structure";
import {
  leaveStationCleanly,
  placeKeystone,
  putAboard,
  stationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];

export async function screenSmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  put: (characterId: string, x: number, y: number) => void,
) {
  const guard = await stationPlayer(client, wait, "Screen Check"),
    seen = await stationPlayer(client, wait, "Picture Check"),
    outside = await stationPlayer(client, wait, "Ship Check"),
    all = [guard, seen, outside],
    station = stationStructure("keystone", 3)!,
    wall = stationScreens("keystone").find(
      ({ id }) => id === "screen-hq-wall",
    )!;
  try {
    const ship = guard.c.db.visibleShipMotion.shipId.find(
      guard.actor().shipId,
    )!;
    placeKeystone(
      operator,
      ship,
      ship.systemId,
      all.map((p) => p.actor().id),
    );
    await wait(
      () => all.every((p) => p.c.db.visibleStations.count() === 1n),
      "station seen",
    );
    let ready = 0;
    for (const p of all)
      p.c
        .subscriptionBuilder()
        .onApplied(() => ready++)
        .subscribe([
          tables.ownScreenFeeds,
          tables.visibleBusyScreens,
          tables.visibleScreenPeople,
          tables.visibleScreenLooks,
        ]);
    await wait(() => ready === all.length, "screens read");
    const { stationId } = [...guard.c.db.visibleStations.iter()][0]!,
      feeds = (p = guard) => [...p.c.db.ownScreenFeeds.iter()],
      people = (p = guard) => [...p.c.db.visibleScreenPeople.iter()],
      looks = (p = guard) => [...p.c.db.visibleScreenLooks.iter()];
    await putAboard(operator, seen, wait, stationId, "security");
    await putAboard(operator, guard, wait, stationId, "hq");
    put(guard.actor().id, 88, 45.1);
    await wait(() => feeds().length === wall.slots.length, "pictures come up");
    await wait(() => people().length === 1, "somebody on a picture");
    assert.equal(people()[0]!.characterId, seen.actor().id);
    await wait(() => looks().length === 1, "and how they look");
    // Nobody else learns anything, and the names stay unknown.
    for (const p of [seen, outside]) {
      if (p === seen) await wait(() => !people(p).length, "no picture there");
      assert.equal(people(p).length, 0);
      assert.equal(looks(p).length, 0);
    }
    assert(!("name" in people()[0]!));
    // They walk, and the picture follows.
    const from = people()[0]!;
    put(seen.actor().id, seen.at()[0] + 1.5, seen.at()[1]);
    await wait(
      () => Math.abs((people()[0]?.x ?? from.x) - from.x) > 1,
      "the picture moves",
    );
    // Out of the rooms of its cameras: gone.
    await putAboard(operator, seen, wait, stationId, "wharf");
    const watched = new Set(
      wall.slots.map(({ camera }) => cameraEyes(station).get(camera)!.room),
    );
    assert(!watched.has("wharf"));
    await wait(() => !people().length && !looks().length, "nobody on it");
    // Another camera for the large picture, chosen at the wall.
    const wharf = [...cameraEyes(station).values()].find(
      ({ room }) => room === "wharf",
    );
    if (wharf) {
      const slot = wall.slots.findIndex(({ main }) => main);
      await assert.rejects(
        async () =>
          seen.c.reducers.switchScreenCamera({
            screenId: wall.id,
            slot,
            cameraId: wharf.id,
          }),
        "not from another room",
      );
      await guard.c.reducers.switchScreenCamera({
        screenId: wall.id,
        slot,
        cameraId: wharf.id,
      });
      await wait(() => people().length === 1, "the other camera shows them");
    }
    // Away from the wall. From then on not one place of anybody may come.
    let after = 0;
    guard.c.db.visibleScreenPeople.onInsert(() => after++);
    await putAboard(operator, guard, wait, stationId, "wharf");
    await wait(() => !feeds().length && !people().length, "the wall is left");
    after = 0;
    for (let i = 0; i < 8; i++) {
      put(seen.actor().id, seen.at()[0] + (i % 2 ? 0.4 : -0.4), seen.at()[1]);
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(after, 0, "no place after the wall was left");
    // A neighbour sees one lamp with no identity or content. A remote observer
    // cannot light it, and the subscription loses the lamp on leaving.
    const panel = stationScreens("keystone").find(
      (s) => s.id === "screen-ready-brief",
    )!;
    const screenId = panel.id,
      angle = (panel.facingDeg * Math.PI) / 180;
    const busy = () => [...seen.c.db.visibleBusyScreens.iter()];
    await assert.rejects(outside.c.reducers.setScreenUse({ screenId }));
    for (const [i, p] of [guard, seen].entries()) {
      await putAboard(operator, p, wait, stationId, panel.room);
      put(
        p.actor().id,
        panel.at[0] + Math.sin(angle) * (1 + i),
        panel.at[1] + Math.cos(angle) * (1 + i),
      );
    }
    await guard.c.reducers.setScreenUse({ screenId });
    await wait(() => busy().length === 1, "the panel lights up");
    assert.deepEqual(busy(), [{ screenId }]);
    assert.equal(outside.c.db.visibleBusyScreens.count(), 0n);
    await putAboard(operator, seen, wait, stationId, "wharf");
    await wait(() => !busy().length, "no lamp outside sight");
    await putAboard(operator, seen, wait, stationId, panel.room);
    await wait(() => busy().length === 1, "the panel is still in use");
    await putAboard(operator, guard, wait, stationId, "wharf");
    await wait(() => !busy().length, "leaving frees the panel");
    // A fitted counter glass uses the counter's reach. The bedside panel
    // shares the same anonymous lamp, never the user's readings.
    const places = stationPageScreens(station);
    for (const glass of [
      places.find((p) => p.id === "page:kiosk-1")!,
      places.find((p) => p.page === "vitals")!,
    ]) {
      const screenId = glass.id;
      await assert.rejects(outside.c.reducers.setScreenUse({ screenId }));
      await putAboard(operator, guard, wait, stationId, glass.room);
      const angle = (glass.facingDeg * Math.PI) / 180;
      put(
        guard.actor().id,
        glass.at[0] + Math.sin(angle) * 0.9,
        glass.at[1] + Math.cos(angle) * 0.9,
      );
      await guard.c.reducers.setScreenUse({ screenId });
      await guard.c.reducers.setScreenUse({ screenId: "" });
    }
    await assert.rejects(
      guard.c.reducers.setScreenUse({
        screenId: "station:machine:missing#missing",
      }),
    );
    return { pictures: wall.slots.length, switched: !!wharf };
  } finally {
    for (const p of [guard, seen]) await leaveStationCleanly(operator, p, wait);
    for (const p of all) p.c.disconnect();
  }
}
