/** Draws the model of an item with the game's own loaders, colours and materials, from the side that its
 * icon shows. `shoot.mjs` puts both beside each other. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "../../packages/render/src/gltf2-loader";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { itemModel, wornModel } from "@sidereal/content/item-models";
import { placeItemModel } from "../../packages/render/src/item-model-view";
import { loadWornItem } from "../../packages/render/src/crew/worn-item-view";

export interface Shot {
  id: string;
  crewItemId?: string;
  slot?: string;
  /** A ship part, whose file is not that of an item. */
  url?: string;
  /** Degrees round the upright, and down on it, as in the icon. */
  turn: number;
  tilt: number;
  /** Laid down with its top forward, as the long upright ones are. */
  laid?: boolean;
  width: number;
  height: number;
}

function start() {
  const canvas = document.createElement("canvas");
  const engine = new Engine(canvas, true, {
    preserveDrawingBuffer: true,
    alpha: true,
  });
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 0);
  const camera = new FreeCamera("icon", Vector3.Zero(), scene);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.minZ = 0.01;
  camera.maxZ = 200;
  // The lights of the icons of worn gear (scripts/art_library/crew-inventory-icons.ts).
  const light = (x: number, y: number, z: number, c: Color3, n: number) => {
    const l = new DirectionalLight("light", new Vector3(x, y, z), scene);
    l.diffuse = c;
    l.intensity = n;
    return l;
  };
  const lights = [
    light(0, -1, 0, new Color3(0.92, 0.95, 1), 2.8),
    light(0, -1, 0, new Color3(0.58, 0.72, 1), 1.65),
  ];
  const fill = new HemisphericLight("fill", Vector3.Up(), scene);
  fill.diffuse = new Color3(0.68, 0.8, 1);
  fill.groundColor = new Color3(0.12, 0.18, 0.32);
  fill.intensity = 0.64;
  return { canvas, engine, scene, camera, lights };
}
let lit: ReturnType<typeof start> | undefined;

export async function shoot(shots: readonly Shot[]) {
  const { canvas, engine, scene, camera, lights } = (lit ??= start());
  const out: string[] = [];
  for (const shot of shots) {
    engine.setSize(shot.width * 2, shot.height * 2);
    const d = {
      id: shot.id,
      crewItemId: shot.crewItemId,
      equipSlot: shot.slot,
    };
    const worn = wornModel(d),
      model = itemModel(d);
    let asset, root;
    if (worn) ({ asset, root } = await loadWornItem(scene, d, worn));
    else {
      asset = await SceneLoader.LoadAssetContainerAsync(
        "",
        shot.url ?? model!.near,
        scene,
        undefined,
        ".glb",
      );
      if (shot.url) {
        asset.addAllToScene();
        root = undefined;
      } else {
        root = placeItemModel(scene, asset, model!, shot.crewItemId);
        // Not as it lies in a hand, but as it is in its file.
        root.rotationQuaternion = Quaternion.Identity();
        root.position.setAll(0);
      }
    }
    const [a, b] = [shot.turn, shot.tilt].map((n) => (n * Math.PI) / 180);
    // From the axes of the icon (x right, y away, z up in the model's own) to those of the scene.
    const axis = (x: number, y: number, z: number) =>
      shot.laid ? new Vector3(-x, y, z) : new Vector3(-x, z, -y);
    const away = axis(
      Math.sin(a) * Math.cos(b),
      Math.cos(a) * Math.cos(b),
      -Math.sin(b),
    );
    const up = axis(
      Math.sin(a) * Math.sin(b),
      Math.cos(a) * Math.sin(b),
      Math.cos(b),
    );
    const right = axis(Math.cos(a), -Math.sin(a), 0);
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const mesh of asset.meshes) {
      const at = mesh.getPositionData(true);
      if (!at || !mesh.isEnabled()) continue;
      const m = mesh.computeWorldMatrix(true);
      for (let i = 0; i < at.length; i += 3) {
        const p = Vector3.TransformCoordinates(
          new Vector3(at[i], at[i + 1], at[i + 2]),
          m,
        );
        [right, up, away].forEach((v, k) => {
          const n = Vector3.Dot(p, v);
          lo[k] = Math.min(lo[k], n);
          hi[k] = Math.max(hi[k], n);
        });
      }
    }
    const mid = lo.map((n, k) => (n + hi[k]) / 2),
      reach = Math.max(hi[2] - lo[2], 1);
    camera.position = right
      .scale(mid[0])
      .add(up.scale(mid[1]))
      .add(away.scale(mid[2] - reach * 2));
    camera.upVector = up;
    camera.setTarget(camera.position.add(away));
    const half =
      Math.max((hi[0] - lo[0]) / shot.width, (hi[1] - lo[1]) / shot.height) /
      1.8;
    camera.orthoRight = half * shot.width;
    camera.orthoLeft = -camera.orthoRight;
    camera.orthoTop = half * shot.height;
    camera.orthoBottom = -camera.orthoTop;
    camera.maxZ = reach * 5;
    lights[0].direction = away
      .scale(0.75)
      .add(up.scale(-0.7))
      .add(right.scale(0.35));
    lights[1].direction = away
      .scale(-0.7)
      .add(up.scale(-0.45))
      .add(right.scale(-0.4));
    await scene.whenReadyAsync();
    scene.render();
    const small = document.createElement("canvas");
    small.width = shot.width;
    small.height = shot.height;
    const ctx = small.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, shot.width, shot.height);
    out.push(small.toDataURL("image/png"));
    root?.dispose();
    asset.dispose();
  }
  return out;
}
