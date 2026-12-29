import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { Playback } from "../orbital-motion";
import { barsLit, chargeBars, runningBar, storeLights } from "./store-lights";

test("the bars burn from the bottom by the charge", () => {
  expect([1, 0.6, 0.25, 0.1, 0.01, 0].map((v) => barsLit(v, 6))).toEqual([
    6, 4, 2, 1, 1, 0,
  ]);
  // Up over the dark ones, then a rest, then again.
  const seen = [0, 0.5, 0.9, 1.5].map((s) => runningBar(s, 4, 6));
  expect(seen).toEqual([4, 5, undefined, undefined]);
  expect(runningBar(0, 6, 6)).toBeUndefined();
});

test("the bars of a model are found by their height", () => {
  // Two bars of two triangles each, the upper one first.
  const bar = (y: number) => [0, y, 0, 1, y, 0, 0, y + 0.03, 0, 1, y + 0.03, 0];
  const { indices, starts } = chargeBars(
    [...bar(0.6), ...bar(0.2)],
    [0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6],
  );
  expect(starts).toEqual([0, 6, 12]);
  expect(Math.min(...indices.slice(0, 6))).toBe(4);
});

test("a battery that is not full still shows its bars, the burning and the dark ones", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    bars = Mesh.MergeMeshes(
      [0, 1, 2, 3].map((i) => {
        const bar = CreateBox("bar", { size: 0.1 }, scene);
        bar.position.y = i / 4;
        return bar;
      }),
    )!,
    charge = new Map([["mount:b", { level: 1, charging: false }]]),
    controls = { charge, state: "running" } as unknown as Playback;
  bars.material = new PBRMaterial("lamp", scene);
  bars.metadata = {
    chargeLamp: "mount:b",
    authoredStudy: { placementRanges: [{ piece: "module.battery.md" }] },
  };
  const camera = new FreeCamera("camera", new Vector3(0, 0.5, -3), scene);
  camera.setTarget(new Vector3(0, 0.5, 0));
  const stores = storeLights([bars], controls)!;
  stores(0);
  // The ship lies still: nothing makes the renderer look up the bounds again.
  scene.render();
  scene.render();
  charge.set("mount:b", { level: 0.5, charging: false });
  stores(0);
  scene.render();
  const drawn = scene.meshes
    .filter((m) => m.isVisible && m.subMeshes.length === 2)
    .map((m) =>
      m.subMeshes
        .filter((part) => part.isInFrustum(scene.frustumPlanes))
        .reduce((n, part) => n + part.indexCount, 0),
    );
  expect(drawn).toEqual([72, 72]);
  engine.dispose();
});
