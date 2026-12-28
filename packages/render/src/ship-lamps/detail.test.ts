import "@babylonjs/loaders/glTF";
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { expect, it, vi } from "vitest";
import { lampDetail } from "./detail";
import { createShipLampModels } from "./models";
import { createShipLampSources } from "./ships";

vi.mock("@babylonjs/core/Loading/sceneLoader", async (original) => {
  const loader =
    await original<typeof import("@babylonjs/core/Loading/sceneLoader")>();
  return {
    ...loader,
    LoadAssetContainerAsync(url: string, scene: Scene) {
      const file = new URL(
        "../../../../assets/runtime/" + url.replace("/assets/", ""),
        import.meta.url,
      );
      return loader.LoadAssetContainerAsync(
        Uint8Array.from(readFileSync(file)),
        scene,
        { pluginExtension: ".glb" },
      );
    },
  };
});

it("keeps one draw per lamp part, spending fewer triangles at distance and restoring every near index", async () => {
  const engine = new NullEngine({
    renderWidth: 576,
    renderHeight: 324,
    textureSize: 256,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine),
    camera = new FreeCamera("eye", new Vector3(0, 8, 0), scene),
    models = createShipLampModels(scene);
  const ship = {
    id: "ship",
    root: new TransformNode("ship", scene),
    doc: prefabById("fed.l.bastion-plan")!,
    state: { front: true, spot: true, heading: 0 },
  };
  const heads = createShipLampSources().step([ship], 0);
  const draw = (height: number) => {
    camera.position.set(0, height, 0.01);
    camera.setTarget(Vector3.Zero());
    models.update(heads);
    const groups = scene.meshes.filter(
      (m) => m.name.startsWith("ship-lamp:") && m.isEnabled(),
    );
    return {
      draws: groups.length,
      triangles: groups.reduce(
        (n, m) =>
          n + (m.subMeshes[0]!.indexCount * (m as Mesh).thinInstanceCount) / 3,
        0,
      ),
    };
  };
  try {
    await vi.waitFor(
      () => {
        draw(5);
        expect([...models.pieces.values()].reduce((a, b) => a + b, 0)).toBe(
          3 * heads.length,
        );
      },
      { timeout: 10000 },
    );
    const near = draw(5),
      middle = draw(24),
      far = draw(85);
    expect(near.triangles).toBe(8188);
    expect(middle.draws).toBe(near.draws);
    expect(far.draws).toBe(near.draws);
    expect(middle.triangles).toBeLessThan(near.triangles * 0.7);
    expect(far.triangles).toBeLessThan(near.triangles * 0.3);
    expect(draw(5)).toEqual(near);
  } finally {
    models.dispose();
    engine.dispose();
  }
}, 15000);

it("keeps the current detail while the camera hovers at a boundary", () => {
  for (const [level, pixels] of [
    [0, 36],
    [1, 12],
  ] as const) {
    expect(lampDetail(pixels * 1.04, level)).toBe(level);
    expect(lampDetail(pixels * 1.04, level + 1)).toBe(level + 1);
    expect(lampDetail(pixels * 1.2, level + 1)).toBe(level);
  }
});
