import { it, expect } from "vitest";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  fireEnvelope,
  fireEnvelopes,
  lockRefusal,
  projectContacts,
} from "./fire-envelope";
import type { PilotMount } from "./helm-aim";
const pod: PilotMount = {
  mount: "pod",
  tile: "slot",
  component: "missiles",
  category: "weapon",
  at: [0, 0],
  rangeM: 400,
  linked: 1,
  x: 0,
  y: 0,
  height: 2,
  kind: "fixed",
  arcDeg: 30,
  boresightRad: 0,
  traverseDegPerS: 0,
};
const camera = Matrix.RotationX(Math.PI / 2).multiply(
  Matrix.Scaling(0.002, 0.002, 0.002),
);
it("projects the bore, near and far arcs and reports the authoritative damage at the cursor", () => {
  const f = fireEnvelope(pod, "standard", camera, { x: 0, y: 340 })!;
  expect(f.edges).toHaveLength(2);
  expect(f.pointer?.y).toBeCloseTo(0.16);
  expect(f.damage).toBeCloseTo(0.7);
  expect(f.inner[5]?.y).toBeCloseTo(0.22);
  expect(f.outer[5]?.y).toBeCloseTo(0.1);
  expect(fireEnvelope(pod, "standard", camera, { x: 80, y: 0 })?.damage).toBe(
    0,
  );
  const turret = fireEnvelope(
    { ...pod, kind: "turret", arcDeg: 360 },
    "standard",
    camera,
    { x: 0, y: -90 },
  )!;
  expect(turret.edges).toHaveLength(0);
  expect(turret.damage).toBe(1);
  expect(fireEnvelope(pod, "breaker", camera, { x: 0, y: 281 })?.damage).toBe(
    0,
  );
});
it("anchors locks to the visible ship, filtering offscreen contacts", () => {
  const row = { x: 200, y: 20, shipId: "a", name: "test" };
  const result = projectContacts(
    [row, { ...row, shipId: "b", x: 1000 }],
    { x: 0, y: 0 },
    camera,
    (id) => (id === "a" ? new Vector3(100, 0, 0) : undefined),
  );
  expect(result).toHaveLength(1);
  expect(result[0].x).toBeCloseTo(0.6);
  expect(result[0].distance).toBe(100);
});
it("projects every selected mount from its own pivot and lets the one in arc own the readout", () => {
  const port = { ...pod, mount: "port", x: -8, boresightRad: Math.PI / 2 };
  const star = { ...pod, mount: "star", x: 8 };
  const cursor = () => ({ x: 8, y: 200 });
  const f = fireEnvelopes([port, star], false, camera, cursor)!;
  expect(f.inside).toBe(true);
  expect(f.others).toHaveLength(1);
  expect(f.others[0]).toMatchObject({ inside: false });
  expect(f.origin.x).toBeGreaterThan(f.others[0].origin.x);
  const pinned = fireEnvelopes([port, star], true, camera, cursor)!;
  expect(pinned.inside).toBe(false);
  expect(fireEnvelopes([], false, camera, cursor)).toBeUndefined();
});
it("follows the turret when only the turret can fire, and counts the guns", () => {
  const nose = { ...pod, mount: "nose" };
  const turret = { ...pod, mount: "turret", arcDeg: 360, rangeM: 200 };
  const mounts = [nose, { ...nose, mount: "nose-2" }, turret];
  const astern = () => ({ x: 0, y: -90 });
  const f = fireEnvelopes(mounts, false, camera, astern)!;
  expect(f).toMatchObject({ inside: true, bearing: { count: 1, of: 3 } });
  expect(f.others).toHaveLength(2);
  // Ahead the fixed guns lead, and the turret has no limits to draw.
  const ahead = fireEnvelopes(mounts, false, camera, () => ({ x: 0, y: 90 }))!;
  expect(ahead).toMatchObject({ inside: true, bearing: { count: 3, of: 3 } });
  expect(ahead.others).toHaveLength(1);
  // An inspected gun keeps the readout, which still tells that one can fire.
  const pinned = fireEnvelopes(mounts, true, camera, astern)!;
  expect(pinned).toMatchObject({ inside: false, bearing: { count: 1, of: 3 } });
});

it("offers a lock only where a selected launcher reaches, for a ship on any heading", () => {
  const pods = [{ ...pod, variant: "seeker" as const }];
  // The live case: the station lies to port while the ship points north-east.
  const at = { x: 216, y: 671 },
    station = { x: 0, y: 750 };
  expect(lockRefusal(pods, { ...at, heading: -0.32 }, station)).toBe(
    "Out of arc",
  );
  expect(lockRefusal(pods, { ...at, heading: 1.22 }, station)).toBeUndefined();
  expect(
    lockRefusal(pods, { ...at, heading: 1.22 }, { x: -900, y: 1080 }),
  ).toBe("Out of range");
  expect(
    lockRefusal(
      [{ ...pod, variant: "standard" }],
      { ...at, heading: 1.22 },
      station,
    ),
  ).toBe("Out of arc");
});
