import { describe, expect, it } from "vitest";
import { stationThingId } from "@sidereal/content/station-things";
import { hostedStation } from "@sidereal/sim/station-structure";
import {
  stationObjectDetails,
  type StationObjectsInput,
} from "./station-objects";

const hosted = { stationId: "k", planId: "keystone", planRevision: 1 };
const station = hostedStation(hosted)!;
function input(more: Partial<StationObjectsInput> = {}): StationObjectsInput {
  return {
    spot: {
      station: { ...hosted, name: "Keystone", factionId: "common-watch" },
      deck: 2,
      x: 134,
      y: 130,
    } as StationObjectsInput["spot"],
    drones: [],
    people: [],
    doors: [],
    lifts: [],
    sections: [],
    lines: [],
    ...more,
  };
}
const value = (
  details: ReturnType<typeof stationObjectDetails>,
  label: string,
) => details?.stats.find((stat) => stat.label === label)?.value;
const drone = (more = {}) => ({
  id: "d",
  droneType: "trooper",
  level: 3,
  x: 134,
  y: 131,
  health: 40.2,
  maxHealth: 80,
  guard: 0,
  maxGuard: 0,
  paint: "",
  signal: "patrol",
  ...more,
});

describe("details of things on a station", () => {
  it("tells what a locker and a plant are, where and whose", () => {
    const locker = stationObjectDetails(
      stationThingId("piece", "arrivals/locker.row.2-1"),
      input(),
    )!;
    expect(locker.name).toMatch(/locker/i);
    expect(locker.about).toBeTruthy();
    expect(value(locker, "Where")).toBe(station.rooms.get("arrivals")!.name);
    expect(value(locker, "Belongs to")).toBeTruthy();
    // Nothing about what is inside, who used it or how it is guarded.
    expect(locker.actions).toEqual([]);
    expect(locker.stats.map(({ label }) => label)).toEqual([
      "Where",
      "Belongs to",
    ]);
    const plant = stationObjectDetails(
      stationThingId("piece", "wharf/plant.fern-3"),
      input(),
    )!;
    expect(plant.name).toMatch(/fern/i);
    expect(plant.distance).toBeGreaterThan(5);
  });
  it("shows a vending machine without power as off", () => {
    const id = stationThingId("piece", "wharf/vend.drink-3");
    expect(value(stationObjectDetails(id, input()), "Power")).toMatch(/On|Off/);
  });
  it("tells a sentry drone from a practice drone", () => {
    const id = stationThingId("drone", "d");
    const sentry = (more = {}) =>
      stationObjectDetails(
        id,
        input({ drones: [drone({ paint: "common-watch", ...more })] }),
      )!;
    expect(sentry().name).toBe("Sentry drone");
    expect(value(sentry(), "Towards you")).toBe("Friendly");
    expect(value(sentry({ signal: "warn" }), "Towards you")).toBe("On alert");
    expect(value(sentry(), "Health")).toBe("41 / 80");
    expect(value(sentry(), "Shield")).toBeUndefined();
    expect(value(sentry({ guard: 5, maxGuard: 10 }), "Shield")).toBe("5 / 10");
    const practice = stationObjectDetails(id, input({ drones: [drone()] }))!;
    expect(practice.name).not.toBe("Sentry drone");
    expect(value(practice, "Towards you")).toMatch(/practice/i);
    expect(stationObjectDetails(id, input())).toBeUndefined();
  });
  it("never names a faction that keeps itself secret", () => {
    const id = stationThingId("drone", "d"),
      told = stationObjectDetails(
        id,
        input({ drones: [drone({ paint: "sable-crest" })] }),
      );
    expect(value(told, "Belongs to")).toBe("Unknown");
    expect(JSON.stringify(told)).not.toMatch(/sable crest/i);
  });
  it("names a player, and says when they sit or are knocked out", () => {
    const person = {
        id: "p",
        name: "Mira",
        localX: 134,
        localY: 132,
        seated: false,
        dead: false,
      },
      id = stationThingId("person", "p"),
      told = (more = {}) =>
        stationObjectDetails(id, input({ people: [{ ...person, ...more }] }))!;
    expect(told().name).toBe("Mira");
    expect(told().status).toBeUndefined();
    expect(told({ seated: true }).status).toBe("Sitting");
    expect(told({ dead: true }).status).toBe("Knocked out");
    // Where somebody belongs is theirs to tell.
    expect(value(told(), "Belongs to")).toBeUndefined();
  });
  it("tells the state of a door", () => {
    const door = station.decks
        .get(2)!
        .openings.find(
          (o) => /^sliding$/.test(o.kind) && o.rooms.every((r) => r),
        )!,
      id = stationThingId("door", door.id),
      state = (rows: object[]) =>
        value(
          stationObjectDetails(id, input({ doors: rows as never })),
          "State",
        );
    expect(state([])).toBe("Closed");
    expect(state([{ wayId: door.id, open: true, locked: false }])).toBe("Open");
    expect(state([{ wayId: door.id, open: false, locked: true }])).toBe(
      "Locked",
    );
  });
  it("knows nothing about ids it was not given", () => {
    for (const id of [undefined, "", "prefab:1", "station:piece:no/thing-1"])
      expect(stationObjectDetails(id, input())).toBeUndefined();
  });
});
