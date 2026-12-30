import { it, expect } from "vitest";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import {
  fireEnvelope,
  fireEnvelopes,
  type EnvelopeMount,
} from "./fire-envelope";

const gun: EnvelopeMount = {
  mount: "gun",
  tile: "ring",
  component: "railgun.md",
  category: "weapon",
  at: [2, 1],
  rangeM: 400,
  linked: 1,
  x: 2,
  y: 1,
  height: 3,
  kind: "turret",
  arcDeg: 90,
  boresightRad: 0,
  traverseDegPerS: 60,
  charge: 0.67,
};
it("places the aim glow in barrel coordinates and clamps it at each limit", () => {
  const frame = (x: number) =>
    fireEnvelope(gun, "standard", Matrix.Identity(), { x, y: 101 })!;
  expect(frame(2)).toMatchObject({
    component: "railgun.md",
    charge: 0.67,
    aimFraction: 0.5,
    inside: true,
  });
  expect(frame(104)).toMatchObject({ aimFraction: 0, inside: false });
  expect(frame(-100)).toMatchObject({ aimFraction: 1, inside: false });
  expect(frame(2).inner).toHaveLength(frame(2).outer.length);
});
it("retains individual pivots, changes the lead and drops the whole frame with no mounts", () => {
  const other = { ...gun, mount: "second", x: 10, boresightRad: Math.PI };
  const read = (mounts: EnvelopeMount[], pinned = false) =>
    fireEnvelopes(mounts, pinned, Matrix.Identity(), () => ({ x: 2, y: 100 }));
  expect(read([other, gun])?.inside).toBe(true);
  expect(read([other, gun], true)?.inside).toBe(false);
  expect(read([gun])?.others).toEqual([]);
  expect(read([])).toBeUndefined();
});
