import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type {
  Effect,
  IEffectCreationOptions,
} from "@babylonjs/core/Materials/effect";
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
import * as pipelines from "./webgpu-pipeline-prewarm";

const shader = (
  engine: NullEngine,
  name: string,
  onError: (effect: Effect, errors: string) => void,
) => {
  const options: IEffectCreationOptions = {
    attributes: [],
    uniformsNames: [],
    uniformBuffersNames: [],
    samplers: [],
    defines: "",
    fallbacks: null,
    onCompiled: null,
    onError,
  };
  return engine.createEffect(
    {
      vertexSource: "void main(){}",
      fragmentSource: `void main(){} // ${name}`,
    },
    options,
    engine,
  );
};

test("a shader is still there when its last user went and the next one comes", async () => {
  const engine = new NullEngine();
  const errors = new Set<string>();
  const recordError = (_effect: Effect, message: string) => {
    errors.add(message);
  };
  engine.onEffectErrorObservable.add(({ errors: message }) => {
    errors.add(message);
  });
  try {
    keepShaders(engine, 2);
    const gate = shader(engine, "gate", recordError);
    expect(shader(engine, "gate", recordError)).toBe(gate);
    gate.dispose();
    gate.dispose();
    expect(gate.isDisposed).toBe(false);
    expect(shader(engine, "gate", recordError)).toBe(gate);
    gate.dispose();
    // Only so many are kept, and never one in use is thrown away.
    const used = shader(engine, "used", recordError);
    const extra = ["a", "b", "c", "d"].map((name) => {
      const effect = shader(engine, name, recordError);
      effect.dispose();
      return effect;
    });
    const latest = shader(engine, "e", recordError);
    expect(gate.isDisposed).toBe(true);
    expect(extra.map((effect) => effect.isDisposed)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(used.isDisposed).toBe(false);
    await new Promise((done) => setTimeout(done, 0));
    expect([...errors]).toEqual([]);
    expect(used.isReady()).toBe(true);
    expect(latest.isReady()).toBe(true);
    expect(extra.slice(2).every((effect) => effect.isReady())).toBe(true);
    for (const effect of [gate, used, ...extra, latest]) {
      expect(effect.getCompilationError()).toBe("");
    }
    used.dispose();
    latest.dispose();
  } finally {
    engine.dispose();
  }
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

test("other smoothing asks once more for all of them and for what was prepared before", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    material = new StandardMaterial("flame", scene),
    [cover, flame, room, copy] = ["cover", "flame", "room", "copy"].map(
      (name) => shaderSample(scene, name, material, { position: 3 }),
    ),
    asked = vi
      .spyOn(pipelines, "prepareDrawsAhead")
      .mockImplementation(async () => {}),
    lists = () =>
      asked.mock.calls.map(([, meshes, , tag, priority]) => [
        meshes.map(({ name }) => name).join(),
        tag,
        priority,
      ]);
  let revision = 1;
  vi.spyOn(pipelines, "getWebGPUPipelinePrewarm").mockReturnValue({
    targetRevision: () => revision,
    known: () => ({ first: [room, cover], rest: [copy] }),
  } as never);
  buildWhenQuiet(scene, () => [flame!]);
  buildWhenQuiet(scene, () => [cover!], "soon");
  const look = createQuietBuild(scene);
  look(0, false, false);
  // The target can still change behind the loading screen.
  revision++;
  look(1000);
  look(2000);
  const start = [
    ["cover", "scene", "next"],
    ["cover", "scene", "next"],
    ["flame", "scene", "background"],
  ];
  expect(lists()).toEqual(start);
  const current = asked.mock.calls[1]![2];
  expect(current()).toBe(true);
  revision++;
  // What is left of the old lists is of no use.
  expect(current()).toBe(false);
  look(2100);
  look(4000);
  expect(lists()).toEqual([
    ...start,
    ["cover,room", "first-view", "next"],
    ["flame,copy", "scene", "next"],
  ]);
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});
