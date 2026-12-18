import { it, expect } from "vitest";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createHelmAim, mountBearing, type PilotMount } from "./helm-aim";
const gun: PilotMount = {
  mount: "gun",
  tile: "ring",
  component: "cannon",
  category: "weapon",
  at: [2, 1],
  rangeM: 400,
  linked: 1,
  x: 2,
  y: 1,
  height: 3,
  kind: "turret",
  arcDeg: 270,
  boresightRad: 0,
  traverseDegPerS: 60,
};
const ray = (x: number, z: number) => ({
  origin: new Vector3(x, 20, z),
  direction: new Vector3(0, -1, 0),
});
it("measures CCW radians from local forward at the pivot's barrel height", () => {
  expect(mountBearing(gun, ray(-5, -1))).toBeCloseTo(Math.PI / 2);
  expect(mountBearing(gun, ray(5, -1))).toBeCloseTo(-Math.PI / 2);
  expect(mountBearing(gun, ray(2, -1))).toBeUndefined();
  expect(
    mountBearing(gun, { ...ray(2, -1), direction: new Vector3(-1, -1, -1) }),
  ).toBeCloseTo(Math.PI / 4);
});
it("tracks continuously, inhibits fire while turning, rejects off-axis fixed mounts and clears aim on seat loss", () => {
  const aim = createHelmAim();
  const bank = [
    gun,
    { ...gun, mount: "fixed", kind: "fixed" as const, arcDeg: 24 },
  ];
  const port = () => aim.step("ship", bank, ray(-10, -1), 0.25);
  expect(port()?.get("mount:gun")).toBeCloseTo(Math.PI / 12);
  expect(aim.fire("ship", "gun")).toBe("turning");
  for (let i = 0; i < 5; i++) port();
  expect(aim.fire("ship", "gun")).toBeCloseTo(Math.PI / 2);
  expect(aim.fire("ship", "fixed")).toBeUndefined();
  expect(aim.fire("other", "gun")).toBeUndefined();
  aim.step("ship", bank, ray(2, 10), 0.25);
  expect(aim.fire("ship", "gun")).toBeUndefined();
  aim.step(undefined, undefined, undefined, 0);
  expect(aim.fire("ship", "gun")).toBeUndefined();
  expect(port()?.get("mount:gun")).toBeCloseTo(Math.PI / 12);
});
