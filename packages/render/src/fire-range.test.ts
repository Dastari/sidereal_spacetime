import { expect, test } from "vitest";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import {
  mountEffectiveRange,
  mountTraceRange,
} from "@sidereal/sim/ship-defense";
import {
  fireEnvelopes,
  lockRefusal,
  type EnvelopeMount,
} from "./fire-envelope";

const gun: EnvelopeMount = {
  mount: "gun",
  tile: "ring",
  component: "railgun.md",
  category: "weapon",
  at: [2, 1],
  rangeM: 3000,
  linked: 1,
  x: 2,
  y: 1,
  height: 3,
  kind: "turret",
  arcDeg: 90,
  boresightRad: 0,
  traverseDegPerS: 60,
};
const launcher: EnvelopeMount = {
  ...gun,
  mount: "pod",
  component: "missile-pod.md",
  variant: "breaker",
};
const aim = (mounts: EnvelopeMount[], distance: number, pinned = false) =>
  fireEnvelopes(mounts, pinned, Matrix.Identity(), () => ({
    x: gun.x,
    y: gun.y + distance,
  }))!;

test("group readout prefers a mount in range and keeps an explicitly pinned mount", () => {
  const mounts = [launcher, gun];
  expect(aim(mounts, 280).bearing.count).toBe(2);
  expect(aim(mounts, 281)).toMatchObject({
    range: 400,
    bearing: { count: 1, of: 2 },
  });
  expect(aim(mounts, 281, true)).toMatchObject({ range: 280, damage: 0 });
  expect(aim(mounts, 400).bearing.count).toBe(1);
  expect(aim(mounts, 401)).toMatchObject({
    inside: true,
    damage: 0,
    bearing: { count: 0, of: 2 },
  });
  expect(aim([{ ...gun, y: 0 }, gun], 400).bearing.count).toBe(1);
});

test.each(["breaker", "seeker"] as const)(
  "the %s lock and both indicators use the launcher's limits from its pivot",
  (variant) => {
    const pod = { ...launcher, variant };
    const range = mountTraceRange(pod, variant);
    const ship = { x: 100, y: -50, heading: 0 };
    const target = { x: ship.x + pod.x, y: ship.y + pod.y + range };
    expect(aim([pod], range)).toMatchObject({
      range,
      effective: mountEffectiveRange(pod, variant),
      bearing: { count: 1 },
    });
    expect(lockRefusal([pod], ship, target)).toBeUndefined();
    expect(lockRefusal([pod], ship, { ...target, y: target.y + 0.01 })).toBe(
      "Out of range",
    );
    expect(lockRefusal([pod], ship, ship)).toBe("Out of arc");
  },
);
