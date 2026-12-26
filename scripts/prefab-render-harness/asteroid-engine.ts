/** The rock material alone, on WebGL2 and WebGPU: `?api=webgpu`. Without a ship, so that a computer
 * without a graphics card can draw it on both. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { rockGrid, rockKind, bite } from "@sidereal/sim/rock-pieces";
import { rockColumns, type AsteroidMineral } from "@sidereal/sim/rock-shape";
import {
  buildRock,
  type RockLook,
} from "../../packages/render/src/mining/look/rock";
import {
  rockMaterial,
  rockMesh,
} from "../../packages/render/src/mining/look/material";

const page = window as unknown as Record<string, unknown>,
  canvas = document.getElementById("view") as HTMLCanvasElement;
async function main() {
  let engine: AbstractEngine;
  if (new URLSearchParams(location.search).get("api") === "webgpu") {
    const { WebGPUEngine } =
      await import("@babylonjs/core/Engines/webgpuEngine");
    const gpu = new WebGPUEngine(canvas);
    await gpu.initAsync();
    engine = gpu;
  } else engine = new Engine(canvas, true);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.004, 0.005, 0.01, 1);
  const camera = new ArcRotateCamera(
    "camera",
    Math.PI / 2,
    0.4,
    62,
    Vector3.Zero(),
    scene,
  );
  camera.fov = 0.8;
  new DirectionalLight("sun", new Vector3(-0.6, -1, 0.45), scene).intensity =
    2.6;
  new HemisphericLight("fill", Vector3.Up(), scene).intensity = 0.5;
  const material = rockMaterial(scene);
  (["facets", "geode"] as RockLook[]).forEach((look, row) =>
    (["iron", "crystal", "titanium"] as AsteroidMineral[]).forEach(
      (mineral, i) => {
        const radius = 11,
          seed = i + 2,
          { n, solid } = rockGrid(seed, radius),
          { ore, pit } = rockColumns({
            ...rockKind(seed),
            ...{ resolution: n, mineral },
          }),
          left = solid.slice(),
          heat = new Float32Array(left.length);
        for (let k = 0; k < 5; k++) {
          const before = left.slice();
          bite(left, n, { x: 0.1, y: -1.5 }, { x: 0, y: 0 }, 14);
          if (k > 2)
            left.forEach((v, c) => (heat[c] ||= before[c]! && !v ? 1 : 0));
        }
        const mesh = rockMesh(
          buildRock({
            ...{ look, seed, n, radius, solid, left, pit, heat, step: 0.5 },
            ...{ host: mineral, veins: [{ mineral, mask: ore }] },
            skinOre: { n, mask: ore },
          }),
          material,
        );
        mesh.position.set((i - 1) * 25, 0, (row - 0.5) * 24);
      },
    ),
  );
  await scene.whenReadyAsync();
  page.__scene = scene;
  page.__rocks = { show: () => scene.meshes.length };
  engine.runRenderLoop(() => scene.render());
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
