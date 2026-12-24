import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { machineryMotion, playback, signalLevel } from "./orbital-motion";

it("tints only the nozzle with the jet and respects achieved thrust at redline", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const nozzle = CreateBox("nozzle", {}, scene);
    nozzle.metadata = { driveSource: "bank" };
    const lamp = new PBRMaterial("emit_a", scene);
    nozzle.material = lamp;
    const controls = playback();
    const thrust = new Map([["bank", 1]]);
    controls.thrustByMount = thrust;
    const tick = machineryMotion([nozzle], controls)!;
    tick(0.05);
    expect(lamp.emissiveColor.b).toBe(1);
    controls.redline = true;
    tick(0.05);
    expect(lamp.emissiveColor.r).toBeGreaterThan(0.045);
    expect(lamp.emissiveColor.r).toBeLessThan(lamp.emissiveColor.b);
    for (let i = 0; i < 8; i++) tick(0.05);
    expect(lamp.emissiveColor.r).toBe(1);
    expect(lamp.emissiveColor.b).toBeLessThan(0.05);
    thrust.clear();
    tick(0.05);
    expect(lamp.emissiveIntensity).toBe(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("gives engines the glow of their ship and still turns red at redline", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const nozzle = CreateBox("nozzle", {}, scene),
      lamp = (nozzle.material = new PBRMaterial("emit_a@high", scene));
    nozzle.metadata = { driveSource: "bank" };
    lamp.albedoColor.set(0.05, 0.48, 1);
    const pink = new Color3(0.85, 0.3, 1),
      controls = playback();
    Object.assign(controls, { plume: pink, thrust: 0 });
    const step = machineryMotion([nozzle], controls)!;
    step(0.016);
    // Off, the glass is pink as well.
    expect(lamp.albedoColor.r).toBeGreaterThan(2 * lamp.albedoColor.g);
    controls.thrust = 1;
    step(0.016);
    expect(lamp.emissiveColor.equalsWithEpsilon(pink, 0.001)).toBe(true);
    controls.redline = true;
    for (let i = 0; i < 40; i++) step(0.016);
    expect(lamp.emissiveColor.b).toBeLessThan(0.05);
    expect(lamp.emissiveColor.r).toBeGreaterThan(0.95);
  } finally {
    engine.dispose();
  }
});

