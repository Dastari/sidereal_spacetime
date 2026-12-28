import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {} }));
// First: it must be the one that loads station-ways, or it gets the real one instead of the mock below.
import { onStationLeave } from "./station-hooks";
import { stationScreens } from "@sidereal/content/station-screens";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import { stationStructure } from "@sidereal/sim/station-structure";
import {
  checkScreenWatchers,
  mayShow,
  ownScreenFeeds,
  stepScreenFeeds,
  switchScreenCamera,
  visibleScreenLooks,
  visibleScreenPeople,
} from "./screen-feeds";
import { STATION, stationWorld } from "./station-test-world";

vi.mock("./station-ways", async (original) => ({
  ...(await original<object>()),
  stepStationWaysFor: () => {},
}));
let dark = new Set<string>();
vi.mock("./station-power", () => ({
  stepStationPower: () => {},
  stationPower: () => ({
    room: (id: string) => ({ level: dark.has(id) ? "emergency" : "mains" }),
    door: () => ({ level: "mains" }),
    link: () => ({ level: "mains" }),
    supply: () => 1,
  }),
}));
vi.mock("./armoury", () => ({ eraseTestItems: () => {} }));

type At = [x: number, y: number, deck: number];
const station = stationStructure("keystone", 3)!,
  WALL = "screen-hq-wall",
  BOARD = "screen-atrium-north",
  /** Before the wall of screens, and in rooms of the cameras that stay on it. */
  AT_WALL: At = [88, 45, 3],
  POST: At = [134, 103, 2],
  VAULT: At = [72, 66, 2],
  MEDICAL: At = [94, 52, 2];
let w: ReturnType<typeof stationWorld>;
function put(n: number, [x, y, deck]: At) {
  const id = `c${n}`;
  if (!w.db.character.id.find(id)) w.add(n, [x, y]);
  const body = w.db.character.id.find(id),
    visit = w.db.stationVisit.characterId.find(id);
  w.db.character.id.update({ ...body, localX: x, localY: y });
  w.db.stationVisit.characterId.update({ ...visit, deck, linkId: "" });
}
const seen = (n: number) =>
    visibleScreenPeople(w.as(n))
      .map(({ characterId }) => characterId)
      .sort(),
  feeds = (n: number) => ownScreenFeeds(w.as(n)),
  feed = (n: number, slot: number) => feeds(n).find((f) => f.slot === slot);
beforeEach(() => {
  dark = new Set();
  w = stationWorld();
  put(1, AT_WALL);
  put(2, POST);
  w.run(300);
});

