import { expect, it } from "vitest";
import {
  SHIP_PLANS,
  SMALL_CRAFT,
  prefabById,
  SHUTTLES,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  boostedBow,
  burn,
  createShipExhaust,
  prefabNozzleLayout,
  type ExhaustJet,
} from "./exhaust";

it("lights an engine with a gulp, follows the throttle and dies away", () => {
  const main = { kind: "main" as const, throttle: 1, shown: 0, kick: 0 };
  expect(burn(main, 1 / 60)).toBeLessThan(0.3);
  expect(main.kick).toBeGreaterThan(0.8);
  for (let i = 0; i < 60; i++) burn(main, 1 / 60);
  expect(main.shown).toBe(1);
  expect(main.kick).toBeLessThan(0.05);
  main.throttle = 0;
  expect(burn(main, 0.1)).toBeGreaterThan(0.5);
  for (let i = 0; i < 90; i++) burn(main, 1 / 60);
  expect(main.shown).toBe(0);
  // A long frame never goes past the throttle.
  main.throttle = 0.4;
  expect(burn(main, 5)).toBeLessThanOrEqual(0.4);
});

it("the overdrive lights the small jets in the bow that push the ship back, and no others", () => {
  const jet = (id: string, kind: ExhaustJet["kind"], y: number, throttle = 1) =>
    ({
      ...{ id, kind, radius: 0.1, nozzleX: 0, nozzleY: 4 * y, height: 1 },
      ...{ exhaustX: Math.sqrt(1 - y * y), exhaustY: y, throttle },
    }) satisfies ExhaustJet;
  const back = [
      jet("bow-p", "rcs", 1),
      jet("bow-s", "rcs", 1, 0.3),
      jet("side", "rcs", 0),
      jet("main", "main", -1, 0),
    ],
    flames = (heat: number, on = true, jets: ExhaustJet[] = back) =>
      boostedBow(jets, heat, on)
        .slice(jets.length)
        .map(({ id, throttle }) => [id, throttle]);
  expect(flames(0)).toEqual([]);
  expect(flames(1)).toEqual([
    ["boost:bow-p", 1],
    ["boost:bow-s", 0.3],
  ]);
  // It grows with the overdrive, and sinks back when that stops.
  expect(flames(0.5)[0]![1]).toBe(0.5);
  expect(flames(0.5, false)[0]![1]).toBe(0);
  // Ahead at full boost the jets in the bow only steer.
  expect(flames(1, true, [back[0]!, jet("main", "main", -1)])).toEqual([]);
});

it("no engine of any ship has a flame to the side, and every ship shows at the bow that it brakes", () => {
  const catalog = defaultPrefabComponentCatalog();
  for (const doc of [
    ...[...SHIP_PLANS, ...SMALL_CRAFT],
    ...SHUTTLES.map((id) => prefabById(id)!),
  ]) {
    const jets = prefabNozzleLayout(doc, catalog),
      steering = new Set(
        doc.mounts
          .filter((m) => catalog.get(m.component)?.maneuverThrustN)
          .map((m) => `mount-${m.id}`),
      );
    // The engines can also push back, which their models have no opening for.
    expect(
      prefabFlightModel(doc, catalog).parts.some((p) =>
        p.sourceId.endsWith("#reverser"),
      ),
      doc.id,
    ).toBe(true);
    for (const jet of jets)
      if (!steering.has(jet.id.split("#", 1)[0]!))
        expect(jet.exhaustY, `${doc.id} ${jet.id}`).toBeCloseTo(-1);
    expect(
      jets.filter((j) => j.exhaustY > 0.75).length,
      doc.id,
    ).toBeGreaterThan(1);
  }
});