it("stops rotors, cooling bounce and telemetry together without changing other lamps", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const controls = playback();
  try {
    const parts = ["core.1", "trace.3", "rotor", "emit_a"].map((name) => {
      const mesh = CreateBox(name, { width: 2 }, scene);
      const material = new PBRMaterial(name, scene);
      mesh.material = material;
      return { mesh, material };
    });
    const [core, screen, rotor, lamp] = parts;
    const tick = machineryMotion(
      parts.map((p) => p.mesh),
      controls,
    )!;
    tick(0.05);
    const q = rotor.mesh.rotationQuaternion!.clone();
    expect(screen.material.emissiveIntensity).toBeGreaterThan(0);
    expect(scene.lights).toHaveLength(1);
    expect(core.material.emissiveColor.b).toBe(1);
    controls.paused = true;
    tick(0.06);
    expect(q.equals(rotor.mesh.rotationQuaternion!)).toBe(true);
    controls.paused = false;
    controls.state = "overload";
    tick(0.06);
    expect(core.material.emissiveColor.r).toBe(1);
    expect(q.equals(rotor.mesh.rotationQuaternion!)).toBe(false);
    controls.state = "off";
    tick(0.1);
    expect(screen.material.emissiveIntensity).toBe(0);
    expect(core.material.emissiveIntensity).toBe(0);
    expect(lamp.material.emissiveIntensity).toBe(1);
    expect(scene.lights[0].intensity).toBe(0);
    rotor.mesh.dispose();
    expect(scene.lights).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
it("drives sequential display phases from elapsed time", () => {
  expect(signalLevel("running", 0, 0)).toBe(1);
  expect(signalLevel("running", 0, 2)).toBe(0);
  expect(signalLevel("running", Math.PI / 4.6, 1)).toBeCloseTo(1);
  expect(signalLevel("off", 12, 2)).toBe(0);
});

it.each([
  ["upright", 1.332, 1.018, 1.318, "y"],
  ["transverse", 1.028, 1.322, 1.318, "x"],
  ["long", 2.056, 1.518, 1.516, "x"],
  ["rotated", 1.318, 1.322, 1.028, "z"],
] as const)(
  "keeps the %s collar axial while ramping generator output",
  (_, width, height, depth, axis) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const rotor = CreateBox("rotor", { width, height, depth }, scene);
      rotor.material = new PBRMaterial("rotor", scene);
      const jacket = CreateBox("core", {}, scene),
        light = new PBRMaterial("core.0", scene);
      jacket.material = light;
      const controls = playback();
      const step = machineryMotion([rotor, jacket], controls)!;
      controls.load = 0;
      step(0.05);
      const q = rotor.rotationQuaternion!.clone();
      expect(q[axis]).toBeCloseTo(Math.sin((0.85 * 0.05) / 2));
      expect(light.emissiveColor.b).toBe(1);
      const nominal = light.emissiveIntensity;
      controls.paused = true;
      controls.load = 1;
      step(0.05);
      expect(q.equals(rotor.rotationQuaternion!)).toBe(true);
      expect(light.emissiveColor.r).toBe(1);
      expect(light.emissiveColor.b).toBeLessThan(0.01);
      expect(scene.lights[0].diffuse.equals(light.emissiveColor)).toBe(true);
      const hot = light.emissiveIntensity;
      expect(hot).toBeGreaterThan(nominal);
      controls.paused = false;
      step(0.05);
      expect(rotor.rotationQuaternion![axis]).toBeCloseTo(
        Math.sin(((0.85 + 4.6) * 0.05) / 2),
      );
      expect(hot - light.emissiveIntensity).toBeGreaterThan(0.15);
      controls.generating = false;
      step(0.05);
      expect(scene.lights[0].intensity).toBe(0);
      expect(light.emissiveIntensity).toBe(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  },
);

it("dims individual nozzles with achieved output, even on a paused or missing feed", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const controls = playback(),
      levels = new Map([
        ["mount-a", 0.25],
        ["mount-b", 1],
      ]);
    controls.thrustByMount = levels;
    controls.paused = true;
    const drives = [...levels.keys()].map((driveSource) => {
      const mesh = CreateBox("outlet", {}, scene);
      mesh.metadata = { driveSource };
      mesh.material = new PBRMaterial("emit_a@high", scene);
      return mesh;
    });
    const step = machineryMotion(drives, controls)!;
    const intensity = () =>
      drives.map((m) => (m.material as PBRMaterial).emissiveIntensity);
    step(0.04);
    expect(intensity()).toEqual([0.25, 1]);
    levels.delete("mount-b");
    step(0.04);
    expect(intensity()).toEqual([0.25, 0]);
    levels.set("mount-a", NaN);
    step(0.04);
    expect(intensity()).toEqual([0, 0]);
    levels.set("mount-a", 0.5);
    step(0.04);
    expect(intensity()[0]).toBeGreaterThan(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("culls reactor-bounce receivers to local range and disables the light when off or cold", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const rotor = CreateBox("rotor", { size: 1 }, scene);
    rotor.material = new PBRMaterial("rotor", scene);
    rotor.metadata = { role: "equipment" };
    const nearFloor = CreateBox("near", { size: 1 }, scene);
    nearFloor.metadata = { role: "floor" };
    nearFloor.bakeCurrentTransformIntoVertices();
    const farEquip = CreateBox("far", { size: 1 }, scene);
    farEquip.metadata = { role: "equipment" };
    farEquip.position.set(12, 0, 0);
    farEquip.bakeCurrentTransformIntoVertices();
    const controls = playback();
    const step = machineryMotion([rotor, nearFloor, farEquip], controls)!;
    expect(scene.lights).toHaveLength(1);
    const bounce = scene.lights[0];
    expect(bounce.includedOnlyMeshes).toContain(rotor);
    expect(bounce.includedOnlyMeshes).toContain(nearFloor);
    expect(bounce.includedOnlyMeshes).not.toContain(farEquip);
    step(0.05);
    expect(bounce.isEnabled(false)).toBe(true);
    expect(bounce.intensity).toBeGreaterThan(0);
    controls.generating = false;
    step(0.05);
    expect(bounce.intensity).toBe(0);
    expect(bounce.isEnabled(false)).toBe(false);
    controls.generating = true;
    step(0.05);
    expect(bounce.isEnabled(false)).toBe(true);
    expect(bounce.intensity).toBeGreaterThan(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
