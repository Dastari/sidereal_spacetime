import { expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabEvaModel } from "./eva";
import { contactOutline, stepContacts, type RigidBody } from "./collision";
import { sweptOutlineBounds } from "./collision-outline";

const catalog = defaultPrefabComponentCatalog();
const wren = contactOutline(
  prefabEvaModel(prefabById("fed.s.wren")!, catalog),
)!;
const body = (id: string, overrides: Partial<RigidBody> = {}): RigidBody => ({
  id,
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  heading: 0,
  omega: 0,
  massKg: 1000,
  inertia: 10000,
  radius: 5.5,
  halfLength: 0.5,
  outline: wren,
  ...overrides,
});
const dt = 1 / 60;
const kinetic = (b: RigidBody) =>
  0.5 * (b.massKg * (b.vx ** 2 + b.vy ** 2) + b.inertia * b.omega ** 2);

it("reuses every accepted silhouette and encloses spinning off-centre wing tips in the swept bounds", () => {
  for (const doc of PREFAB_SHIPS) {
    const model = prefabEvaModel(doc, catalog);
    const outline = contactOutline(model)!;
    expect(outline, doc.id).toBeDefined();
    expect(contactOutline(model)).toBe(outline);
    const a = body("a", {
      outline,
      x: 1e9,
      y: -1e9,
      vx: -250,
      vy: 120,
      heading: 1.2,
      omega: -29,
      lateralOffset: 1.2,
      longitudinalOffset: -2.1,
    });
    const box = sweptOutlineBounds(a, outline, dt);
    for (let i = 0; i <= 4; i++) {
      const t = (i * dt) / 4,
        h = a.heading + a.omega * t,
        c = Math.cos(h),
        s = Math.sin(h);
      for (const part of model.hull)
        for (const [x, y] of part.outline.outer) {
          const px = a.x + t * a.vx + (x + 1.2) * c - (y - 2.1) * s,
            py = a.y + t * a.vy + (x + 1.2) * s + (y - 2.1) * c;
          expect(
            px >= box.minX + 1 / 16 &&
              px <= box.maxX - 1 / 16 &&
              py >= box.minY + 1 / 16 &&
              py <= box.maxY - 1 / 16,
          ).toBe(true);
        }
    }
  }
});
it("keeps the bow recess clear while catching aft wingtips missed by a capsule", () => {
  const a = body("a");
  const rock = body("rock", {
    x: 4.5,
    y: 2,
    radius: 0.2,
    halfLength: 0,
    outline: undefined,
  });
  expect(stepContacts([a, rock], dt).bodies).toEqual([a, rock]);
  const wing = { ...rock, x: 6, y: -4, vx: -25 };
  const result = stepContacts([a, wing], dt);
  expect(result.impacts).toBe(1);
  expect(result.bodies[0].omega).toBeLessThan(0);
  expect(stepContacts([{ ...a, outline: undefined }, wing], dt).impacts).toBe(
    0,
  );
});
it("sweeps two thick bows at high speed without tunnelling or off-axis torque", () => {
  const a = body("a", { x: 1e9, y: -1e9 });
  const b = body("b", { x: a.x, y: a.y + 30, heading: Math.PI, vy: -2000 });
  const result = stepContacts([b, a], dt);
  expect(result).toEqual(stepContacts([a, b], dt));
  expect(result.exhausted).toBe(false);
  expect(result.impacts).toBe(1);
  expect(result.work.conservativeIterations).toBeLessThanOrEqual(4);
  const [p, q] = result.bodies;
  expect(q.y - p.y).toBeGreaterThan(12.125);
  expect(p.omega).toBeCloseTo(0);
  expect(q.omega).toBeCloseTo(0);
  expect(p.vy + q.vy).toBeCloseTo(-2000);
});
it("triggers at one cell beyond each boundary, including rotation-only approaches", () => {
  const a = body("a");
  expect(stepContacts([a, body("b", { y: 12.13, vy: -0.6 })], dt).impacts).toBe(
    1,
  );
  const b = body("b", { x: 11.14, omega: -1 });
  const result = stepContacts([a, b], dt);
  expect(result.impacts).toBeGreaterThan(0);
  expect(result.exhausted).toBe(false);
  expect(
    kinetic(result.bodies[0]) + kinetic(result.bodies[1]),
  ).toBeLessThanOrEqual(kinetic(b));
});
it("preserves notches and holes rather than filling a convex envelope", () => {
  const outline = contactOutline({
    radiusM: 10,
    airlocks: [],
    entries: [],
    hull: [
      {
        id: "shell",
        roofM: 1,
        outline: {
          outer: [
            [-4, -4],
            [4, -4],
            [4, 4],
            [1, 4],
            [1, 1],
            [-1, 1],
            [-1, 4],
            [-4, 4],
          ],
          holes: [
            [
              [-1, -3],
              [-1, -1],
              [1, -1],
              [1, -3],
            ],
          ],
        },
      },
    ],
  });
  expect(outline).toBeDefined();
  const a = body("a", { outline });
  for (const y of [2, -2]) {
    const rock = body("rock", {
      y,
      radius: 0.2,
      halfLength: 0,
      outline: undefined,
    });
    expect(stepContacts([a, rock], dt).bodies).toEqual([a, rock]);
    expect(stepContacts([a, { ...rock, vx: 60 }], dt).impacts).toBeGreaterThan(
      0,
    );
  }
});
it("recovers interlocked saves without repeatedly resolving internal seams", () => {
  const a = body("a"),
    b = body("b", { x: 0.25, heading: 0.7 });
  const r = stepContacts([a, b], dt);
  expect(r.exhausted).toBe(false);
  expect(r.work.eventPasses).toBeLessThan(4);
  expect(r.bodies.every((p) => kinetic(p) === 0)).toBe(true);
});
