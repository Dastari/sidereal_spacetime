import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {} }));
vi.mock("./armoury", () => ({ eraseTestItems: () => {} }));
vi.mock("./station-power", () => ({
  stepStationPower: () => {},
  stationPower: () => ({
    room: () => ({ level: "mains", sinceMicros: 0n }),
    door: () => ({ level: "mains", sinceMicros: 0n }),
    link: () => ({ level: "mains", sinceMicros: 0n }),
    supply: () => 1,
  }),
}));
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  learnRooms,
  NOTHING_KNOWN,
  stationMapRooms,
} from "@sidereal/sim/station-map";
import { removeCharacterRuleData } from "./rules/quests";
import { onStationLeave } from "./station-hooks";
import {
  forgetLook,
  learnStationRooms,
  ownStationMaps,
  stepStationMaps,
  takeStationMap,
} from "./station-map";
import { HALL, MEDICAL, STATION, stationWorld } from "./station-test-world";

const KIOSK = KEYSTONE_PLAN.fixtures.find(
  ({ kind, room }) => kind === "map-kiosk" && room === "arrivals",
)!;
const STAFF_CONSOLE = KEYSTONE_PLAN.fixtures.find(
  ({ kind, room }) => kind === "power-console" && room === "director",
)!;
let w: ReturnType<typeof stationWorld>;
beforeEach(() => {
  // A new world, but the module keeps who looked where.
  for (const id of ["c1", "c2", "c3"]) forgetLook(id);
  w = stationWorld();
  w.add(1, HALL);
  w.add(2, MEDICAL);
});
/** Only the maps: that the world step calls them is played in the smoke run. */
const run = (ms: number) => {
  for (let t = 0; t < ms; t += 50) {
    w.ctx.timestamp = {
      microsSinceUnixEpoch: w.ctx.timestamp.microsSinceUnixEpoch + 50_000n,
    };
    stepStationMaps(w.ctx, STATION);
  }
};
const map = (n: number) => ownStationMaps(w.as(n))[0]!;
const stand = (n: number, at: { deck: number; at: [number, number] }) => {
  const [x, y] = at.at;
  Object.assign(w.db.character.id.find(`c${n}`), {
    localX: x + 0.8,
    localY: y,
  });
  w.db.stationVisit.characterId.find(`c${n}`).deck = at.deck;
};

describe("what a character learns of a station", () => {
  it("has the rooms they look into, and by name those on the signs near them", () => {
    run(500);
    const { seen, told } = map(1);
    expect(seen).toContain("arrivals");
    expect(seen.length).toBeLessThan(12);
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((id: string) => seen.includes(id))).toEqual([]);
    expect(seen).not.toContain("medical");
  });
  it("has another room as soon as they are in it", () => {
    run(500);
    stand(1, { deck: 2, at: MEDICAL });
    run(500);
    expect(map(1).seen).toEqual(
      expect.arrayContaining(["arrivals", "medical"]),
    );
  });
  it("shows a player only what their own character knows", () => {
    run(500);
    expect(map(2).seen).toContain("medical");
    expect(map(2).seen).not.toContain("arrivals");
    expect(ownStationMaps(w.as(3))).toEqual([]);
  });
  it("writes nothing while nothing is new, and remembers after they left", () => {
    run(1_000);
    const { characterStationMap: rows } = w.db,
      { writes } = rows,
      known = map(1);
    run(4_000);
    expect(rows.writes).toBe(writes);
    onStationLeave(w.ctx, "c1", STATION);
    expect(map(1)).toEqual(known);
  });
});

describe("the map of a kiosk", () => {
  const take = (n: number, fixtureId: string) =>
    takeStationMap(w.as(n), { fixtureId });
  it("adds every public place, and no staff area", () => {
    stand(1, KIOSK);
    take(1, KIOSK.id);
    const { seen } = map(1);
    expect(stationMapRooms(KEYSTONE_PLAN, "public")).toEqual(
      expect.arrayContaining(seen),
    );
    expect(seen).toContain("medical");
    expect(seen).not.toContain("vault");
  });
  it("adds the staff areas at a computer that stands in one", () => {
    stand(1, STAFF_CONSOLE);
    take(1, STAFF_CONSOLE.id);
    expect(map(1).seen).toEqual(expect.arrayContaining(["vault", "medical"]));
  });
  it("gives nothing from afar, from another deck or from a thing without a map", () => {
    const shelf = KEYSTONE_PLAN.fixtures.find(
      ({ kind }) => kind === "sign-hanging",
    )!;
    expect(() => take(2, KIOSK.id)).toThrow(/closer/);
    stand(1, { ...KIOSK, deck: 3 });
    expect(() => take(1, KIOSK.id)).toThrow();
    expect(() => take(1, shelf.id)).toThrow(/no map/);
    expect(w.db.characterStationMap.rows.size).toBe(0);
  });
});

describe("a secret room", () => {
  const plan = {
    ...KEYSTONE_PLAN,
    rooms: KEYSTONE_PLAN.rooms.map((r) =>
      r.id === "food" ? { ...r, secret: true } : r,
    ),
  };
  it("is on no map that anybody gives out, and comes only by being found", () => {
    for (const scope of ["public", "staff"] as const)
      expect(stationMapRooms(plan, scope)).not.toContain("food");
    expect(learnRooms(plan, NOTHING_KNOWN, { told: ["food"] })).toBeUndefined();
    expect(learnRooms(plan, NOTHING_KNOWN, { seen: ["food"] })?.seen).toEqual([
      "food",
    ]);
  });
});

it("another part can tell of a place once, or give the whole map, and it goes with the character", () => {
  const tell = () =>
    learnStationRooms(w.ctx, "c1", STATION, {
      told: ["hotel", "no-such-room"],
    });
  expect(tell()).toBe(true);
  expect(map(1).told).toEqual(["hotel"]);
  expect(tell()).toBe(false);
  learnStationRooms(w.ctx, "c1", STATION, { all: "public" });
  expect(map(1).seen).toContain("medical");
  learnStationRooms(w.ctx, "c2", STATION, { told: ["hotel"] });
  removeCharacterRuleData(w.ctx, "c1");
  expect(
    [...w.db.characterStationMap.rows.values()].map((r) => r.characterId),
  ).toEqual(["c2"]);
});
