import { describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { drawSkyAfterSolids, setEarlySky } from "./environment/sky-order";
import {
  compareOpaqueSubMeshesByState,
  installOpaqueDrawOrder,
  sortOpaqueEnabled,
} from "./opaque-draw-order";

describe("opaque draw-order sorting", () => {
  it("supports ?sortOpaque=0 URL toggle", () => {
    expect(sortOpaqueEnabled("")).toBe(true);
    expect(sortOpaqueEnabled("?quality=high")).toBe(true);
    expect(sortOpaqueEnabled("?sortOpaque=0")).toBe(false);
    expect(sortOpaqueEnabled("?scene=D&sortOpaque=0&authored=1")).toBe(false);
  });

  it("groups opaque solids by effect, material, light list, and geometry", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const l1 = new PointLight("l1", Vector3.Zero(), scene);
      const l2 = new PointLight("l2", Vector3.Zero(), scene);
      const m1 = new StandardMaterial("m1", scene);
      const m2 = new StandardMaterial("m2", scene);
      const e1 = { uniqueId: 10 } as Effect;
      const e2 = { uniqueId: 20 } as Effect;

      const make = (
        name: string,
        mat: StandardMaterial,
        eff: Effect,
        lights: PointLight[],
      ) => {
        const mesh = CreateBox(name, {}, scene);
        mesh.material = mat;
        mesh.subMeshes[0].setEffect(eff);
        mesh.lightSources.splice(0, mesh.lightSources.length, ...lights);
        return mesh.subMeshes[0];
      };

      // Deliberately interleave effects and light lists across materials.
      const a = make("eff2-m1-l1", m1, e2, [l1]);
      const b = make("eff1-m2-l1", m2, e1, [l1]);
      const c = make("eff1-m1-l2", m1, e1, [l2]);
      const d = make("eff1-m1-l1", m1, e1, [l1]);
      const e = make("eff2-m2-l1", m2, e2, [l1]);

      const sorted = [a, b, c, d, e].sort((x, y) =>
        compareOpaqueSubMeshesByState(x, y),
      );
      expect(sorted.map((s) => s.getMesh().name)).toEqual([
        "eff1-m1-l1",
        "eff1-m1-l2",
        "eff1-m2-l1",
        "eff2-m1-l1",
        "eff2-m2-l1",
      ]);

      for (const s of sorted) s.setEffect(null);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("preserves sky-order after solids before/after install and restores on dispose", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.activeCamera = new FreeCamera("pilot", new Vector3(0, 0, -5), scene);
    const draws: string[] = [];
    const box = (name: string) => {
      const mesh = CreateBox(name, {}, scene);
      mesh.material = new StandardMaterial(name, scene);
      mesh.onBeforeRenderObservable.add(() => draws.push(name));
      return mesh;
    };
    const sky = box("sky");
    sky.material!.disableDepthWrite = true;
    box("solid-a");
    box("solid-b");
    const restoreSky = drawSkyAfterSolids(sky);
    const order = installOpaqueDrawOrder(scene, "");
    const frame = () => {
      draws.length = 0;
      scene.render();
      return [...draws];
    };
    try {
      // Sky stays strictly after all solids even though it was created first.
      const drawn = frame();
      expect(drawn[drawn.length - 1]).toBe("sky");
      expect(drawn.slice(0, 2).sort()).toEqual(["solid-a", "solid-b"]);
      // Toggling earlySky updates userCompare cleanly through the wrapper.
      setEarlySky(scene, true);
      const early = frame();
      expect(early[0]).toBe("sky");
      setEarlySky(scene, false);
      expect(frame()[2]).toBe("sky");
      // Dispose restores scene.setRenderingOrder and preserves sky-after-solids.
      order.dispose();
      expect(frame()[2]).toBe("sky");
      restoreSky();
      expect(frame()[0]).toBe("sky");
    } finally {
      order.dispose();
      restoreSky();
      scene.dispose();
      engine.dispose();
    }
  });
});
