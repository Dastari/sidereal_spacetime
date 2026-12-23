import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  KEYSTONE_SERVICES,
  stationServicesErrors,
  withStationArms,
} from "@sidereal/content/station-services";
import { expect, it } from "vitest";
import { castEvaHullBeam } from "./eva";
import { gunMayFire } from "./station-docking";
import {
  stationArmAt,
  stationBatteries,
  stationTargetModel,
} from "./station-guns";
import { stationHullModel } from "./station-hull";
import { stationStructure } from "./station-structure";

const batteries = stationBatteries(KEYSTONE_PLAN, KEYSTONE_SERVICES),
  arms = KEYSTONE_PLAN.outside!.filter(({ kind }) => kind === "turret");

it("puts three ship weapons and a magazine on every arm of the plan", () => {
  expect(batteries.map(({ arm }) => arm)).toEqual(arms.map(({ id }) => id));
  for (const { arm, guns, mounts } of batteries) {
    expect(guns.map(({ component }) => component)).toEqual([
      "laser-cannon.lg",
      "autocannon.lg",
      "point-defense.md",
    ]);
    expect(mounts).toHaveLength(4);
    for (const { origin } of guns)
      expect(stationArmAt(KEYSTONE_PLAN, origin!)?.id).toBe(arm);
  }
});

it("turns every gun the way the arm looks, by the weapon's own arc", () => {
  arms.forEach(({ id, rotationDeg }, i) => {
    for (const gun of batteries[i]!.guns) {
      const heading = gun.boresightRad + Math.PI / 2;
      expect(Math.cos(heading), id).toBeCloseTo(
        Math.cos((rotationDeg! * Math.PI) / 180),
      );
      expect(gun.arcDeg).toBeGreaterThanOrEqual(270);
      expect(gun.traverseDegPerS).toBeGreaterThan(0);
    }
    // Lanes and moorings leave it some of what it looks at. Turret 5 has the
    // least: a ship is moored in front of it.
    const { at } = arms[i]!,
      clear = Array.from({ length: 19 }, (_, k) => {
        const a = ((rotationDeg! - 90 + k * 10) * Math.PI) / 180;
        return gunMayFire(KEYSTONE_PLAN, id, [
          at[0] + 150 * Math.cos(a),
          at[1] + 150 * Math.sin(a),
        ]);
      }).filter(Boolean).length;
    expect(clear, id).toBeGreaterThanOrEqual(4);
  });
});

it("another weapon, or fewer, is a change of the list only", () => {
  const { arms: list, ...bare } = KEYSTONE_SERVICES,
    own = (ids: { id: string }[]) => ids.filter(({ id }) => !/gun-/.test(id));
  const services = withStationArms(KEYSTONE_PLAN, {
    ...bare,
    equipment: own(KEYSTONE_SERVICES.equipment) as never,
    routes: own(KEYSTONE_SERVICES.routes) as never,
    arms: [
      {
        ...list![0]!,
        mounts: [
          {
            id: "gun-x",
            component: "flak-cannon.md",
            name: "Flak",
            at: [0, 0],
          },
        ],
      },
    ],
  });
  expect(stationServicesErrors(KEYSTONE_PLAN, services)).toEqual([]);
  const [battery, ...more] = stationBatteries(KEYSTONE_PLAN, services);
  expect(more).toEqual([]);
  expect(battery!.guns.map(({ component }) => component)).toEqual([
    "flak-cannon.md",
  ]);
  services.arms![0]!.mounts[0]!.at = [9, 0];
  expect(stationServicesErrors(KEYSTONE_PLAN, services)).toEqual([
    "gun-x is beside turret-1",
  ]);
});

it("lets shots hit the platforms, which the ships' own collision hull leaves out", () => {
  const station = stationStructure("keystone", 1)!,
    { at } = arms[3]!,
    pose = { x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 },
    beam = (model: ReturnType<typeof stationHullModel>) =>
      castEvaHullBeam(model, pose, [at[0], at[1] + 50], Math.PI, 48);
  expect(beam(stationTargetModel(station))!.distanceM).toBeCloseTo(45.4, 1);
  expect(beam(stationHullModel(station))).toBeUndefined();
});
