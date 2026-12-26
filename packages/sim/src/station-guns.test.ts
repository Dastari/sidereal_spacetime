import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  KEYSTONE_SERVICES,
  stationServicesErrors,
  withStationArms,
} from "@sidereal/content/station-services";
import { expect, it } from "vitest";
import { arcAllows } from "@sidereal/content/ship-mount-tiles";
import { castEvaHullBeam, hullSurfaceAt, type P2 } from "./eva";
import { clearsOwnHull } from "./own-hull";
import { gunMayFire } from "./station-docking";
import {
  gunFloorM,
  stationArmAt,
  stationBatteries,
  stationTallEquipment,
  stationTargetModel,
} from "./station-guns";
import { stationHullModel, stationRoofs } from "./station-hull";
import { stationStructure } from "./station-structure";

const batteries = stationBatteries(KEYSTONE_PLAN, KEYSTONE_SERVICES),
  arms = KEYSTONE_PLAN.outside!.filter(({ kind }) => kind === "turret"),
  onRoof = arms.filter(({ mount }) => !mount);

it("puts three ship weapons and a magazine on every arm of the plan", () => {
  expect(batteries.map(({ arm }) => arm)).toEqual(arms.map(({ id }) => id));
  for (const { arm, guns, mounts } of batteries) {
    expect(guns.map(({ component }) => component)).toEqual([
      "laser-cannon.lg",
      "autocannon.lg",
      "point-defense.md",
    ]);
    expect(mounts).toHaveLength(4);
    const strut = arms.find(({ id }) => id === arm)!.mount ? arm : undefined;
    for (const { origin } of guns)
      expect(stationArmAt(KEYSTONE_PLAN, origin!)?.id).toBe(strut);
  }
});

it("stands on the roof, and on a strut only where no roof can see", () => {
  expect(onRoof.map(({ id }) => id)).toEqual([
    "turret-1",
    "turret-2",
    "turret-3",
    "turret-5",
    "turret-6",
    "turret-7",
  ]);
  const roofs = stationRoofs(KEYSTONE_PLAN),
    top = (at: P2) => hullSurfaceAt({ hull: [...roofs] }, at);
  for (const place of onRoof) {
    const { guns } = batteries.find(({ arm }) => arm === place.id)!;
    expect(place.rotationDeg! % 90).toBe(0);
    for (const { mount, component, origin, own } of guns) {
      // Whole tiles: a ring is one size larger than its gun.
      const half = component.endsWith(".md") ? 1.5 : 2;
      for (const v of origin!)
        expect(v + half, mount).toBeCloseTo(Math.round(v + half));
      // Level all round, and no part of the station in it.
      for (const dx of [-half, half])
        for (const dy of [-half, half])
          expect(
            top([origin![0] + dx * 0.999, origin![1] + dy * 0.999]),
            mount,
          ).toBe(gunFloorM(KEYSTONE_PLAN, place));
      expect(own!.heightM).toBeGreaterThan(gunFloorM(KEYSTONE_PLAN, place) + 1);
    }
  }
  // The strut covers the gates and the refit bay in the east wall from close by.
  const sees = ({ guns, arm }: (typeof batteries)[number], [x, y]: P2) =>
    guns.some((gun) => {
      const [gx, gy] = gun.origin!,
        away = Math.hypot(x - gx, y - gy),
        heading = Math.atan2(gx - x, y - gy);
      return (
        arcAllows(gun, heading) &&
        gunMayFire(KEYSTONE_PLAN, arm, [x, y]) &&
        clearsOwnHull(
          gun.own!.hull,
          gun.origin!,
          gun.own!.heightM,
          [(x - gx) / away, (y - gy) / away],
          away,
        )
      );
    });
  const seenBy = (at: P2) =>
    batteries.filter((battery) => sees(battery, at)).map(({ arm }) => arm);
  expect(seenBy([227, 112])).toEqual(["turret-4"]);
  // Everywhere farther out at least one battery sees a ship, except behind the
  // parked ship in the south, and mostly two.
  let places = 0,
    two = 0;
  for (let degrees = 0; degrees < 360; degrees += 10) {
    const a = (degrees * Math.PI) / 180,
      at: P2 = [110 + 260 * Math.cos(a), 70 + 220 * Math.sin(a)];
    if (Math.abs(at[0] - 95) < 60 && at[1] < 0) continue;
    const n = seenBy(at).length;
    expect(n, `${degrees}`).toBeGreaterThan(0);
    places++;
    if (n > 1) two++;
  }
  expect(two / places).toBeGreaterThan(0.85);
});

it("fires over or past the tall equipment on the roofs, never through it", () => {
  const tall = stationTallEquipment(KEYSTONE_PLAN, KEYSTONE_SERVICES),
    roofs = stationRoofs(KEYSTONE_PLAN);
  // By size only, so a part that a ship can carry is no wall on either.
  expect(tall.map(({ id }) => id)).toEqual([
    "solar-1",
    "solar-2",
    "radiator-1",
    "radiator-2",
    "radiator-3",
    "radiator-4",
    "radiator-5",
    "radiator-6",
    "radar-1",
    "beacon-1",
  ]);
  expect(tall.find(({ id }) => id === "radar-1")!.roofM).toBe(10 + 12);
  let stopped = 0;
  for (const { guns } of batteries)
    for (const { origin, own, mount } of guns)
      for (let degrees = 0; degrees < 360; degrees += 2)
        for (const away of [60, 200, 400]) {
          const a = (degrees * Math.PI) / 180,
            clears = (hull: typeof roofs) =>
              clearsOwnHull(
                hull,
                origin!,
                own!.heightM,
                [Math.cos(a), Math.sin(a)],
                away,
              );
          const free = clears(own!.hull as typeof roofs);
          if (!clears(tall)) expect(free, `${mount} ${degrees}`).toBe(false);
          // Nothing else took a direction away.
          else expect(free, `${mount} ${degrees}`).toBe(clears(roofs));
          if (clears(roofs) && !free) stopped++;
        }
  expect(stopped).toBeGreaterThan(0);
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
    // Lanes and moorings leave it some of what it looks at.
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
  const station = stationStructure("keystone", 3)!,
    { at } = arms[3]!,
    pose = { x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 },
    beam = (model: ReturnType<typeof stationHullModel>) =>
      castEvaHullBeam(model, pose, [at[0], at[1] + 50], Math.PI, 48);
  expect(beam(stationTargetModel(station))!.distanceM).toBeCloseTo(45.4, 1);
  expect(beam(stationHullModel(station))).toBeUndefined();
});
