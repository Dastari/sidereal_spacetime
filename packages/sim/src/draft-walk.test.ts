import { expect, test } from "vitest";
import { EDITABLE_PREFAB_SHIPS, SHIP_PLANS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { walkShipDraft, walkStationDraft, type DraftWalk } from "./draft-walk";
import { compileStation } from "./station-structure";

const catalog = defaultPrefabComponentCatalog(),
  WREN = [...EDITABLE_PREFAB_SHIPS, ...SHIP_PLANS].find(
    (p) => p.id === "fed.s.wren-plan",
  )!;
const walkFor = (walk: DraftWalk, way: [number, number], seconds: number) => {
  for (let i = 0; i < seconds * 20; i++) walk.step(way);
  return walk.at;
};

test("somebody who walks through a ship draft stops at its walls", () => {
  const walk = walkShipDraft(WREN, catalog)!,
    start = walk.at;
  // One step is as long as in the game: 4.8 m a second.
  const first = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].map((way) => {
    const one = walkShipDraft(WREN, catalog)!;
    one.step(way as [number, number]);
    return Math.hypot(one.at.x - start.x, one.at.y - start.y);
  });
  expect(Math.max(...first)).toBeCloseTo(0.24, 5);
  const far = walkFor(walk, [1, 0], 60);
  // A minute would be 288 m: the hull holds them.
  expect(far.x - start.x).toBeLessThan(40);
  expect(walkFor(walk, [1, 0], 1)).toEqual(far);
});

test("doors of a station draft open for whoever walks through it", () => {
  const station = compileStation(KEYSTONE_PLAN),
    room = station.plan.rooms.find((r) => r.id === "atrium")?.id,
    walk = walkStationDraft(station, room)!;
  expect(walk.room).not.toBe("");
  const door = [...station.decks.get(walk.at.deck)!.openings].find(
    ({ kind, passable }) => kind === "sliding" && passable,
  );
  expect(door).toBeDefined();
  // Through the nearest automatic door of the deck, and out on the other side.
  const opened = new Set<string>();
  for (const way of [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
    [1, 1],
    [-1, 1],
  ] as [number, number][])
    for (let i = 0; i < 400; i++) {
      walk.step(way);
      for (const [id, { open }] of walk.ways!.doors) if (open) opened.add(id);
    }
  expect(opened.size).toBeGreaterThan(0);
});

test("the walk begins in the room that was picked", () => {
  const station = compileStation(KEYSTONE_PLAN),
    room = station.plan.rooms.find(
      (r) => r.deck !== 2 && r.access === "staff" && r.rect[2] - r.rect[0] > 6,
    )!;
  expect(walkStationDraft(station, room.id)!.room).toBe(room.name);
});