describe("who may watch", () => {
  test("whoever stands before the wall sees the rooms of its cameras and no other", () => {
    put(3, VAULT);
    put(4, MEDICAL);
    w.run(300);
    expect(seen(1)).toEqual(["c2", "c3"]);
    expect(visibleScreenLooks(w.as(1)).map((r) => r.characterId)).toEqual([
      "c2",
      "c3",
    ]);
    // Not a name, and nothing about what they carry.
    expect(Object.keys(visibleScreenPeople(w.as(1))[0]!).sort()).toEqual([
      "characterId",
      "crouched",
      "elevationM",
      "sprinting",
      "x",
      "y",
    ]);
    for (const n of [2, 3, 4]) expect(feeds(n)).toEqual([]);
  });

  test.each<[string, () => void]>([
    ["in the next room", () => put(1, [110, 45, 3])],
    ["on the deck below", () => put(1, [88, 45, 2])],
    ["too far away", () => put(1, [103, 37.5, 3])],
    [
      "dead",
      () => w.db.characterVitals.insert({ characterId: "c1", state: "dead" }),
    ],
    [
      "gone from the game",
      () =>
        w.db.character.id.update({
          ...w.db.character.id.find("c1"),
          connected: false,
        }),
    ],
    ["at a wall without power", () => (dark = new Set(["hq"]))],
    ["no longer on the station", () => onStationLeave(w.ctx, "c1", STATION)],
  ])("nobody who is %s, from the end of that step on", (_, change) => {
    expect(seen(1)).toEqual(["c2"]);
    change();
    if (_ === "no longer on the station")
      w.db.stationVisit.characterId.delete("c1");
    checkScreenWatchers(w.ctx);
    expect(seen(1)).toEqual([]);
    w.run(300);
    expect(w.db.stationScreenWatch.characterId.find("c1")).toBeUndefined();
    expect(feeds(1)).toEqual([]);
    expect(seen(1)).toEqual([]);
    expect(visibleScreenLooks(w.as(1))).toEqual([]);
  });

  test("who leaves the room of the camera is gone at its next look, and never seen outside it", () => {
    const [before] = visibleScreenPeople(w.as(1));
    put(2, MEDICAL);
    expect(visibleScreenPeople(w.as(1))).toEqual([before]);
    w.run(300);
    expect(seen(1)).toEqual([]);
  });

  test("nobody sees themselves on a picture, others do", () => {
    // Before the board in the Atrium that shows the Atrium.
    const wall = stationScreens("keystone").find(({ id }) => id === WALL)!;
    switchScreenCamera(w.as(1), {
      ...{ screenId: wall.id, slot: 0, cameraId: "cam-hq-1" },
    });
    put(3, [87, 47, 3]);
    w.run(300);
    expect(seen(1)).toEqual(["c2", "c3"]);
    expect(seen(3)).toEqual(["c1", "c2"]);
  });

  test("a ship's own hangar is no part of the station, for who watches and who is seen", () => {
    const inOwnHangar = (n: number, hangarId: string) =>
      w.db.stationVisit.characterId.update({
        ...w.db.stationVisit.characterId.find(`c${n}`),
        hangarId,
      });
    inOwnHangar(2, "hangar-1");
    w.run(300);
    expect(seen(1)).toEqual([]);
    expect(w.db.stationScreenWatch.characterId.find("c1").people).toEqual([]);
    inOwnHangar(2, "");
    w.run(300);
    expect(seen(1)).toEqual(["c2"]);
    inOwnHangar(1, "hangar-1");
    checkScreenWatchers(w.ctx);
    w.run(300);
    expect(feeds(1)).toEqual([]);
  });

  test("a drill takes public feeds and their people away until it ends, the watch stays live", () => {
    put(3, [122, 98, 2]);
    w.run(300);
    const camera = feed(3, 0)!.cameraId,
      eye = cameraEyes(station).get(camera)!;
    put(4, [eye.x, eye.y, eye.deck]);
    w.run(300);
    expect(seen(3)).toContain("c4");
    w.db.stationState.insert({
      stationId: STATION,
      level: "evacuation",
      drill: true,
      danger: [],
      closed: [],
    });
    checkScreenWatchers(w.ctx);
    expect(feeds(3)).toEqual([]);
    expect(seen(3)).toEqual([]);
    expect(visibleScreenLooks(w.as(3))).toEqual([]);
    w.run(300);
    expect(feeds(3)).toEqual([]);
    expect(seen(1)).toContain("c2");
    w.db.stationState.stationId.delete(STATION);
    w.run(300);
    expect(seen(3)).toContain("c4");
  });

  test("a public screen shows public rooms and nothing else, and nobody switches it", () => {
    const board = stationScreens("keystone").find(({ id }) => id === BOARD)!;
    for (const screen of stationScreens("keystone"))
      for (const { camera, cycle = [] } of screen.slots)
        for (const id of [camera, ...cycle])
          expect(mayShow(station, screen), `${screen.id} ${id}`).toContain(id);
    expect(mayShow(station, board)).not.toContain("cam-vault-1");
    expect(mayShow(station, board)).not.toContain("cam-hq-1");
    put(2, [122, 98, 2]);
    w.run(300);
    expect(feeds(2)).toHaveLength(1);
    expect(() =>
      switchScreenCamera(w.as(2), {
        screenId: BOARD,
        slot: 0,
        cameraId: "cam-lounge-1",
      }),
    ).toThrow("cannot be switched");
  });
});

