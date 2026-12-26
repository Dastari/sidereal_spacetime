import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { crewStudyItem } from "@sidereal/content/crew-study";
import { expect, it } from "vitest";
import { createLampLight } from "./lamp-light";
import { weaponFeelSettings } from "./settings";

it("holds the hinge fixed while hot and waits for ammunition before restoring rounds", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const lamp = createLampLight(scene, crewStudyItem({ id: "rifle" })!.lights!);
  const rig = () => {
    const root = new TransformNode("placement", scene);
    const vent = new TransformNode("vent", scene);
    vent.parent = root;
    vent.position.set(0, 0.31, -0.37);
    vent.rotationQuaternion = Quaternion.Identity();
    const rounds = new TransformNode("rounds", scene);
    rounds.parent = root;
    const core = new Mesh("barrel", scene);
    core.parent = root;
    const material = new PBRMaterial("slot:metal@core", scene);
    core.material = material;
    const cell = new Mesh("cell", scene);
    cell.parent = root;
    const charge = new PBRMaterial("slot:emit_b@charge", scene);
    charge.emissiveColor.set(0.2, 0.8, 1);
    cell.material = charge;
    lamp.bind(root);
    return { vent, rounds, material, charge };
  };
  const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  try {
    const near = rig();
    expect(near.material.emissiveIntensity).toBe(0);
    for (let i = 0; i < 14; i++) lamp.play("fire");
    lamp.setEmpty(true);
    frame();
    expect(near.vent.rotationQuaternion!.x).toBeGreaterThan(0);
    expect(near.vent.position.asArray()).toEqual([0, 0.31, -0.37]);
    expect(near.rounds.isEnabled()).toBe(false);
    const far = rig();
    expect(far.material.emissiveIntensity).toBeGreaterThan(1);
    expect(far.rounds.isEnabled()).toBe(false);
    weaponFeelSettings(scene).reducedMotion = true;
    lamp.play("reload");
    frame();
    expect(far.vent.rotationQuaternion!.x).toBe(0);
    expect(far.material.emissiveIntensity).toBeLessThan(1);
    expect(far.rounds.isEnabled()).toBe(false);
    expect(far.charge.emissiveIntensity).toBe(0);
    expect(far.charge.albedoColor.b).toBeLessThan(0.01);
    lamp.setEmpty(false);
    frame();
    expect(far.rounds.isEnabled()).toBe(true);
    expect(far.charge.albedoColor.b).toBeGreaterThan(0.05);
  } finally {
    lamp.dispose();
    scene.dispose();
    engine.dispose();
  }
});
