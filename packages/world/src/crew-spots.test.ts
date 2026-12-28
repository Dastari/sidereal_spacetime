import { expect, test } from "vitest";
import { createWorldTestContext } from "./module-test-harness";
import { placedContext } from "./character-place";
import {
  crewInRoom,
  crewSeenFrom,
  forgetCrewSpot,
  syncCrewSpot,
} from "./crew-spots";
import { rememberingRows } from "./step-memory";

test("five groups can read one room once and see moves, doors, station changes and departures", () => {
  const { harness, operatorAuth } = createWorldTestContext();
  harness.withReducerTx(operatorAuth, ({ db, sender }) => {
    let scans = 0;
    const observed = Object.create(db, {
      crewSpot: {
        value: {
          ...db.crewSpot,
          by_room: {
            filter(key: [string, string]) {
              scans++;
              return db.crewSpot.by_room.filter(key);
            },
          },
        },
      },
    }) as typeof db;
    const read = (room: string, station = "port") => [
      ...crewInRoom(placedContext({ db: observed }).db, station, room),
    ];
    const body = {
      id: "walker",
      owner: sender,
      name: "A",
      shipId: "port",
      localX: 1,
      localY: 2,
      connected: true,
      sprinting: false,
    };
    const visit = {
      characterId: body.id,
      stationId: "port",
      owner: sender,
      deck: 0,
      z: 0,
      linkId: "",
      revision: 1n,
      visitId: "visit",
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      hangarId: "",
    };
    const stand = (room: string, near: string[] = []) =>
      syncCrewSpot(db, body, visit, room, near);
    // No mark before the first write.
    expect(read("hall")).toEqual([]);
    stand("hall");
    for (let i = 0; i < 5; i++) {
      const [row] = read("hall");
      expect(row?.localX).toBe(1);
      expect(Reflect.set(row!, "localX", 99)).toBe(false);
    }
    expect(scans).toBe(2);
    stand("hall");
    expect(read("hall")[0]?.localX).toBe(1);
    expect(scans).toBe(2);
    rememberingRows(db, () => {
      body.localX = 3;
      stand("hall");
      body.localX = 4;
      stand("hall");
    });
    expect(read("hall")[0]?.localX).toBe(4);
    expect(scans).toBe(3);
    stand("lock");
    expect(read("hall")).toEqual([]);
    expect(read("lock")).toHaveLength(1);
    stand("", ["hall", "lock"]);
    expect(read("lock")).toEqual([]);
    expect(
      crewSeenFrom(placedContext({ db: observed }).db, "port", [
        "hall",
        "lock",
      ]),
    ).toHaveLength(1);
    stand("hall");
    expect(read("hall")).toHaveLength(1);
    body.shipId = visit.stationId = "another";
    stand("hall");
    expect(read("hall")).toEqual([]);
    expect(read("hall", "another")).toHaveLength(1);
    forgetCrewSpot(db, body.id);
    expect(read("hall", "another")).toEqual([]);
  });
});
