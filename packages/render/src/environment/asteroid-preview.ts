import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import "@babylonjs/core/Culling/ray";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  asteroidMaterial,
  asteroidMesh,
  createAsteroidField,
  rubbleContacts,
} from "./asteroid-field";
import { createOrbitalLighting } from "../prefab-ship/orbital-lighting";
import type { Fragment } from "./asteroid-fracture";
export type { AsteroidFracture } from "./asteroid-fracture";
import type { buildAsteroid } from "./asteroid-voxel";
export {
  buildAsteroid,
  MAX_ASTEROID_CUTS,
  type AsteroidMineral,
  type AsteroidShape,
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
  camera.upperRadiusLimit = 10;
  camera.wheelDeltaPercentage = 0.015;
  camera.panningSensibility = 0;
  camera.minZ = 0.025;
  camera.fov = 0.66;
  camera.inertia = 0.72;
  camera.attachControl(canvas, true);
  const sky = createOrbitalLighting(scene);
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
  rim.diffuse = new Color3(0.53, 0.58, 0.87);
  rim.intensity = 1.49;
  const material = asteroidMaterial(scene);
  let rubble: TransformNode | undefined;
  const fieldZoom = 3.85;
  const fragments = new Map<Mesh, Fragment>();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const duration = 2.25;
  let birth = performance.now(),
    age = 0,
    zoom = 0;
  function replay() {
    birth = performance.now();
    age = 0;
  }
  function animate() {
    age = reduced.matches
      ? duration
      : Math.min(duration, (performance.now() - birth) * 0.001);
    for (const [mesh, body] of fragments) {
      mesh.position.set(body.vx * age, 0, -body.vy * age);
      mesh.rotation.y = body.spin * age;
    }
    // Keep the entire assembly in frame while preserving manual zoom.
    const extra = fragments.size > 1 ? Math.min(1.65, age * 0.82) : 0;
    camera.radius = Math.max(
      camera.lowerRadiusLimit!,
      Math.min(camera.upperRadiusLimit!, camera.radius + extra - zoom),
    );
    zoom = extra;
  }
  let start: { x: number; y: number; id: number } | undefined;
  function down(event: PointerEvent) {
    start =
      event.button === 0 && event.isPrimary
        ? { x: event.clientX, y: event.clientY, id: event.pointerId }
        : undefined;
  }
  function up(event: PointerEvent) {
    if (
      !fragments.size ||
      !start ||
      event.pointerId !== start.id ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
    )
      return;
    start = undefined;
    const rect = canvas.getBoundingClientRect();
    const hit = scene.pick(
      event.clientX - rect.left,
      event.clientY - rect.top,
      (mesh) => fragments.has(mesh as Mesh),
    );
    if (hit?.pickedPoint && hit.pickedMesh) {
      // The brush is stored in the original body frame even after drift.
      const point = Vector3.TransformCoordinates(
        hit.pickedPoint,
        Matrix.Invert(hit.pickedMesh.getWorldMatrix()),
      );
      onCut(point.x, -point.z);
    }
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
    if (age < duration) animate();
    scene.render();
  });
  return {
    setBody(data: ReturnType<typeof buildAsteroid>) {
      for (const mesh of fragments.keys()) mesh.dispose();
      fragments.clear();
      for (const body of data.fragments) {
        const { first, count, indexStart, indexCount } = body;
        const mesh = asteroidMesh(
          data.fragments.length === 1
            ? data
            : {
                positions: data.positions.slice(first * 3, (first + count) * 3),
                normals: data.normals.slice(first * 3, (first + count) * 3),
                colors: data.colors.slice(first * 4, (first + count) * 4),
                indices: data.indices
                  .slice(indexStart, indexStart + indexCount)
                  .map((i) => i - first),
              },
          material,
        );
        mesh.setPivotPoint(new Vector3(body.x, 0, -body.y));
        fragments.set(mesh, body);
      }
      replay();
    },
    replay,
    field(enabled: boolean, seed: number) {
      if (enabled !== !!rubble)
        camera.radius = 3.75 + zoom + (enabled ? fieldZoom : 0);
      rubble?.dispose(false, true);
      rubble = undefined;
      if (!enabled) return;
      rubble = new TransformNode("studio-rubble", scene);
      const create = createAsteroidField(rubble, true);
      for (const body of rubbleContacts(seed)) {
        const rock = create(body, body.radius > 0.18 ? 1 : 2);
        rock.position.set(body.x, 0, -body.y);
        rock.rotation.y = body.heading;
        for (const mesh of rock.getChildMeshes()) mesh.isPickable = false;
      }
    },
    light(angle: number) {
      const theta = (angle * Math.PI) / 180;
      key.direction.set(Math.cos(theta), -0.91, Math.sin(theta));
      rim.direction.set(-Math.cos(theta), 0.05, -Math.sin(theta));
    },
    face(top: boolean) {
      camera.alpha = top ? -Math.PI / 2 : -1.06;
      camera.beta = top ? 0.012 : 0.76;
      camera.radius = 3.75 + zoom + (rubble ? fieldZoom : 0);
    },
    dispose() {
      observer.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerup", up);
      engine.stopRenderLoop();
      camera.detachControl();
      sky.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}