test("a live camera shows only patrol shapes in its own room, until the watcher leaves", () => {
  const patrol = { droneType: "trooper", x: POST[0], y: POST[1], yaw: 1 };
  const drone = {
    ...patrol,
    id: "patrol",
    arenaId: STATION + "/watch:arrivals",
    health: 50,
    raysJson: "private",
  };
  const sample = () => {
    w.ctx.timestamp = {
      microsSinceUnixEpoch: w.ctx.timestamp.microsSinceUnixEpoch + 250_000n,
    };
    stepScreenFeeds(w.ctx, STATION);
  };
  w.db.stationDrone.insert(drone);
  sample();
  expect(feed(1, 2)?.drones).toEqual([patrol]);
  expect(feeds(2)).toEqual([]);
  w.db.stationDrone.id.update({ ...drone, x: 117, y: 108.8 });
  sample();
  expect(feed(1, 2)?.drones).toEqual([]);
  put(1, MEDICAL);
  checkScreenWatchers(w.ctx);
  expect(feeds(1)).toEqual([]);
});

test("a broken camera and one in a dark room show nobody", () => {
  w.db.stationCameraFault.insert({
    id: `${STATION}/cam-security-1`,
    stationId: STATION,
    cameraId: "cam-security-1",
    health: 0,
    brokenUntilMs: 1e15,
  });
  put(3, VAULT);
  w.run(300);
  expect(feed(1, 2)).toMatchObject({
    cameraId: "cam-security-1",
    state: "no-signal",
  });
  expect(seen(1)).toEqual(["c3"]);
  dark = new Set(["vault"]);
  w.run(300);
  expect(seen(1)).toEqual([]);
});

test("somebody at the wall chooses what it shows, for everybody there", () => {
  put(3, [87, 47, 3]);
  put(4, MEDICAL);
  const choose = (n: number, cameraId: string, slot = 0) =>
    switchScreenCamera(w.as(n), { screenId: WALL, slot, cameraId });
  expect(() => choose(2, "cam-medical-1")).toThrow("Go to the screen");
  expect(() => choose(1, "cam-nowhere")).toThrow("does not show");
  expect(() => choose(1, "cam-medical-1", 9)).toThrow("cannot be switched");
  choose(1, "cam-medical-1");
  w.run(300);
  expect(seen(1)).toEqual(["c2", "c4"]);
  expect(seen(3)).toEqual(["c2", "c4"]);
  // A small one stays with what it came with, and needs no row for that.
  choose(1, "cam-medical-1", 1);
  expect(w.db.stationScreenPick.rows.size).toBe(2);
  choose(3, "cam-vault-1", 1);
  expect(w.db.stationScreenPick.rows.size).toBe(1);
});

test("a briefing panel goes from place to place, holds what somebody chose, and then goes on", () => {
  const PANEL = "screen-ready-brief",
    { cycle } = stationScreens("keystone").find(({ id }) => id === PANEL)!
      .slots[0]!,
    choose = (cameraId: string) =>
      switchScreenCamera(w.as(1), { screenId: PANEL, slot: 0, cameraId });
  put(1, [106, 46, 2]);
  const shown = new Set<string>();
  for (let i = 0; i < cycle!.length; i++) {
    w.run(8_000);
    shown.add(feed(1, 0)!.cameraId);
  }
  expect([...shown].sort()).toEqual([...cycle!].sort());
  // A room for everybody shows rooms for everybody.
  expect(() => choose("cam-vault-1")).toThrow("does not show");
  choose("cam-medical-1");
  for (let i = 0; i < 6; i++) {
    w.run(20_000);
    expect(feed(1, 0)!.cameraId).toBe("cam-medical-1");
  }
  w.run(80_000);
  expect(cycle).toContain(feed(1, 0)!.cameraId);
});

test("while people walk, the camera writes one row for its room, whoever watches", () => {
  put(3, [87, 47, 3]);
  w.run(300);
  const { stationScreenWatch, stationScreenRoom } = w.db,
    before = [stationScreenWatch.writes, stationScreenRoom.writes];
  for (let i = 0; i < 10; i++) {
    put(2, [131 + i, 103, 2]);
    put(1, [88 - i * 0.2, 45, 3]);
    w.run(250);
  }
  expect(stationScreenWatch.writes).toBe(before[0]);
  expect(stationScreenRoom.writes).toBe(before[1]! + 10);
  expect(visibleScreenPeople(w.as(1))).toMatchObject([
    { characterId: "c2", x: 140, y: 103 },
  ]);
  // Both go: nothing is left of what they saw.
  put(1, [110, 45, 3]);
  put(3, [110, 45, 3]);
  w.run(300);
  expect(stationScreenWatch.rows.size + stationScreenRoom.rows.size).toBe(0);
});
