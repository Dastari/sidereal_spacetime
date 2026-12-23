import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { shipToWorld } from "@sidereal/sim/eva";
import { mountOrigin, scanBearing } from "@sidereal/sim/ship-defense";
import { stationBatteries } from "@sidereal/sim/station-guns";
import { expect, it, vi } from "vitest";
import { createMountEffects } from "./ship-activation";
import { Shape } from "./ship-activation-batch";
import { stationGunOrigins } from "./station-gun-origins";

const guns = stationBatteries(plan, KEYSTONE_SERVICES).flatMap(
  (battery) => battery.guns,
);
it("knows every gun of the services list", () => {
  expect([...stationGunOrigins(plan).keys()].sort()).toEqual(
    guns.map(({ mount }) => mount).sort(),
  );
});
it("draws a beam from the arm to the ship that the server hit", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("station", scene),
      fx = createMountEffects(scene),
      uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
    // The station lies at an angle, 300 m from the camera's own ship.
    const pose = { x: 300, y: -40, heading: 0.7, vx: 0, vy: 0, omega: 0 },
      gun = guns.find(({ mount }) => mount === "gun-4-laser")!,
      arm = plan.outside!.find(({ id }) => id === "turret-4")!,
      aim = (arm.rotationDeg! * Math.PI) / 180;
    root.position.set(pose.x, 0, -pose.y);
    root.rotation.y = pose.heading;
    const [x, y] = shipToWorld(pose, [
        arm.at[0] + 150 * Math.cos(aim),
        arm.at[1] + 150 * Math.sin(aim),
      ]),
      [gx, gy] = shipToWorld(pose, mountOrigin(undefined, gun));
    const event = {
      key: "station:s/gun-4-laser",
      shipId: "station:s",
      mountId: "gun-4-laser",
      sequence: 1n,
      activatedMicros: 5_000_000n,
      localHeading: scanBearing(pose, undefined, gun, { x, y })!,
      distanceM: Math.hypot(x - gx, y - gy),
      hit: true,
    };
    const show = (now: number) =>
      fx.update([event], "own", () => undefined, now, false, 5000, {
        x: 0,
        y: 0,
        stationMounts: () => ({ root, mounts: stationGunOrigins(plan) }),
      });
    show(0);
    event.sequence++;
    show(1);
    show(20);
    const data = uploads.mock.calls.at(-1)![1] as Float32Array;
    const beams = [];
    const count = scene.meshes[0]!.subMeshes[0]!.indexCount / 6;
    for (let i = 0; i < count; i++) {
      const at = (k: number) => data[40 * i + k]!;
      if (at(9) === Shape.Beam)
        beams.push({
          from: [(at(0) + at(10)) / 2, -(at(2) + at(12)) / 2],
          to: [(at(20) + at(30)) / 2, -(at(22) + at(32)) / 2],
        });
    }
    expect(beams.length).toBeGreaterThan(0);
    for (const { from, to } of beams) {
      expect(Math.hypot(from[0]! - gx, from[1]! - gy)).toBeLessThan(8);
      // Three lenses side by side: each ends at the hit.
      expect(Math.hypot(to[0]! - x, to[1]! - y)).toBeLessThan(1);
    }
    fx.update([event], "own", () => undefined, 5000, false, 9000);
  } finally {
    engine.dispose();
  }
});
