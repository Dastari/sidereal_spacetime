import { describe, expect, it } from "vitest";
import {
  KEYSTONE_CLOSED_PLAN,
  KEYSTONE_PAD_PLAN,
  KEYSTONE_PLAN,
  stationPlanErrors,
} from "./station-plan";
import {
  KEYSTONE_CLOSED_SERVICES,
  KEYSTONE_PAD_SERVICES,
  KEYSTONE_SERVICES,
  stationServiceFixtures,
  stationServicesErrors,
  stationServicesOf,
} from "./station-services";

const broken = (change: (s: any) => void) => {
  const copy = structuredClone(KEYSTONE_SERVICES) as any;
  change(copy);
  return stationServicesErrors(KEYSTONE_PLAN, copy);
};

describe("Keystone services", () => {
  it("fits the plan, and the plan stays valid with the machines in it", () => {
    expect(stationServicesErrors(KEYSTONE_PLAN, KEYSTONE_SERVICES)).toEqual([]);
    expect(stationPlanErrors(KEYSTONE_PLAN)).toEqual([]);
    const ids = new Set(KEYSTONE_PLAN.fixtures.map(({ id }) => id));
    for (const [plan, services] of [
      [KEYSTONE_PAD_PLAN, KEYSTONE_PAD_SERVICES],
      [KEYSTONE_CLOSED_PLAN, KEYSTONE_CLOSED_SERVICES],
    ] as const) {
      expect(stationPlanErrors(plan)).toEqual([]);
      expect(stationServicesErrors(plan, services)).toEqual([]);
      expect(stationServicesOf("keystone", plan.revision)).toBe(services);
    }
    for (const { id } of stationServiceFixtures(KEYSTONE_SERVICES))
      expect(ids.has(id), id).toBe(true);
    expect(ids.size).toBe(KEYSTONE_PLAN.fixtures.length);
  });
  it("belongs to one revision of one plan", () => {
    const { id, revision } = KEYSTONE_PLAN;
    expect(stationServicesOf(id, revision)).toBe(KEYSTONE_SERVICES);
    expect(stationServicesOf(id, revision + 90)).toBeUndefined();
    expect(stationServicesOf("elsewhere", revision)).toBeUndefined();
  });
  it("feeds every room from one section, but not the open space over a hall", () => {
    const fed = KEYSTONE_SERVICES.sections.flatMap(({ rooms }) => rooms);
    expect([...fed].sort()).toEqual(
      KEYSTONE_PLAN.rooms
        .filter(({ kind }) => kind !== "void")
        .map(({ id }) => id)
        .sort(),
    );
  });
  it("names what is wrong", () => {
    expect(broken((s) => s.sections[0].rooms.pop()).length).toBeGreaterThan(0);
    expect(broken((s) => (s.routes[0].to = "nowhere")).length).toBeGreaterThan(
      0,
    );
    expect(
      broken((s) => (s.equipment[1].id = s.equipment[0].id)).length,
    ).toBeGreaterThan(0);
    expect(
      broken((s) => (s.equipment[0].at = [-500, 0])).length,
    ).toBeGreaterThan(0);
  });
});
