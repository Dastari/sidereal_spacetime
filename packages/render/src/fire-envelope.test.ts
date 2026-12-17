import { it, expect } from "vitest";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { fireEnvelope, projectContacts } from "./fire-envelope";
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
