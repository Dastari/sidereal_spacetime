import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { machineryMotion, playback, signalLevel } from "./orbital-motion";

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
