import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createDebugFeatures } from "../debug-features";
import { drawSkyAfterSolids } from "./sky-order";

test("only the sky moves past opaque draws, leaving transparent layers on top and the old order available", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("pilot", new Vector3(0, 0, -5), scene);
  const root = new TransformNode("environment", scene);
  const draws: string[] = [];
  function box(name: string) {
    const mesh = CreateBox(name, {}, scene);
    mesh.material = new StandardMaterial(name, scene);
    mesh.onBeforeRenderObservable.add(() => draws.push(name));
    return mesh;
  }
  const sky = box("sky");
  sky.parent = root;
  sky.material!.disableDepthWrite = true;
  box("stars").material!.alpha = 0.5;
  box("ship");
  box("ground");
  const restore = drawSkyAfterSolids(sky);
  const debug = createDebugFeatures(scene, []);
  const frame = () => {
    draws.length = 0;
    scene.render();
    return draws;
  };
  const before = ["sky", "ship", "ground", "stars"];
  const after = ["ship", "ground", "sky", "stars"];
  try {
    expect(frame()).toEqual(after);
    debug.toggle("earlySky");
    expect(frame()).toEqual(before);
    debug.reset();
    root.setEnabled(false);
    expect(frame()).toEqual(["ship", "ground", "stars"]);
    root.setEnabled(true);
    expect(frame()).toEqual(after);
    restore();
    expect(frame()).toEqual(before);
  } finally {
    debug.dispose();
    engine.dispose();
  }
});
