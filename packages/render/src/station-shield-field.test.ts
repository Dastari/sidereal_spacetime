import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { stationHullModel } from "@sidereal/sim/station-hull";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createCombatBatch } from "./ship-activation-batch";
import { createShieldWaves, shieldLoops } from "./ship-shield-wave";
import { stationShieldFields } from "./station-shield-field";

it("lies just outside every wall that a shot can hit", () => {
  const fields = stationShieldFields(plan);
  expect([...fields.keys()]).toEqual(plan.wings.map(({ id }) => id));
  const rims = [...fields.values()].flatMap(
    (field) => shieldLoops(field, 1)[0]!.points,
  );
  // The highest wall of the hull lies on a wing's edge: the rim runs 1 m above.
  const top = Math.max(
    ...stationHullModel(stationStructure("keystone", 1)!).hull.flatMap((h) =>
      h.outline.outer.map(([, y]) => y),
    ),
  );
  expect(Math.max(...rims.map(({ y }) => y))).toBeCloseTo(top + 1, 1);
  // Points no more than about a metre apart, and not without end.
  expect(rims.length).toBeLessThan(6000);
  expect(stationShieldFields(plan)).toBe(fields);
});
it("answers near the hit only, and leaves the roof alone", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("station", scene),
      batch = createCombatBatch(scene),
      wave = createShieldWaves();
    const wing = plan.wings[0]!,
      field = stationShieldFields(plan).get(wing.id)!,
      [[x0, y0], [x1]] = field.hull[0]!.outline.outer as [
        [number, number],
        [number, number],
      ],
      at = [(x0 + x1) / 2, y0];
    const roof = vi.spyOn(batch, "shieldSurface"),
      lit: number[] = [];
    vi.spyOn(batch, "ribbon").mockImplementation((_, __, a) => {
      if (a.energy > 0.002) lit.push(Math.hypot(a.x - at[0]!, a.z + at[1]!));
    });
    for (const t of [0, 400, 900, 1300])
      wave(
        t
          ? []
          : [
              {
                key: "k",
                shipId: `station:keystone/${wing.id}`,
                sequence: 1n,
                activatedMicros: 1_000_000n,
                localX: at[0]!,
                localY: at[1]!,
                strength: 1,
                absorbed: 40,
                kind: "thermal",
                sector: 0,
                offsetM: 0.45,
              },
            ],
        () => ({ root, field }),
        t,
        1000 + t,
        batch,
        1,
        false,
      );
    expect(lit.length).toBeGreaterThan(10);
    expect(Math.max(...lit)).toBeLessThan(40);
    expect(roof).not.toHaveBeenCalled();
  } finally {
    engine.dispose();
  }
});
