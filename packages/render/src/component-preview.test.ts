import "@babylonjs/core/Meshes/thinInstanceMesh";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createPrefabDoors } from "./prefab-ship/doors";
import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { objectProxyMesh } from "./prefab-ship-interaction";
import { drawComponent, selectionPose } from "./component-preview";

function rig() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("ship", scene);
  const base = new TransformNode("view", scene);
  base.parent = root;
  base.position.x = 1;
  const turret = new TransformNode("yaw", scene);
  turret.parent = base;
  const barrel = new Mesh("barrel", scene);
  barrel.parent = turret;
  barrel.position.z = 2;
  barrel.setVerticesData("position", [0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0]);
  barrel.setIndices([0, 1, 2, 1, 2, 3]);
  barrel.metadata = {
    authoredStudy: {
      placementRanges: [
        { object: "mount:guns", indexStart: 0, indexCount: 3 },
        { object: "mount:other", indexStart: 3, indexCount: 3 },
      ],
    },
  };
  return { engine, scene, root, base, turret, barrel };
}

describe("component inspection", () => {
  it("tracks only the selected placement through yaw and recoil outside the pick box", () => {
    const { engine, scene, root, base, turret, barrel } = rig();
    try {
      const proxy = objectProxyMesh(
        scene,
        root,
        base,
        { min: Vector3.Zero(), max: Vector3.One() },
        "mask",
        undefined,
        [],
        "mount:guns",
      );
      const update = vi.spyOn(proxy, "updateVerticesData");
      const step = () => scene.onBeforeRenderObservable.notifyObservers(scene);
      expect(Array.from(proxy.getVerticesData("position")!)).toEqual([
        1, 0, 2, 1, 1, 2, 1, 0, 3,
      ]);
      root.position.x = 1e6;
      root.rotation.y = 0.66;
      step();
      expect(update).not.toHaveBeenCalled();
      turret.rotation.y = Math.PI / 2;
      barrel.position.z = 1.5;
      step();
      const p = proxy.getVerticesData("position")!;
      expect(p[0]).toBeCloseTo(2.5);
      expect(p[2]).toBeCloseTo(0);
      expect(p[6]).toBeCloseTo(3.5);
      step();
      proxy.dispose();
      turret.rotation.y = 0;
      step();
      expect(update).toHaveBeenCalledTimes(1);
    } finally {
      engine.dispose();
    }
  });
  it("keeps selected door leaves aligned when neighbouring thin-instance ranges shrink", () => {
    const { engine, scene, root, base } = rig();
    try {
      const doors = createPrefabDoors(
        scene,
        base,
        prefabById("rj.m.marauder")!,
        defaultPrefabComponentCatalog(),
      );
      const proxy = objectProxyMesh(
        scene,
        root,
        base,
        { min: Vector3.Zero(), max: Vector3.One() },
        "mask",
        undefined,
        [],
        "door:d-bridge",
      );
      const update = vi.spyOn(proxy, "updateVerticesData");
      const step = (open: boolean) => {
        doors.update({
          actors: [],
          dt: 1,
          nowMs: 1,
          logic: new Map([
            ["d-eng", true],
            ["d-bridge", open],
          ]),
        });
        scene.onBeforeRenderObservable.notifyObservers(scene);
      };
      const closed = Array.from(proxy.getVerticesData("position")!);
      expect(proxy.getTotalIndices()).toBeGreaterThan(36);
      step(false);
      expect(update).not.toHaveBeenCalled();
      step(true);
      expect(Array.from(proxy.getVerticesData("position")!)).not.toEqual(
        closed,
      );
      step(false);
      expect(Array.from(proxy.getVerticesData("position")!)).toEqual(closed);
      doors.dispose();
    } finally {
      engine.dispose();
    }
  });
  it("refreshes changing emissions without marking the silhouette dirty", () => {
    const { engine, scene, root, barrel } = rig();
    try {
      const paint = new StandardMaterial("power", scene);
      barrel.material = paint;
      const pose = selectionPose([{ mesh: barrel, vertices: [0, 1, 2] }], root);
      const before = pose.revision;
      paint.emissiveColor.r = 1;
      expect(pose.update()).toBe(false);
      expect(pose.revision).toBe(before + 1);
      expect(pose.colors[0]).toBe(2);
      pose.update();
      expect(pose.revision).toBe(before + 1);
    } finally {
      engine.dispose();
    }
  });
  it("retains the front face regardless of submission order and clears stale pixels", () => {
    const pixels = new Uint8ClampedArray(544 * 288 * 4);
    const depth = new Float32Array(544 * 288);
    const face = [0, 0, 0, 2, 0, 0, 0, 2, 0];
    // Offset along the projection normal so both faces occupy the same pixels.
    const near = face.map((v, i) => v + [0.48, 0.6, -0.64][i % 3]);
    const projected = new Float32Array(18);
    const positions = new Float32Array([...near, ...face]);
    drawComponent(
      positions,
      new Float32Array([1, 0, 0, 0, 1, 0]),
      projected,
      pixels,
      depth,
    );
    const x = Math.round((projected[0] + projected[3] + projected[6]) / 3);
    const y = Math.round((projected[1] + projected[4] + projected[7]) / 3);
    const k = (y * 544 + x) * 4;
    expect(pixels[k]).toBeGreaterThan(pixels[k + 1]);
    expect(pixels[k + 3]).toBe(255);
    drawComponent(
      new Float32Array(),
      new Float32Array(),
      projected,
      pixels,
      depth,
    );
    expect(pixels[k + 3]).toBe(0);
  });
});
