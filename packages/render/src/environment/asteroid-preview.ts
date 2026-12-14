import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import "@babylonjs/core/Culling/ray";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { asteroidMaterial, asteroidMesh } from "./asteroid-field";
import { createDistantStarfield } from "./starfield";
import type { buildAsteroid } from "./asteroid-voxel";
export {
  buildAsteroid,
  MAX_ASTEROID_CUTS,
  type AsteroidMineral,
  type AsteroidCut,
} from "./asteroid-voxel";

/** Local geometry inspection only. No game connection, replication or writes. */
export function createAsteroidPreview(
  canvas: HTMLCanvasElement,
  onCut: (x: number, y: number) => void,
) {
  const engine = new Engine(canvas, true, { alpha: false, stencil: false });
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.021, 0.037, 0.08, 1);
  const camera = new ArcRotateCamera(
    "orbital",
    -1.06,
    0.76,
    3.75,
    Vector3.Zero(),
    scene,
  );
  camera.lowerRadiusLimit = 1.6;
  camera.upperRadiusLimit = 7;
  camera.wheelDeltaPercentage = 0.015;
  camera.panningSensibility = 0;
  camera.minZ = 0.025;
  camera.fov = 0.66;
  camera.inertia = 0.72;
  camera.attachControl(canvas, true);
  const stars = createDistantStarfield(scene);
  const fill = new HemisphericLight("vault", Vector3.Up(), scene);
  fill.intensity = 0.52;
  fill.diffuse = new Color3(0.66, 0.76, 1);
  fill.groundColor = new Color3(0.27, 0.21, 0.49);
  const key = new DirectionalLight(
    "sun",
    new Vector3(0.81, -0.91, 0.86),
    scene,
  );
  key.diffuse = new Color3(1, 0.86, 0.78);
  key.intensity = 1.88;
  const rim = new DirectionalLight(
    "reflected",
    new Vector3(-0.72, 0.05, -0.88),
    scene,
  );
  rim.diffuse = new Color3(0.29, 0.48, 1);
  rim.intensity = 1.49;
  const material = asteroidMaterial(scene);
  let rock: Mesh | undefined;
  let start: { x: number; y: number; id: number } | undefined;
  function down(event: PointerEvent) {
    start =
      event.button === 0 && event.isPrimary
        ? { x: event.clientX, y: event.clientY, id: event.pointerId }
        : undefined;
  }
  function up(event: PointerEvent) {
    if (
      !rock ||
      !start ||
      event.pointerId !== start.id ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
    )
      return;
    start = undefined;
    const rect = canvas.getBoundingClientRect();
    const point = scene.pick(
      event.clientX - rect.left,
      event.clientY - rect.top,
      (mesh) => mesh === rock,
    )?.pickedPoint;
    if (point) onCut(point.x, -point.z);
  }
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointerup", up);
  const observer = new ResizeObserver(() => {
    engine.resize();
    camera.fovMode =
      canvas.clientWidth < canvas.clientHeight
        ? ArcRotateCamera.FOVMODE_HORIZONTAL_FIXED
        : ArcRotateCamera.FOVMODE_VERTICAL_FIXED;
  });
  observer.observe(canvas);
  engine.runRenderLoop(() => {
    stars.update(camera.position);
    scene.render();
  });
  return {
    setBody(data: ReturnType<typeof buildAsteroid>) {
      rock?.dispose();
      rock = data.columns ? asteroidMesh(data, material) : undefined;
    },
    dispose() {
      observer.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerup", up);
      engine.stopRenderLoop();
      camera.detachControl();
      stars.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}
