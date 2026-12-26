import { beforeEach, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import type { StationPlan } from "@sidereal/content/station-plan";
import { runAction } from "./rules/actions";
import { requireOpen } from "./station-shops";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import {
  DRILL_MS,
  ownStationState,
  setStationDrill,
  setStationState,
  stateSectionPower,
} from "./station-state";
import { stationPlaceOf } from "./station-visit";
import { lockDoor } from "./station-ways";
import { HALL, STATION, stationWorld, table } from "./station-test-world";
import { stationSections } from "@sidereal/sim/station-sections";

const HQ: [number, number] = [95.6, 52.4];
let w: ReturnType<typeof stationWorld>, plan: StationPlan;
const now = () => ownStationState(w.as(2))[0],
  doors = () =>
    w.db.stationDoorState
      .iter()
      .filter((d: { open: boolean }) => d.open)
      .map((d: { wayId: string }) => d.wayId);
beforeEach(() => {
  w = stationWorld();
  for (const name of ["Door", "Lift", "Gate"])
    w.db[`station${name}State`] = table("id", { by_station: "stationId" });
  w.db.stationRoomFight = table("id", { by_station: "stationId" });
  w.db.stationSectionPower = table("id", { by_station: "stationId" });
  w.db.stationShopState = table("shopKey");
  w.db.stationTester = table("owner");
  plan = w.structure().plan;
  // One of the staff in the security room, a visitor in the hall, somebody elsewhere.
  w.add(1, HQ);
  w.db.stationVisit.characterId.update({
    ...w.db.stationVisit.characterId.find("c1"),
    deck: 3,
    z: plan.deckPitchM,
  });
  w.db.stationTester.insert({ owner: w.db.character.id.find("c1").owner });
  w.add(2, HALL);
  w.add(3, HALL);
  w.db.stationVisit.characterId.delete("c3");
  w.db.character.id.update({
    ...w.db.character.id.find("c3"),
    shipId: "somewhere-else",
  });
});

test("a drill is called at its panel, opens the ways out, harms nobody and ends by itself", () => {
  expect(() => setStationDrill(w.as(2), { on: true })).toThrow(/drill panel/);
  setStationDrill(w.as(1), { on: true });
  expect(now()).toMatchObject({ level: "evacuation", drill: true });
  expect(now()).not.toHaveProperty("by");
  // Whoever is not here is told nothing.
  expect(ownStationState(w.as(3))).toEqual([]);
  w.run(200);
  expect(doors()).toContain("arrivals--wharf--2");
  // What is for staff does not stand open for everybody.
  const staff = new Set(
    plan.rooms.filter((r) => r.access === "staff").map((r) => r.id),
  );
  for (const id of doors()) {
    const door = plan.doors.find((d) => d.id === id)!;
    expect([id, staff.has(door.a) || staff.has(door.b)]).toEqual([id, false]);
  }
  const shop = STATION_SHOPS.find(
    (s) => s.planId === "keystone" && "room" in s.place && !s.closed,
  )!;
  const place = {
    ...stationPlaceOf(w.ctx, "c2")!,
    plan,
  } as unknown as Parameters<typeof requireOpen>[1];
  expect(() => requireOpen(w.ctx, place, shop)).toThrow(/Everybody out/);
  const writes = w.db.stationDoorState.writes;
  w.run(20_000);
  // Doors that stand open cost no writes.
  expect(w.db.stationDoorState.writes - writes).toBeLessThan(30);
  w.run(DRILL_MS);
  expect(now()).toMatchObject({
    ...{ level: "normal", before: "evacuation", drill: false },
  });
  w.run(20_000);
  expect(doors()).not.toContain("arrivals--wharf--2");
});

test("a drill gives way to the real thing, and cannot end it", () => {
  setStationDrill(w.as(1), { on: true });
  runAction(
    w.ctx,
    { do: "station-state", level: "evacuation", minutes: 2 },
    ...(["c2", STATION, ""] as const),
  );
  expect(now()).toMatchObject({ level: "evacuation", drill: false });
  expect(() => setStationDrill(w.as(1), { on: false })).toThrow(/not a drill/);
  expect(
    setStationState(w.ctx, STATION, { level: "normal", by: "drill" }),
  ).toBe(false);
  w.run(2 * 60_000 + 100);
  expect(now()!.level).toBe("normal");
});

test("a dark station is left, and a lock is a notice that names no staff door", () => {
  const sections = [...stationSections(plan)!.sections.keys()];
  const light = (level: string, some = sections) => {
    for (const sectionId of some) {
      const id = `${STATION}/${sectionId}`,
        motion = level === "mains",
        row = { id, stationId: STATION, sectionId, level, motion };
      w.db.stationSectionPower.id.delete(id);
      w.db.stationSectionPower.insert({ ...row, sinceMicros: 1n });
      stateSectionPower(w.ctx, STATION);
    }
  };
  light("emergency");
  expect(now()).toMatchObject({ level: "evacuation", drill: false });
  light("mains");
  expect(now()).toMatchObject({ level: "normal", closed: [] });

  const stand = (door: string) => {
    const { at, deck } = plan.doors.find(({ id }) => id === door)!;
    w.db.character.id.update({
      ...w.db.character.id.find("c1"),
      ...{ localX: at[0], localY: at[1] - 0.6 },
    });
    w.db.stationVisit.characterId.update({
      ...w.db.stationVisit.characterId.find("c1"),
      ...{ deck, z: (deck - 2) * plan.deckPitchM },
    });
    return door;
  };
  const open = new Set(
      plan.rooms.filter((r) => r.access === "public").map((r) => r.id),
    ),
    glass = plan.doors.find(
      ({ kind, axis, a, b }) =>
        ["glass", "sliding"].includes(kind) &&
        axis === "x" &&
        open.has(a) &&
        open.has(b),
    )!.id;
  lockDoor(w.as(1), { doorId: stand(glass), locked: true });
  expect(now()).toMatchObject({
    ...{ level: "notice", before: "normal" },
    closed: [{ place: glass, why: "locked" }],
  });
  const secret = plan.doors.find(
    ({ kind, axis }) => kind === "staff" && axis === "x",
  )!;
  lockDoor(w.as(1), { doorId: stand(secret.id), locked: true });
  expect(now()!.closed).toHaveLength(1);
  lockDoor(w.as(1), { doorId: stand(glass), locked: false });
  expect(now()).toMatchObject({ level: "normal", closed: [] });
});
