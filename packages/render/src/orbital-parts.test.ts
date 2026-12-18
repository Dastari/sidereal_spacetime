import { afterEach, beforeEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { machineryMotion, playback } from "./orbital-motion";
import { canFire, atlasEffect } from "./orbital-effects";
import { articulateParts } from "./orbital-parts";

let scene: Scene;
beforeEach(() => {
  scene = new Scene(new NullEngine());
});
afterEach(() => {
  const engine = scene.getEngine();
  scene.dispose();
  engine.dispose();
});
function part(tag: string, x = 0, id = "a") {
  const m = CreateBox(tag, { size: 1 }, scene);
  m.bakeTransformIntoVertices(Matrix.Translation(x, 0, 0));
  m.metadata = {
    orbitalJoint: tag,
    orbitalFrame: Matrix.Translation(x, 0, 0),
    authoredStudy: { placementRanges: [{ object: id }] },
  };
  return m;
}
it.each([
  "scan",
  "rotor0",
  "blower1",
  "gyro0",
  "fan1",
  "vent0",
  "field",
  "louver2",
  "projector",
  "latch",
  "slew",
])(
  "moves %s with FX disabled and leaves the stationary housing untouched",
  (tag) => {
    const a = part(tag, 3),
      b = part(tag, -5, "b"),
      base = part("", 3);
    const controls = { ...playback(), effects: false };
    const step = articulateParts([a, b, base], controls)!;
    const pose = () => Array.from(a.computeWorldMatrix(true).m);
    const start = pose();
    step(0.09);
    const moving = pose();
    expect(moving).not.toEqual(start);
    expect(base.computeWorldMatrix(true).isIdentity()).toBe(true);
    for (const [mesh, x] of [
      [a, 3],
      [b, -5],
    ] as const) {
      const centre = Vector3.TransformCoordinates(
        new Vector3(x, 0, 0),
        mesh.computeWorldMatrix(true),
      );
      expect(centre.x).toBeCloseTo(x);
    }
    controls.paused = true;
    step(0.1);
    expect(pose()).toEqual(moving);
    controls.state = "off";
    step(0.1);
    expect(pose()).toEqual(start);
  },
);
it("acquires, jams and closes both slides without carrying a flight mesh", () => {
  const left = part("slideL"),
    right = part("slideR");
  const controls = playback();
  const step = articulateParts([left, right], controls)!;
  step(0.1);
  expect(left.position.x).toBe(0);
  controls.state = "firing";
  for (let n = 0; n < 5; n++) step(0.1);
  expect(left.position.x).toBeCloseTo(-0.9);
  expect(right.position.x).toBeCloseTo(0.9);
  controls.state = "damaged";
  step(0.1);
  expect(right.position.x).toBeGreaterThan(0);
  expect(right.position.x).toBeLessThan(0.3);
  controls.supply = 0;
  step(0.1);
  expect(right.position.x).toBe(0);
  expect(scene.meshes).toHaveLength(2);
});
it("keeps flight geometry independent of a powered idle or damaged housing", () => {
  const controls = playback(),
    id = "munition.torpedo.eclipse.xl";
  const body = part("");
  expect(canFire(id)).toBe(false);
  expect(canFire("battery.torpedo-launcher.aurora.xl")).toBe(true);
  expect(canFire("module.gravity-unit.md")).toBe(false);
  expect(
    atlasEffect(scene, id, Vector3.Zero(), Vector3.One(), controls),
  ).toBeUndefined();
  const step = machineryMotion([body], controls, id)!;
  step(0.1);
  expect(body.position.z).not.toBe(0);
  expect(
    atlasEffect(
      scene,
      "module.missile-pod.md",
      Vector3.Zero(),
      Vector3.One(),
      controls,
    ),
  ).toBeUndefined();
  const fx = atlasEffect(
    scene,
    "module.tractor-projector.md",
    Vector3.Zero(),
    Vector3.One(),
    controls,
  )!;
  for (const state of [
    "running",
    "firing",
    "damaged",
    "overload",
    "off",
  ] as const) {
    controls.state = state;
    fx(0.1);
    expect(scene.getMeshByName("spark")!.isEnabled()).toBe(
      state === "firing" || state === "overload",
    );
  }
});
it("restores the original signal colour after a fault and respects loss of supply", () => {
  const controls = playback(),
    m = part("");
  const lamp = new PBRMaterial("emit_a", scene);
  lamp.emissiveColor.set(0.02, 0.4, 1);
  m.material = lamp;
  const step = machineryMotion([m], controls, "module.console.command.sm")!;
  controls.state = "damaged";
  step(0.1);
  expect(lamp.emissiveColor.r).toBe(1);
  controls.state = "running";
  step(0.1);
  expect(lamp.emissiveColor.b).toBe(1);
  controls.supply = 0;
  step(0.1);
  expect(lamp.emissiveIntensity).toBe(0);
});
it("stalls only the affected installation and resumes on repair", () => {
  const a = part("fan0", 0, "propulsion:a"),
    b = part("fan0", 0, "mount:b");
  const controls = playback();
  const damage = new Map<string, "off" | "damaged">([["mount:a", "off"]]);
  controls.mountFaults = damage;
  const move = articulateParts([a, b], controls)!;
  move(0.08);
  expect(a.rotationQuaternion!.y).toBe(0);
  expect(b.rotationQuaternion!.y).not.toBe(0);
  damage.set("mount:a", "damaged");
  move(0.08);
  const slow = a.rotationQuaternion!.y;
  expect(slow).toBeGreaterThan(0);
  damage.clear();
  move(0.08);
  expect(a.rotationQuaternion!.y).toBeGreaterThan(2 * slow);
});