it("keeps its flames wherever a ship flies, turns and lights more of them", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      camera = new FreeCamera("eye", new Vector3(0, 90, 0), scene),
      ship = new TransformNode("ship", scene),
      exhaust = createShipExhaust(scene, ship, "federation"),
      jets = prefabNozzleLayout(
        prefabById("fed.m.wayfarer-plan")!,
        defaultPrefabComponentCatalog(),
      ).map((n) => ({ ...n, throttle: 1 }));
    camera.setTarget(Vector3.Zero());
    for (let i = 0; i < 12; i++) {
      ship.position.set(i * 50, 0, i * -20);
      ship.rotation.y = i * 0.7;
      camera.position.set(i * 50, 90, i * -20);
      exhaust.update(jets.slice(0, i < 6 ? 2 : undefined), i * 16);
      scene.render();
      const lit = exhaust.meshes().filter((m) => m.isEnabled());
      expect(lit.length).toBeGreaterThan(0);
      expect(scene.getActiveMeshes().length, `picture ${i}`).toBe(lit.length);
      for (const mesh of lit) {
        const { minimumWorld: lo, maximumWorld: hi } =
          mesh.getBoundingInfo().boundingBox;
        for (const local of (mesh as Mesh).thinInstanceGetWorldMatrices())
          for (const z of [0, 1]) {
            const p = Vector3.TransformCoordinates(
              Vector3.TransformCoordinates(new Vector3(0, 0, z), local),
              mesh.getWorldMatrix(),
            );
            for (const axis of ["x", "y", "z"] as const) {
              expect(p[axis]).toBeGreaterThanOrEqual(lo[axis] - 1e-6);
              expect(p[axis]).toBeLessThanOrEqual(hi[axis] + 1e-6);
            }
          }
      }
    }
    // And they are left out where nobody looks.
    camera.position.x += 5000;
    scene.render();
    expect(scene.getActiveMeshes().length).toBe(0);
  } finally {
    engine.dispose();
  }
});

it("draws all flames of a ship at once, each where its nozzle blows, and none when they are out", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      flames = createShipExhaust(
        scene,
        new TransformNode("ship", scene),
        "federation",
      ),
      jets = prefabNozzleLayout(
        prefabById("fed.m.wayfarer-plan")!,
        defaultPrefabComponentCatalog(),
      ).map((n) => ({ ...n, throttle: 1 })),
      drawn = () =>
        flames.meshes().filter((m): m is Mesh => m.isEnabled() && m.isVisible);
    expect(drawn()).toHaveLength(0);
    flames.update(jets, 0);
    expect(jets.length).toBeGreaterThan(12);
    expect(drawn().length).toBeLessThan(4);
    expect(drawn().reduce((n, m) => n + m.thinInstanceCount, 0)).toBe(
      flames.litCount(),
    );
    const all = drawn().flatMap((mesh) =>
      mesh.thinInstanceGetWorldMatrices().map((m) => ({ mesh, m })),
    );
    for (const j of jets) {
      const at = new Vector3(j.nozzleX, j.height, -j.nozzleY),
        blows = new Vector3(j.exhaustX, 0, -j.exhaustY).normalize(),
        mine = all.filter(
          ({ m }) =>
            Vector3.Distance(m.getTranslation(), at) < 1e-4 &&
            Vector3.TransformNormal(Vector3.Forward(), m)
              .normalize()
              .equalsWithEpsilon(blows, 1e-4),
        );
      expect(mine.length, j.id).toBeGreaterThan(0);
    }
    // A ship is left out by her bounds: no flame may reach out of them.
    for (const { mesh, m } of all) {
      const { minimumWorld: lo, maximumWorld: hi } =
          mesh.getBoundingInfo().boundingBox,
        points = mesh.getVerticesData("position")!;
      for (let i = 0; i < points.length; i += 3) {
        const p = Vector3.TransformCoordinates(Vector3.FromArray(points, i), m);
        for (const axis of ["x", "y", "z"] as const) {
          expect(p[axis]).toBeGreaterThanOrEqual(lo[axis]);
          expect(p[axis]).toBeLessThanOrEqual(hi[axis]);
        }
      }
    }
    flames.update([], 40);
    expect(drawn()).toHaveLength(0);
    flames.dispose();
  } finally {
    engine.dispose();
  }
});
