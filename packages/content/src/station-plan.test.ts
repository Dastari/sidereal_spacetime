import { expect, it } from "vitest";
import {
  KEYSTONE_CLOSED_PLAN,
  KEYSTONE_PLAN,
  TUMBE_PLAN,
  stationPlanErrors,
  stationRoomAt,
  type StationPlan,
} from "./station-plan";

const copy = () => structuredClone(KEYSTONE_PLAN) as StationPlan;

it("can be built: on the grid, no overlaps, every room reachable", () => {
  expect(stationPlanErrors(KEYSTONE_PLAN)).toEqual([]);
  expect(
    KEYSTONE_PLAN.rooms.filter((r) => r.kind !== "void").length,
  ).toBeGreaterThan(0);
});

it("gives every room its own door code", () => {
  for (const { rooms } of [KEYSTONE_PLAN, KEYSTONE_CLOSED_PLAN]) {
    const codes = rooms.map(({ code }) => code);
    expect(new Set(codes).size).toBe(codes.length);
  }
});

it("reports an overlap, a door off its wall and a room nobody can reach", () => {
  const plan = copy();
  plan.rooms.find(({ id }) => id === "guns")!.rect[2] += 1;
  plan.doors.find(({ id }) => id === "ready--arena")!.at[1] -= 10;
  plan.doors = plan.doors.filter(({ b }) => b !== "vacuum");
  const errors = stationPlanErrors(plan);
  expect(errors).toContain("guns overlaps armour");
  expect(errors).toContain("ready--arena is not on the wall its rooms share");
  expect(errors).toContain("vacuum cannot be reached from a berth");
});

it("finds the room under a point on the right deck", () => {
  expect(stationRoomAt(KEYSTONE_PLAN, "main", 2, [100, 30])?.id).toBe(
    "armoury",
  );
  expect(stationRoomAt(KEYSTONE_PLAN, "main", 1, [100, 30])?.id).toBe(
    "factory",
  );
});

it("opens only the four places the owner chose to eyes outside", () => {
  const open = KEYSTONE_PLAN.rooms.filter((r) => r.glassMode === "open");
  expect(open.map(({ id }) => id).sort()).toEqual([
    "arrivals",
    "atrium",
    "fcontrol",
    "v-atrium",
    "wharf",
  ]);
  expect(open.filter((r) => r.access === "staff").map((r) => r.id)).toEqual([
    "fcontrol",
  ]);
});

it("reports a cargo bay that cannot work", () => {
  const plan = copy(),
    [bay] = plan.cargoBays!;
  bay!.landing[2] += 6;
  bay!.store.rect[0] = 40;
  bay!.emitters[0]!.at = [41, 150];
  plan.links.find(({ id }) => id === "cargo-lift-2")!.stops.pop();
  expect(stationPlanErrors(plan)).toEqual([
    "C1 has its store outside ware",
    "C1-beam-1 is outside cargo",
    "C1 lands crates on cargo-lift-1",
    "C1 uses cargo-lift-2, which does not stop there",
  ]);
});

it("reports glass where there is no space outside", () => {
  const plan = copy();
  plan.rooms.find(({ id }) => id === "guns")!.outer = [
    { side: "n", skin: "glass" },
  ];
  plan.rooms.find(({ id }) => id === "atrium")!.roof = "glass";
  expect(stationPlanErrors(plan)).toEqual([
    "guns has glass on side n without space there",
    "atrium has a glass roof under another room",
  ]);
});

it("lets no new station have a floor that opens round a ship", () => {
  const errors = stationPlanErrors({ ...KEYSTONE_PLAN, id: "new" });
  expect(errors).toHaveLength(5);
  expect(errors[0]).toMatch("no floor opens round a ship");
  // The plans to come have none.
  for (const { id, berths } of [KEYSTONE_CLOSED_PLAN, TUMBE_PLAN])
    expect(
      berths.filter(({ kind }) => kind === "bay"),
      id,
    ).toEqual([]);
});

it("names a landing pad on the signs of its bay and of the hangar below", () => {
  for (const { rooms, berths } of [KEYSTONE_CLOSED_PLAN, TUMBE_PLAN])
    for (const { id, room, hangar } of berths.filter((b) => b.kind === "pad"))
      for (const at of [room, hangar])
        expect(rooms.find((r) => r.id === at)!.code).toMatch(RegExp(`-${id}$`));
});
