/**
 * Review only: one factory machine, as the game draws and moves it, at any moment of its work.
 *   machine-film.html?facility=recycler&size=md&theme=federation&swap=r006:r004
 *   window.__film.at("working", 2.5) gives the picture 2.5 seconds after that status began.
 * `swap` shows an older revision of the same model.
 */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF";
import type { MachineSpot } from "@sidereal/sim/conveyor-layout";
import type { PlantStatus } from "@sidereal/sim/factory-floor";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { createMachine } from "../../packages/render/src/conveyor/machines";

const query = new URLSearchParams(location.search),
  number = (name: string, usual: number) => Number(query.get(name) ?? usual);
const engine = new Engine(
    document.getElementById("view") as HTMLCanvasElement,
    true,
    { preserveDrawingBuffer: true },
  ),
  scene = new Scene(engine);
engine.setSize(number("w", 640), number("h", 480));
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.035, 0.045, 0.062, 1);
scene.environmentTexture = new HDRCubeTexture(
  "/assets/materials/frontier-workshop.hdr",
  scene,
  128,
  false,
  true,
  false,
  true,
);
scene.environmentIntensity = 0.28;
const sky = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
sky.intensity = 0.55;
sky.groundColor = new Color3(0.12, 0.13, 0.16);
const sun = new DirectionalLight("key", new Vector3(-0.45, -1, -0.35), scene);
sun.intensity = 1.3;
cabinLighting(scene, [sky, sun]);
const camera = new ArcRotateCamera(
  "film",
  Math.PI / 2 - (number("orbit", 25) * Math.PI) / 180,
  query.has("beta") ? (number("beta", 0) * Math.PI) / 180 : RPG_BETA,
  number("far", 9),
  new Vector3(0, number("look", 0.85), 0),
  scene,
);
camera.fov = 0.5;
const [now, before] = (query.get("swap") ?? "").split(":");
const machine = await createMachine(
  scene,
  (path) => "/assets/factory/" + (before ? path.replace(now!, before) : path),
  query.get("theme") ?? "federation",
  {
    id: "film",
    facility: query.get("facility") ?? "recycler",
    size: query.get("size") ?? "sm",
    x: 0,
    y: 0,
    turns: 0,
  } as MachineSpot,
);
let clock = 100;
let shown: PlantStatus | undefined,
  since = 0;
Object.assign(window, {
  __film: {
    triangles: machine.meshes.reduce((n, m) => n + m.getTotalIndices() / 3, 0),
    async at(status: PlantStatus, seconds: number) {
      if (status !== shown) {
        clock += 100;
        since = clock;
        shown = status;
        machine.update(since, status, 0, 4);
      }
      machine.update(since + seconds, status, (seconds / 4) % 1, 4);
      await scene.whenReadyAsync();
      scene.render();
      return engine.getRenderingCanvas()!.toDataURL("image/webp", 0.95);
    },
  },
});
