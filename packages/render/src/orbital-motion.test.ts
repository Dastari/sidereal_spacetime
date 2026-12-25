import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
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
