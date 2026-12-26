import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { machineryMotion, playback } from "./orbital-motion";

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
