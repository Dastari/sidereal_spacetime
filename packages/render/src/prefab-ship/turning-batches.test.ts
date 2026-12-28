import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { helmBatches, turningBatches } from "./helm-detail-batches";
import { moldedLightRig } from "../molded-plastic";
import { configureShipBatches } from "./ship-palette";

/** Three guns with a turning part and a lamp each, a magazine and a piece of hull. */
function ship() {
  const engine = new NullEngine();
  engine.getCaps().textureFloat = true;
  const scene = new Scene(engine),
    bank = new TransformNode("authored-template:flight", scene),
    paint = new PBRMaterial("solid", scene);
  configureShipBatches(scene);
  const finish = (m: PBRMaterial) => {
    m.metallic = 0;
    m.roughness = 0.4;
    return m;
  };
  finish(paint);
  const part = (
    object: string,
    piece: string,
    more: object,
    material = paint,
  ) => {
    const mesh = CreateBox(object, {}, scene);
    mesh.parent = bank;
    mesh.material = material;
    mesh.metadata = {
      ...more,
      authoredStudy: { placementRanges: [{ object, piece }] },
    };
    return mesh;
  };
  const guns = [1, 2, 3].map((n) => {
      const lamp = finish(new PBRMaterial("emit_a@gun", scene));
      lamp.emissiveColor = new Color3(0, 0.5, 1);
      return {
        lamp,
        turret: part(`mount:${n}`, "module.autocannon.md", {
          orbitalJoint: "yaw",
        }),
        light: part(
          `mount:${n}`,
          "module.autocannon.md",
          { gunLamp: `mount:${n}` },
          lamp,
        ),
      };
    }),
    rounds = part("mount:4", "module.magazine.md", { orbitalJoint: "stock" }),
    hull = part("hull", "hull.straight.a", {});
  moldedLightRig(scene).include(bank.getChildMeshes());
  const drawn = () =>
      (bank.getChildMeshes() as Mesh[]).filter((m) => m.layerMask !== 0),
    ready = () => {
      for (const m of bank.getChildMeshes())
        if (m.metadata?.helmBatch) m.isReady = () => true;
    };
  return { engine, bank, guns, rounds, hull, drawn, ready };
}

test("the guns of a ship are one mesh, and still turn and shine by themselves", () => {
  const { engine, bank, guns, rounds, hull, drawn, ready } = ship(),
    joined = turningBatches(bank)!;
  ready();
  joined.update(true);
  expect(drawn()).toHaveLength(3);
  expect(drawn()).toEqual(expect.arrayContaining([rounds, hull]));
  const parts = drawn().find((m) => m.metadata.helmBatch)!;
  const corners = () => Array.from(parts.getVerticesData("position")!),
    before = corners(),
    // Turret, lamp, turret, lamp …
    each = before.length / 6;
  guns[1]!.turret.rotationQuaternion = Quaternion.RotationYawPitchRoll(1, 0, 0);
  guns[1]!.lamp.emissiveIntensity = 3;
  joined.update(true);
  const after = corners();
  let rebuilds = 0;
  bank.onAfterWorldMatrixUpdateObservable.add(() => rebuilds++);
  joined.update(true);
  expect(rebuilds).toBe(0);
  // A new bearing in this same render id updates its vertices only.
  guns[1]!.turret.rotationQuaternion!.copyFromFloats(0, 0, 0, 1);
  joined.update(true);
  expect(corners()).toEqual(before);
  expect(rebuilds).toBe(0);
  const piece = (all: number[], n: number) =>
    all.slice(n * each, (n + 1) * each);
  expect(
    [0, 1, 2, 3, 4, 5].filter(
      (n) => piece(after, n).join() !== piece(before, n).join(),
    ),
  ).toEqual([2]);
  // One value of light for each lamp.
  const light = (
    parts.material as PBRMaterial
  ).emissiveTexture!.getInternalTexture()!._bufferView as Float32Array;
  expect([1, 3, 5].map((n) => light[4 * n + 2])).toEqual([1, 3, 1]);
  joined.dispose();
  expect(drawn()).toHaveLength(8);
  engine.dispose();
});

test("from afar a gun waits until its turn can be seen, and is right again at once from near", () => {
  const { engine, bank, guns, drawn, ready } = ship(),
    joined = turningBatches(bank)!;
  ready();
  joined.update(true);
  const parts = drawn().find((m) => m.metadata.helmBatch)!,
    corners = () => Array.from(parts.getVerticesData("position")!),
    turret = guns[1]!.turret,
    // The corner of a box of one metre goes 0.7 m for each radian.
    turn = (angle: number) =>
      (turret.rotationQuaternion = Quaternion.RotationYawPitchRoll(
        angle,
        0,
        0,
      ));
  const rest = corners();
  for (const angle of [0.01, 0.05, 0.1]) {
    turn(angle);
    joined.update(true, 0.1);
    expect(corners()).toEqual(rest);
  }
  // Small steps add up.
  turn(0.15);
  joined.update(true, 0.1);
  const seen = corners();
  expect(seen).not.toEqual(rest);
  turn(0.2);
  joined.update(true, 0.1);
  expect(corners()).toEqual(seen);
  // It stands still now, and the ship comes nearer.
  joined.update(true, 0.1);
  joined.update(true, 0.02);
  const near = corners();
  expect(near).not.toEqual(seen);
  joined.update(true);
  expect(corners()).toEqual(near);
  joined.dispose();
  engine.dispose();
});

test("a gun that is marked or hidden brings the separate meshes back", () => {
  const { engine, bank, guns, drawn, ready } = ship(),
    joined = turningBatches(bank)!;
  ready();
  joined.update(true);
  expect(drawn()).toHaveLength(3);
  guns[0]!.turret.renderOutline = true;
  joined.update(true);
  expect(drawn()).toHaveLength(8);
  guns[0]!.turret.renderOutline = false;
  joined.update(true);
  expect(drawn()).toHaveLength(3);
  // The version for a distant own ship leaves the guns to this one.
  expect(drawn().filter((m) => m.metadata.helmBatch)).toHaveLength(1);
  const far = helmBatches(bank, bank)!;
  ready();
  far.update(true);
  expect(guns.every(({ turret }) => turret.layerMask === 0)).toBe(true);
  far.update(false);
  expect(guns.every(({ turret }) => turret.layerMask === 0)).toBe(true);
  engine.dispose();
});

test("a lamp that dims and takes the colour of its glass along stays in the one mesh", () => {
  const { engine, bank, guns, drawn, ready } = ship(),
    joined = turningBatches(bank)!;
  ready();
  joined.update(true);
  const paint = drawn().find((m) => m.metadata.helmBatch)!
      .material as PBRMaterial,
    texels = (of: "albedoTexture" | "emissiveTexture") =>
      paint[of]!.getInternalTexture()!._bufferView as Float32Array;
  // The dish and the shield emitters of a flying ship do this in every picture.
  const { lamp } = guns[1]!;
  lamp.albedoColor.set(0.25, 0.5, 0.75);
  lamp.emissiveColor.set(0, 0, 0);
  joined.update(true);
  expect(drawn()).toHaveLength(3);
  // Turret, lamp, turret, lamp …
  expect([...texels("albedoTexture").subarray(12, 15)]).toEqual([
    0.25, 0.5, 0.75,
  ]);
  expect([...texels("emissiveTexture").subarray(12, 15)]).toEqual([0, 0, 0]);
  expect([...texels("albedoTexture").subarray(4, 7)]).toEqual([1, 1, 1]);
  engine.dispose();
});
