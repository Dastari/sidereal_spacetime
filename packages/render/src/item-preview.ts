/** One item model on a stand, for the definitions of developer mode (#876). Drawn only when asked. */
import { ROOM_LIGHT_URL } from "./environment/room-light";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { loadGroundItem } from "./ground-items";
import { withSceneCoordinateContext } from "./scene-coordinate-context";
import { afterStudioPrefilter } from "./studio-prefilter";

const FIELD_OF_VIEW = 0.5;
/** How far away the camera is, so that a box of these half sizes just fits into the picture. */
export function itemPreviewDistance(
  half: readonly number[],
  alpha: number,
  beta: number,
  aspect: number,
) {
  const high = Math.tan(FIELD_OF_VIEW / 2) * 0.88,
    wide = high * aspect,
    dot = (a: readonly number[], b: readonly number[]) =>
      a.reduce((sum, v, i) => sum + v * b[i]!, 0);
  // From the thing to the camera, to its right, and up.
  const [ca, sa, cb, sb] = [
      Math.cos(alpha),
      Math.sin(alpha),
      Math.cos(beta),
      Math.sin(beta),
    ],
    back = [ca * sb, cb, sa * sb],
    right = [-sa, 0, ca],
    up = [-ca * cb, sb, -sa * cb];
  let far = 0.05;
  for (let corner = 0; corner < 8; corner++) {
    const p = half.map((v, i) => (corner & (1 << i) ? v : -v));
    far = Math.max(
      far,
      dot(p, back) +
        Math.max(Math.abs(dot(p, right)) / wide, Math.abs(dot(p, up)) / high),
    );
  }
  return far;
}
export function createItemPreview(onInvalidate: () => void) {
  return withSceneCoordinateContext(undefined, () => build(onInvalidate));
}
export type ItemPreview = ReturnType<typeof createItemPreview>;

function build(onInvalidate: () => void) {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 320;
  const engine = new Engine(canvas, true, {
    alpha: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    stencil: false,
    powerPreference: "low-power",
    loseContextOnDispose: true,
    // Matrix precision is process-wide, even though this picture has its own engine.
    useHighPrecisionMatrix: true,
  });
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.skipPointerMovePicking =
    scene.skipPointerDownPicking =
    scene.skipPointerUpPicking =
      true;
  let disposed = false,
    dirty = true,
    waiting = 1,
    released = false;
  let status: "empty" | "loading" | "ready" | "error" = "empty";
  let shown = "",
    model: Awaited<ReturnType<typeof loadGroundItem>> | undefined;
  const wake = () => {
    if (disposed) return;
    dirty = true;
    onInvalidate();
  };
  /** Nothing is taken away while Babylon still works on it. */
  const settled = () => {
    waiting--;
    if (!disposed || released || waiting) return;
    released = true;
    model?.asset.dispose();
    afterStudioPrefilter(scene, () =>
      withSceneCoordinateContext(scene, () => {
        scene.dispose();
        engine.dispose();
      }),
    );
  };
  const environment = new HDRCubeTexture(
    ROOM_LIGHT_URL,
    scene,
    64,
    false,
    true,
    false,
    true,
    () => {
      settled();
      wake();
    },
    () => {
      // The lamps are enough for a picture.
      scene.environmentTexture = null;
      environment.dispose();
      settled();
      wake();
    },
  );
  scene.environmentTexture = environment;
  scene.environmentIntensity = 0.9;
  const camera = new ArcRotateCamera(
    "item-camera",
    -Math.PI / 2 + 0.5,
    1.2,
    2,
    Vector3.Zero(),
    scene,
  );
  camera.fov = FIELD_OF_VIEW;
  camera.minZ = 0.005;
  camera.maxZ = 100;
  const key = new DirectionalLight(
      "item-key",
      new Vector3(0.4, -0.8, 0.7),
      scene,
    ),
    fill = new HemisphericLight("item-fill", Vector3.Up(), scene),
    rim = new DirectionalLight(
      "item-rim",
      new Vector3(-0.8, -0.3, -0.7),
      scene,
    );
  key.intensity = 3.6;
  fill.groundColor = new Color3(0.05, 0.09, 0.16);
  fill.intensity = 1;
  rim.diffuse = new Color3(0.4, 0.62, 1);
  rim.intensity = 1.8;
  /** As near as it can be with the whole thing in the picture, the way it is turned now. */
  const frame = () => {
    if (!model) return;
    const { min, max } = model.root.getHierarchyBoundingVectors();
    camera.target.copyFrom(min.add(max).scale(0.5));
    camera.radius = itemPreviewDistance(
      max.subtract(min).scale(0.5).asArray(),
      camera.alpha,
      camera.beta,
      canvas.width / canvas.height,
    );
  };
  return {
    canvas,
    get status() {
      return status;
    },
    show(d: InventoryDefinition) {
      const next = `${d.id}|${d.crewItemId}|${d.assetId}|${d.equipSlot}`;
      if (disposed || shown === next) return;
      shown = next;
      status = "loading";
      waiting++;
      loadGroundItem(scene, d)
        .then((loaded) => {
          if (disposed || shown !== next) return loaded.asset.dispose();
          model?.asset.dispose();
          model?.root.dispose();
          model = loaded;
          status = "ready";
          withSceneCoordinateContext(scene, frame);
        })
        .catch(() => {
          if (shown !== next) return;
          model?.asset.dispose();
          model = undefined;
          status = "error";
        })
        .finally(() => {
          settled();
          wake();
        });
    },
    turn(sideways: number, up: number) {
      camera.alpha -= sideways;
      camera.beta = Math.min(2.6, Math.max(0.3, camera.beta - up));
      withSceneCoordinateContext(scene, frame);
      wake();
    },
    /** False: it is as it was. */
    render(width: number, height: number) {
      const scale = Math.min(1, 1200 / Math.max(width, height)),
        w = Math.max(64, Math.round(width * scale)),
        h = Math.max(64, Math.round(height * scale));
      if (canvas.width !== w || canvas.height !== h) {
        engine.setSize(w, h, true);
        withSceneCoordinateContext(scene, frame);
        dirty = true;
      }
      if (disposed || !dirty || status !== "ready") return false;
      withSceneCoordinateContext(scene, () => {
        engine.beginFrame();
        scene.render();
        engine.endFrame();
      });
      // The first pictures come before the shaders are ready.
      dirty = !scene.isReady();
      if (dirty) onInvalidate();
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      waiting++;
      settled();
    },
  };
}
