import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { parseStationPlanJson } from "./station-blueprint";
import { pinnedStationPlan } from "./station-structure";

it("loads a station that was saved with a floor that opened, without that floor", () => {
  const [pad] = KEYSTONE_PLAN.berths.filter(({ kind }) => kind === "pad"),
    old = {
      ...KEYSTONE_PLAN,
      berths: [
        ...KEYSTONE_PLAN.berths,
        { ...pad!, id: "OLD", room: "h1", kind: "bay", hangar: undefined },
      ],
      rooms: KEYSTONE_PLAN.rooms.map((room) =>
        room.id === "h1" ? { ...room, kind: "bay" } : room,
      ),
      outside: KEYSTONE_PLAN.outside!.map((item, i) =>
        i ? item : { ...item, holdFire: { berths: ["OLD", "C1"], lanes: [] } },
      ),
    },
    plan = parseStationPlanJson(JSON.stringify(old));
  expect(plan.berths.map(({ id }) => id)).toEqual(
    KEYSTONE_PLAN.berths.map(({ id }) => id),
  );
  // The hall stays, shut to space.
  expect(plan.rooms.find(({ id }) => id === "h1")!.kind).toBe("room");
  expect(plan.outside![0]!.holdFire!.berths).toEqual(["C1"]);
});

it("takes a station of an older plan as the one that ships now", () => {
  for (const id of ["keystone", "tumbe"])
    for (const revision of [1, 2, 3])
      expect(pinnedStationPlan(id, revision)?.plan.revision).toBe(3);
  expect(pinnedStationPlan("keystone", 4)).toBeUndefined();
});
