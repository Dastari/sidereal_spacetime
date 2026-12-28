import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  buildWhenQuiet,
  createQuietBuild,
  keepShaders,
  shaderSample,
} from "./shader-keeping";

const shader = (engine: NullEngine, name: string) =>
  engine.createEffect(
    {
      vertexSource: "void main(){}",
      fragmentSource: `void main(){} // ${name}`,
    },
    {
      attributes: [],
      uniformsNames: [],
      uniformBuffersNames: [],
      samplers: [],
    } as never,
    engine,
  );

test("a shader is still there when its last user went and the next one comes", () => {
  const engine = new NullEngine();
  keepShaders(engine, 2);
  const gate = shader(engine, "gate");
  expect(shader(engine, "gate")).toBe(gate);
  gate.dispose();
  gate.dispose();
  expect(gate.isDisposed).toBe(false);
  expect(shader(engine, "gate")).toBe(gate);
  gate.dispose();
  // Only so many are kept, and never one in use is thrown away.
  const used = shader(engine, "used");
  for (const name of ["a", "b", "c", "d"]) shader(engine, name).dispose();
  shader(engine, "e");
  expect(gate.isDisposed).toBe(true);
  expect(used.isDisposed).toBe(false);
  used.dispose();
  engine.dispose();
});

test("small things get their shaders in a quiet moment, those that came later as well", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    material = new StandardMaterial("flame", scene);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const built = new Set<AbstractMesh>(),
    make = (name: string) => {
      const mesh = shaderSample(scene, name, material, { position: 3 }),
        isReady = mesh.isReady.bind(mesh);
      mesh.isReady = (...all) => {
        // Babylon asks each mesh in each picture, but not for its shader.
        if (all[0]) built.add(mesh);
        return isReady(...all);
      };
      return mesh;
    },
    some = [make("flame")];
  buildWhenQuiet(scene, () => some);
  const look = createQuietBuild(scene),
    pictures = async (n: number) => {
      for (let i = 0; i < n; i++) {
        scene.render();
        await new Promise((done) => setTimeout(done));
      }
    };
  look(0);
  await pictures(5);
  expect([...built]).toEqual(some);
  some.push(make("sign of a station that came later"));
  built.clear();
  look(500);
  await pictures(5);
  expect(built.size).toBe(0);
  look(1000);
  await pictures(5);
  expect([...built]).toEqual([some[1]]);
  // Never in the picture themselves.
  expect(some.every((mesh) => !mesh.isEnabled())).toBe(true);
  scene.dispose();
  engine.dispose();
});
