/** A plain lit floor for a factory view: deck, key light with shadows and soft
 * fill. The review page adds a camera, the training station its own. */
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { applySurfaceFinish, moldedLightRig } from "../molded-plastic";
import { FACTORY_LAYER } from "./layer";
import { protectPbrLight } from "../pbr-light-budget";

/** Deck plates of one metre with a fine seam and corner studs. */
function deckTexture(scene: Scene) {
  const n = 128;
  const pixels = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const edge = Math.min(x, y, n - 1 - x, n - 1 - y);
      const inset = edge > 9 && edge < 12;
      const corner = Math.hypot(
        Math.min(x, n - 1 - x) - 18,
        Math.min(y, n - 1 - y) - 18,
      );
      const tone = edge < 2 ? 22 : corner < 3 ? 66 : inset ? 40 : 46;
      pixels.set([tone * 0.8, tone * 0.95, tone * 1.25, 255], (y * n + x) * 4);
    }
  const t = RawTexture.CreateRGBATexture(
    pixels,
    n,
    n,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 8;
  return t;
}
/** Plates of bare deck around the plan. */
const MARGIN = 8;
type RoomOptions = { shadowSize?: number; parent?: TransformNode };

/** `parent` moves the whole hall. It must stand still and never turn. */
export function createFactoryRoom(
  scene: Scene,
  size: { width: number; depth: number },
  { shadowSize = 2048, parent }: RoomOptions = {},
) {
  const middle = new Vector3(size.width / 2, 0, -size.depth / 2);
  const key = new DirectionalLight(
    "factory key",
    new Vector3(0.42, -1, -0.5),
    scene,
  );
  key.intensity = 3.1;
  key.diffuse = new Color3(1, 0.97, 0.92);
  key.includeOnlyWithLayerMask = FACTORY_LAYER;
  // Thin instances have no bounds of their own, so the shadow box is the floor.
  const reach = Math.hypot(size.width, size.depth) / 2 + 2;
  key.position = middle
    .add(parent?.position ?? Vector3.Zero())
    .subtract(key.direction.normalizeToNew().scale(30));
  key.autoUpdateExtends = false;
  key.autoCalcShadowZBounds = false;
  key.orthoLeft = key.orthoBottom = -reach;
  key.orthoRight = key.orthoTop = reach;
  key.shadowMinZ = 30 - reach;
  key.shadowMaxZ = 30 + reach;
  protectPbrLight(key, 1);
  const rig = moldedLightRig(scene);
  const shadows = new ShadowGenerator(shadowSize, key);
  shadows.usePercentageCloserFiltering = true;
  shadows.bias = 0.0012;
  shadows.normalBias = 0.012;
  shadows.darkness = 0.12;
  const include = (mesh: AbstractMesh, casts = true) => {
    // Machines keep their own node above the mesh.
    if (parent && !mesh.parent) mesh.parent = parent;
    mesh.layerMask |= FACTORY_LAYER;
    if (casts) shadows.addShadowCaster(mesh, false);
    mesh.receiveShadows = casts;
    rig.include([mesh]);
  };
  // Bare floor around the plan, in whole plates.
  const deck = CreateGround(
    "factory deck",
    { width: size.width + 2 * MARGIN, height: size.depth + 2 * MARGIN },
    scene,
  );
  deck.position.copyFrom(middle);
  const paint = applySurfaceFinish(
    new PBRMaterial("factory deck", scene),
    "rubber",
  );
  const texture = deckTexture(scene);
  texture.uScale = size.width + 2 * MARGIN;
  texture.vScale = size.depth + 2 * MARGIN;
  paint.albedoTexture = texture;
  deck.material = paint;
  include(deck, false);
  deck.receiveShadows = true;
  deck.isPickable = false;
  return {
    key,
    deck,
    include,
    /** Paint the ways people walk, one plate per cell. */
    mark(cells: readonly { x: number; y: number }[]) {
      if (!cells.length) return;
      const plate = CreateGround(
        "walkway",
        { width: 0.94, height: 0.94 },
        scene,
      );
      const paint = applySurfaceFinish(
        new PBRMaterial("walkway", scene),
        "rubber",
      );
      paint.albedoColor = new Color3(0.15, 0.11, 0.03);
      plate.material = paint;
      plate.isPickable = false;
      plate.alwaysSelectAsActiveMesh = true;
      plate.thinInstanceAdd(
        cells.map((c) => Matrix.Translation(c.x + 0.5, 0.012, -c.y - 0.5)),
      );
      include(plate, false);
      plate.receiveShadows = true;
    },
  };
}

export function createFactoryStage(
  scene: Scene,
  size: { width: number; depth: number },
  shadowSize = 2048,
) {
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.02, 0.035, 0.07, 1);
  const camera = new ArcRotateCamera(
    "factory",
    Math.PI / 2,
    0.72,
    40,
    new Vector3(size.width / 2, 0.6, -size.depth / 2),
    scene,
  );
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.minZ = 0.1;
  camera.maxZ = 120;
  return {
    ...createFactoryRoom(scene, size, { shadowSize }),
    camera,
    frame(halfHeight: number, aspect: number) {
      camera.orthoTop = halfHeight;
      camera.orthoBottom = -halfHeight;
      camera.orthoLeft = -halfHeight * aspect;
      camera.orthoRight = halfHeight * aspect;
    },
  };
}
