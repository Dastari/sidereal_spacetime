import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { InstrumentGlass } from "./prefab-ship/instrument-glass";
import { machineryMotion, playback } from "./orbital-motion";
import { hideAssetLight } from "./authored-asset-lighting";

test("of two reactors only the one that runs turns (#1220)", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    rotor = (object: string) => {
      const mesh = CreateBox(object, { width: 2 }, scene);
      mesh.material = new PBRMaterial("rotor", scene);
      // The picture names a reactor `core:`, the ship names its mount.
      mesh.metadata = { authoredStudy: { placementRanges: [{ object }] } };
      return mesh;
    },
    port = rotor("core:reactor-p"),
    starboard = rotor("core:reactor-s"),
    turned = (mesh: typeof port) =>
      mesh.rotation.length() +
      (mesh.rotationQuaternion?.toEulerAngles().length() ?? 0);
  const controls = {
    ...playback(),
    generating: true,
    generators: new Map([
      ["mount:reactor-p", true],
      ["mount:reactor-s", false],
    ]),
  };
  const step = machineryMotion([port, starboard], controls)!;
  for (let i = 0; i < 5; i++) step(0.05);
  expect(turned(port)).toBeGreaterThan(0);
  expect(turned(starboard)).toBe(0);
  const spill = scene.lights[0];
  expect(spill.isEnabled()).toBe(true);
  hideAssetLight(spill, true);
  spill.setEnabled(false);
  step(0.05);
  expect(spill.isEnabled()).toBe(false);
  hideAssetLight(spill, false);
  step(0.05);
  expect(spill.isEnabled()).toBe(true);
  engine.dispose();
});

test("the lamp of a reactor that stops goes dark, and is counted on only in the shared surfaces (#2969)", () => {
  const engine = new NullEngine(),
    lamp = (surface?: object) => {
      const scene = new Scene(engine),
        rotor = CreateBox("rotor", { width: 2 }, scene),
        controls = { ...playback(), generating: true };
      rotor.material = new PBRMaterial("rotor", scene);
      rotor.metadata = { surface };
      const step = machineryMotion([rotor], controls)!,
        [light] = scene.lights;
      for (let i = 0; i < 5; i++) step(0.05);
      expect(light.intensity).toBeGreaterThan(0);
      controls.generating = false;
      for (let i = 0; i < 400; i++) step(0.05);
      expect(light.intensity).toBe(0);
      return light;
    };
  expect(lamp().isEnabled()).toBe(false);
  const shared = lamp({});
  expect(shared.isEnabled()).toBe(true);
  // But not in a room that nobody sees.
  hideAssetLight(shared, true);
  engine.dispose();
});

test("the two drums of the largest reactor turn round their own middle (#1695)", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    drums = ["rotor", "rotor~1"].map((name, n) => {
      const mesh = CreateBox(name, { width: 0.2 }, scene);
      // As in a ship: the place is in the corners, not in the mesh.
      mesh.bakeTransformIntoVertices(Matrix.Translation(3, 1, n * 3.4));
      mesh.material = new PBRMaterial(name, scene);
      return mesh;
    });
  const step = machineryMotion(drums, { ...playback(), generating: true })!;
  for (let i = 0; i < 5; i++) step(0.05);
  drums.forEach((mesh, n) => {
    mesh.computeWorldMatrix(true);
    const { centerWorld } = mesh.getBoundingInfo().boundingBox;
    expect(mesh.rotationQuaternion!.toEulerAngles().length()).toBeGreaterThan(
      0,
    );
    expect(centerWorld.z).toBeCloseTo(n * 3.4);
    expect(centerWorld.y).toBeCloseTo(1);
  });
  engine.dispose();
});

test("remaining heat belongs to one nozzle, and losing the instruments clears the gauges", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      controls = playback();
    const lamp = (name: string, metadata: Record<string, string>) => {
      const mesh = CreateBox(name, {}, scene);
      mesh.material = new PBRMaterial(name, scene);
      mesh.metadata = metadata;
      return mesh;
    };
    const hot = lamp("emit_a@high", { driveSource: "mount-a" }),
      marker = lamp("emit_a", { driveSource: "mount-a" }),
      air = lamp("leaf_light", { instrumentLamp: "mount:air" }),
      oxygen = lamp("scr_blue@mid", { instrumentLamp: "mount:oxygen" }),
      glass = lamp("emit_b", { instrumentLamp: "mount:tank" }),
      cold = lamp("emit_a@high", { driveSource: "mount-b" }),
      trace = lamp("trace.1", { instrumentLamp: "mount:tank" });
    controls.thrustByMount = new Map();
    controls.generating = false;
    controls.instruments = new Map([
      ["mount:a", { heat: 1 }],
      ["mount:tank", { load: 0.5 }],
      ["mount:air", { load: 0.5 }],
    ]);
    controls.charge = new Map([
      ["mount:tank", { level: 0.5, charging: false }],
      ["mount:oxygen", { level: 0.25, charging: false }],
    ]);
    const step = machineryMotion(
      [hot, cold, marker, trace, glass, air, oxygen],
      controls,
    )!;
    const glow = (mesh: typeof hot) =>
      (mesh.material as PBRMaterial).emissiveIntensity;
    step(0.05);
    expect(glow(hot)).toBeGreaterThan(0);
    expect(glow(cold)).toBe(0);
    expect(glow(marker)).toBe(0);
    // The shader interpolates between dark and lit ends on each glass.
    const positions = glass.getVerticesData("position")!;
    expect(Array.from(glass.getVerticesData("glassHeight")!)).toEqual(
      Array.from(
        { length: positions.length / 3 },
        (_, i) => positions[3 * i + 1] + 0.5,
      ),
    );
    const cutoff = (mesh: typeof hot) =>
      (
        mesh.material!.pluginManager!.getPlugin(
          "InstrumentGlass",
        ) as InstrumentGlass
      ).cutoff;
    expect(glow(glass)).toBeGreaterThan(0);
    expect(cutoff(glass)).toBeCloseTo(0.5);
    expect(cutoff(oxygen)).toBeCloseTo(0.25);
    expect(glow(oxygen)).toBeGreaterThan(0);
    expect(cutoff(air)).toBeCloseTo(0.5);
    controls.charge = new Map([["mount:tank", { level: 0.1, charging: true }]]);
    step(0.05);
    expect(cutoff(glass)).toBeCloseTo(0.1);
    expect(glow(oxygen)).toBe(0);
    expect(cutoff(air)).toBeCloseTo(0.5);
    controls.instruments = new Map([
      ...controls.instruments,
      ["mount:air", { load: 1 }],
    ]);
    controls.paused = true;
    controls.charge = new Map([["mount:tank", { level: 1, charging: false }]]);
    step(0.05);
    expect(cutoff(glass)).toBeCloseTo(1);
    expect(cutoff(air)).toBeCloseTo(1);
    expect(glow(trace)).toBeGreaterThan(0);
    controls.damage = new Map([["mount:a", 1]]);
    step(0.05);
    expect(glow(hot)).toBe(0);
    controls.charge = undefined;
    controls.instruments = undefined;
    step(0.05);
    expect(glow(trace)).toBe(0);
    expect(glow(glass)).toBe(0);
    expect(glow(air)).toBe(0);
  } finally {
    engine.dispose();
  }
});
