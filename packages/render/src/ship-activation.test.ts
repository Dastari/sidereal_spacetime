import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createMountEffects } from "./ship-activation";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { articulateParts } from "./orbital-parts";

it("presents only new authorized mount events and returns the light-free cue to its pool", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("ship", scene);
    const binding = {
      doc: PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!,
      catalog: defaultPrefabComponentCatalog(),
      root,
    };
    const effects = createMountEffects(scene);
    const event = {
      shipId: "w",
      mountId: "turret",
      key: "w/turret",
      sequence: 1n,
      activatedMicros: 5000000n,
    };
    const update = (now: number, reduced = false) =>
      effects.update([event], "w", () => binding, now, reduced, 5000);
    expect(update(0)).toBe(false);
    event.sequence++;
    expect(update(50)).toBe(true);
    expect(effects.active.has("mount:turret")).toBe(true);
    expect(scene.meshes).toHaveLength(1);
    expect(scene.lights).toHaveLength(0);
    expect(update(300)).toBe(true);
    expect(scene.meshes[0].isEnabled()).toBe(false);
    expect(update(500)).toBe(false);
    event.sequence++;
    expect(update(600, true)).toBe(true);
    expect(effects.active.size).toBe(0);
    expect(scene.meshes).toHaveLength(1);
  } finally {
    engine.dispose();
  }
});

it.each([0, Math.PI / 2, -Math.PI / 2, Math.PI / 4])(
  "keeps a Wren burst on heading %s and flashes only at the accepted endpoint",
  (heading) => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      scene.useRightHandedSystem = true;
      const root = new TransformNode("ship", scene);
      const target = {
        doc: PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!,
        catalog: defaultPrefabComponentCatalog(),
        root,
      };
      const fx = createMountEffects(scene);
      const event = {
        key: "w/turret",
        shipId: "w",
        mountId: "turret",
        sequence: 1n,
        activatedMicros: 5000000n,
        localHeading: heading,
        distanceM: 12,
        hit: true,
      };
      const show = (time: number) =>
        fx.update([event], "w", () => target, time, false, 5000);
      show(0);
      event.sequence++;
      show(10);
      expect(fx.headings.get("mount:turret")).toBeCloseTo(heading);
      const pulse = scene.meshes[0];
      expect(
        Math.hypot(pulse.position.x, pulse.position.z - 0.5),
      ).toBeGreaterThan(1.23);
      show(99);
      expect(pulse.scaling.z).toBeGreaterThan(pulse.scaling.x);
      expect(pulse.rotation.y).toBeCloseTo(heading);
      const dx = -Math.sin(heading),
        dz = -Math.cos(heading);
      // Wren's actual joint pivot is (0, 0.5) in the ship's X/Z frame.
      // The planted model's asymmetric bounding box is centred elsewhere.
      expect((pulse.position.z - 0.5) * dx - pulse.position.x * dz).toBeCloseTo(
        0,
      );
      expect(
        Math.hypot(pulse.position.x, pulse.position.z - 0.5) +
          pulse.scaling.z / 2,
      ).toBeLessThanOrEqual(12);
      show(190);
      expect(pulse.position.x).toBeCloseTo(dx * 12);
      expect(pulse.position.z).toBeCloseTo(0.5 + dz * 12);
      expect(pulse.scaling.z).toBeCloseTo(pulse.scaling.x);
      const flashWidth = pulse.scaling.x;
      show(245);
      expect(pulse.scaling.x).toBeLessThan(flashWidth);
      show(300);
      expect(pulse.isEnabled()).toBe(false);
      event.sequence++;
      event.hit = false;
      show(350);
      show(530);
      expect(pulse.isEnabled()).toBe(false);
      expect(scene.meshes).toHaveLength(1);
      expect(scene.lights).toHaveLength(0);
      fx.update([], undefined, () => target, 600, false, 5000);
      expect(fx.headings.size).toBe(0);
    } finally {
      engine.dispose();
    }
  },
);

it("keeps the joint and moving sub-pivot together on the accepted bearing between events", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const pivot = Matrix.Translation(0, 0, 0.5);
    const yaw = CreateBox("yaw", { size: 1 }, scene);
    const moving = CreateBox("recoil", { size: 1 }, scene);
    for (const mesh of [yaw, moving]) {
      mesh.metadata = {
        orbitalJoint: mesh.name,
        orbitalFrame: pivot,
        authoredStudy: { placementRanges: [{ object: "mount:turret" }] },
      };
    }
    moving.bakeTransformIntoVertices(Matrix.Translation(0, 0, -0.5));
    const active = new Set(["mount:turret"]);
    const step = articulateParts([yaw, moving], {
      state: "running",
      paused: false,
      activeMounts: active,
      mountHeadings: new Map([["mount:turret", Math.PI / 2]]),
    })!;
    step(0.05);
    const center = () =>
      Vector3.TransformCoordinates(
        new Vector3(0, 0, -0.5),
        moving.computeWorldMatrix(true),
      );
    expect(center().x).toBeLessThan(-0.9);
    expect(center().x).toBeGreaterThan(-1);
    expect(center().z).toBeCloseTo(0.5);
    expect(
      moving.rotationQuaternion!.equalsWithEpsilon(yaw.rotationQuaternion!),
    ).toBe(true);
    active.clear();
    step(0.1);
    expect(center().x).toBeCloseTo(-1);
    expect(center().z).toBeCloseTo(0.5);
  } finally {
    engine.dispose();
  }
});
