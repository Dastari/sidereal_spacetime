import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { radiationShare } from "@sidereal/sim/stellar-radiation";
import { createRadiationWind, starDose, streamBoxes } from "./radiation-wind";

const star = {
  ...{ id: "sun", kind: "star", appearance: "star-yellow-r001" },
  ...{ x: 1000, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 },
  ...{ height: -160, radius: 72, seed: 1 },
};

it("grows without a step from the edge of the radiation to the star, and only round a star that has some", () => {
  expect(starDose(star, { x: 7000, y: 0 })).toBe(0);
  let last = 0;
  // Sample the steep inner rise at 25 m intervals, including the outer shelf boundary.
  for (let m = 5975; m >= 0; m -= 25) {
    const dose = starDose(star, { x: 1000 + m, y: 0 });
    expect(dose).toBeCloseTo(radiationShare(m, 6000), 10);
    expect(dose).toBeGreaterThan(last);
    expect(dose - last).toBeLessThan(0.02);
    last = dose;
  }
  expect(last).toBe(1);
  expect(starDose({ ...star, star: { radiationM: 0 } }, star)).toBe(0);
});

it("changes the size of the streams only while nothing is seen of them", () => {
  let last = streamBoxes(20);
  for (let m = 20; m < 3000; m *= 1.01) {
    const now = streamBoxes(m);
    expect(now[1] + now[3]).toBeCloseTo(1);
    for (const i of [0, 2])
      if (now[i] !== last[i])
        expect(now[i + 1]! + last[i + 1]!).toBeLessThan(0.05);
    last = now;
  }
});

it("draws nothing outside of the radiation and nothing during a jump", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("eye", new Vector3(0, 150, 1), scene),
    wind = createRadiationWind(scene),
    show = (x: number, change = {}) => {
      for (let i = 0; i < 40; i++)
        wind.update(star, camera, {
          ...{ x, y: 0, dt: 0.1, age: i / 10, target: Vector3.Zero() },
          ...{ viewHalfExtent: 60, aspect: 2, heading: 0, aboard: false },
          ...{ shield: true, reducedMotion: false, reducedFlash: false },
          ...{ hidden: false, ...change },
        });
      return wind.meshes.map((m) => m.isEnabled());
    };
  camera.setTarget(Vector3.Zero());
  await expect.poll(() => wind.ready).toBe(true);
  expect(show(7100)).toEqual([false, false]);
  expect(wind.now).toBeUndefined();
  expect(show(3000)).toEqual([true, true]);
  expect(wind.now!.dose).toBeCloseTo(starDose(star, { x: 3000, y: 0 }));
  expect(show(3000, { hidden: true })).toEqual([false, false]);
  wind.dispose();
  scene.dispose();
  engine.dispose();
});
