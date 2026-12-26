import { describe, expect, it } from "vitest";
import {
  KEYSTONE_CLOSED_PLAN,
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import {
  KEYSTONE_CLOSED_SERVICES,
  KEYSTONE_SERVICES,
  stationServicesErrors,
} from "@sidereal/content/station-services";
import { SHIELD_SECTORS } from "./combat-damage";
import { hullEdgeDistance } from "./eva";
import { STATION_STRIKE_REACH_M } from "./station-defence";
import { stationHullModel } from "./station-hull";
import {
  compileStationPower,
  freshStationPower,
  solveStationPower,
  stationBreakerId,
} from "./station-power";
import {
  stationShieldAt,
  stationShieldCharge,
  stationShields,
} from "./station-shields";
import { compileStation } from "./station-structure";

const net = compileStationPower(KEYSTONE_PLAN, KEYSTONE_SERVICES),
  fresh = freshStationPower(net);
const shields = (
  change: Partial<Record<"off" | "cut" | "broken", string[]>> = {},
) => {
  const state = {
    ...fresh,
    off: new Set(change.off),
    cut: new Set(change.cut),
    broken: new Set(change.broken),
  };
  return stationShields(
    KEYSTONE_PLAN,
    net,
    state,
    solveStationPower(net, state),
  );
};
/** Every metre of the outline that ships and shots meet. */
const outlineOf = (plan: StationPlan) =>
  stationHullModel(compileStation(plan)).hull.flatMap(
    ({ id, outline: { outer, holes } }) =>
      [outer, ...holes].flatMap((loop) =>
        loop.flatMap((a, i) => {
          const b = loop[(i + 1) % loop.length]!,
            length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          return Array.from({ length: Math.ceil(length) }, (_, s) => ({
            wing: id.split("/")[0]!,
            at: [
              a[0] + ((b[0] - a[0]) * s) / length,
              a[1] + ((b[1] - a[1]) * s) / length,
            ] as const,
          }));
        }),
      ),
  );
const outline = outlineOf(KEYSTONE_PLAN);
const bare = (field: ReturnType<typeof shields>) =>
  outline.filter(({ wing, at }) => !stationShieldAt(field, wing, at));
const ids = (kind: string) =>
  KEYSTONE_SERVICES.equipment
    .filter(({ component }) => component.startsWith(kind))
    .map(({ id }) => id);

describe("station shields", () => {
  it("cover the whole hull of Keystone, with every sector in use", () => {
    const field = shields();
    expect(outline.length).toBeGreaterThan(1000);
    expect(field.emitters.every(({ working }) => working)).toBe(true);
    expect(bare(field)).toEqual([]);
    const sectors = new Set(
      outline.map(({ wing, at }) => stationShieldAt(field, wing, at)!.sector),
    );
    expect(sectors.size).toBe(SHIELD_SECTORS);
  });
  it("stand on the roof, where a hit on the wall can reach every emitter", () => {
    const model = stationHullModel(compileStation(KEYSTONE_PLAN));
    const emitters = KEYSTONE_SERVICES.equipment.filter(({ component }) =>
      component.startsWith("shield-emitter."),
    );
    expect(emitters.length).toBeGreaterThan(0);
    for (const { id, mount, at } of emitters) {
      expect(mount, id).toBe("roof");
      // The foot covers three whole tiles.
      for (const v of at) expect(v % 1, id).toBe(0.5);
      expect(hullEdgeDistance(model, at)!.distance, id).toBeLessThanOrEqual(
        STATION_STRIKE_REACH_M,
      );
    }
  });
  it("reach round the landing pads, from the edge of the roofs", () => {
    const plan = KEYSTONE_CLOSED_PLAN,
      services = KEYSTONE_CLOSED_SERVICES,
      pads = compileStationPower(plan, services),
      state = freshStationPower(pads),
      field = stationShields(plan, pads, state, solveStationPower(pads, state)),
      model = stationHullModel(compileStation(plan));
    expect(stationServicesErrors(plan, services)).toEqual([]);
    expect(
      outlineOf(plan).filter(
        ({ wing, at }) => !stationShieldAt(field, wing, at),
      ),
    ).toEqual([]);
    for (const { id, at } of field.emitters)
      expect(hullEdgeDistance(model, at)!.distance, id).toBeLessThanOrEqual(
        STATION_STRIKE_REACH_M,
      );
  });
  it("have the strength of their ship generators", () => {
    const { banks } = shields(),
      half = shields({ off: ids("shield-generator.").slice(0, 2) }).banks;
    expect(banks).toHaveLength(1);
    expect(banks[0]!.capacityHp).toBe(4 * 6500);
    expect(banks[0]!.rechargePerS).toBeCloseTo(4 * 150, 6);
    expect(half[0]!.capacityHp).toBe(2 * 6500);
  });
  it("leave bare hull only near an emitter that is gone", () => {
    for (const id of ids("shield-emitter.")) {
      const field = shields({ broken: [id] }),
        { at, radiusM } = field.emitters.find((e) => e.id === id)!;
      for (const { at: p } of bare(field))
        expect(Math.hypot(p[0] - at[0], p[1] - at[1])).toBeLessThanOrEqual(
          radiusM,
        );
    }
    expect(bare(shields({ broken: ids("shield-emitter.") }))).toHaveLength(
      outline.length,
    );
  });
  it("fall without generators and without a data line, but not with a room's breaker", () => {
    expect(bare(shields({ off: ids("shield-generator.") }))).toHaveLength(
      outline.length,
    );
    const line = KEYSTONE_SERVICES.routes.find(
      ({ channel, to }) => channel === "data" && to === "emitter-1",
    )!;
    expect(
      shields({ cut: [line.id] }).emitters.filter((e) => !e.working),
    ).toMatchObject([{ id: "emitter-1" }]);
    expect(
      bare(
        shields({
          off: KEYSTONE_SERVICES.sections.map(({ id }) => stationBreakerId(id)),
        }),
      ),
    ).toEqual([]);
  });
  it("charge without a clock running: after the delay, shared, up to the top", () => {
    const bank = { capacityHp: 800, rechargePerS: 10 },
      hit = { chargeHp: 40, sinceS: 100, rechargeAtS: 106 };
    expect(stationShieldCharge(bank, hit, 1, 105)).toBe(40);
    expect(stationShieldCharge(bank, hit, 1, 108)).toBe(60);
    expect(stationShieldCharge(bank, hit, 2, 108)).toBe(50);
    expect(stationShieldCharge(bank, hit, 1, 1e6)).toBe(100);
  });
});
