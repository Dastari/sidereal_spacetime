/**
 * Review scene for the jump drives of large ships, their tanks and the canister, on a ship's deck
 * with the paints, lights and glow of the game. No server. The models come from
 * `scripts/art_library/jump_drive/build.py -- output/jump-drive/r002`.
 *   await window.__jump.show({ things, look }); window.__jump.pose("lg", "charge", 7.5)
 */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PassPostProcess } from "@babylonjs/core/PostProcesses/passPostProcess";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";
import { createVoxelCrewOutfit } from "../../packages/render/src/crew/voxel-crew-outfit";
import {
  fleetBytes,
  fleetMaterialChannel,
} from "../../packages/render/src/prefab-ship/fleet-components";
import pins from "../../packages/render/src/prefab-ship/orbital-kit.json";
import {
  createJumpDriveModel,
  jumpDriveLight,
  loadJumpPart,
  poseJumpPart,
  type JumpDriveClip,
  type JumpPart,
} from "../../packages/render/src/jump-drive";
import {
  isShipKitSlot,
  roleSlotMaterial,
  slotOfMaterialName,
} from "../../packages/render/src/prefab-ship/materials";
import { applyShipGlowProfile } from "../../packages/render/src/ship-glow-profile";

interface Thing {
  key: string;
  /** A model of the family, a piece of the ship kit, a file under /assets, or a person. */
  file?: string;
  fleet?: string;
  person?: boolean;
  drive?: "lg" | "xl";
  /** Without its glass. */
  bare?: boolean;
  /** `quantum-tank.medium`, `quantum-tank.large` or `quantum-canister`; `seconds` is its level. */
  tank?: string;
  /** Only this machine of the file. */
  node?: string;
  at: [number, number, number?];
  turn?: number;
  clip?: string;
  seconds?: number;
}
interface Look {
  at: [number, number, number?];
  /** Half the height of the picture in metres. */
  zoom: number;
  orbit?: number;
  beta?: number;
}
const FILES = "/assets/jump-drive/r002/";
/** Seconds of every clip, as the generator makes them. */
const LENGTHS: Record<JumpDriveClip, (key: string) => number> = {
  off: () => 1,
  idle: () => 6,
  charge: (key) => (key.startsWith("xl") ? 20 : 15),
  hold: () => 4,
  jump: () => 1.5,
  cooldown: () => 8,
  damaged: () => 4,
  destroyed: () => 3,
};
const params = new URLSearchParams(location.search),
  theme = (params.get("theme") ?? "federation") as ShipThemeId;
const engine = new Engine(
    document.getElementById("view") as HTMLCanvasElement,
    true,
    { preserveDrawingBuffer: true, alpha: true },
  ),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = params.has("bare")
  ? new Color4(0, 0, 0, 0)
  : new Color4(0.012, 0.016, 0.024, 1);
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
const camera = new ArcRotateCamera(
  "deck",
  0,
  RPG_BETA,
  20,
  Vector3.Zero(),
  scene,
);
camera.fov = 0.5;
// As in the game, smooth edges come first and the bending after them.
const smooth = new PassPostProcess("smooth", 1, null, undefined, engine);
smooth.samples = 4;
camera.attachPostProcess(smooth);
const sky = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
sky.intensity = 0.55;
sky.groundColor = new Color3(0.12, 0.13, 0.16);
const sun = new DirectionalLight("key", new Vector3(-0.45, -1, -0.35), scene);
sun.intensity = 1.3;
cabinLighting(scene, [sky, sun]);
if (!params.has("bare")) {
  const glow = new GlowLayer("prefab-ship-glow", scene, {
    mainTextureFixedSize: 512,
    blurKernelSize: 32,
  });
  applyShipGlowProfile(glow, { assetHalo: false });
}

const models = new Map<string, AssetContainer>(),
  drives = new Map<string, ReturnType<typeof createJumpDriveModel>>(),
  tanks: JumpPart[] = [],
  roots: TransformNode[] = [];
const kitPaint = (name: string | undefined, role: string) => {
  const slot = slotOfMaterialName(fleetMaterialChannel(name) ?? "");
  return slot && isShipKitSlot(slot)
    ? roleSlotMaterial(scene, theme, slot, role)
    : undefined;
};
async function load(thing: Thing) {
  const root = new TransformNode(thing.key, scene);
  root.position.set(thing.at[0], thing.at[2] ?? 0, -thing.at[1]);
  root.rotation.y = ((thing.turn ?? 0) * Math.PI) / 180;
  roots.push(root);
  if (thing.person) {
    // The body looks to -Z, which is away from the camera.
    root.rotation.y += Math.PI;
    const body = await createVoxelCrewVisual(scene, root, undefined, {
        shared: true,
        mannequin: true,
      }),
      outfit = createVoxelCrewOutfit(scene, body),
      worn = {
        bodyType: "female" as const,
        skin: "#8F5B41",
        hair: "#302329",
        hairStyle: "hair.bun" as const,
        equippedComponents: {
          uniform: "wardrobe-basic-jumpsuit",
          boots: "wardrobe-basic-deck-boots",
        },
      };
    body.customize(worn);
    outfit.apply(worn);
    while (outfit.pending || !body.face.ready)
      await new Promise((done) => setTimeout(done, 50));
    return;
  }
  if (thing.drive) {
    const drive = createJumpDriveModel(scene, root, thing.drive, theme, FILES);
    drives.set(thing.key, drive);
    await drive.ready;
    if (thing.bare)
      for (const node of root.getDescendants())
        if (node.name === "jump:glass" || node.name === "jump:crack")
          node.setEnabled(false);
    pose(thing.key, thing.clip ?? "idle", thing.seconds ?? 0);
    return;
  }
  if (thing.tank) {
    const part = await loadJumpPart(
      scene,
      `${FILES}${thing.tank}.glb`,
      theme,
      root,
      () => false,
    );
    poseJumpPart(part!, "fill", thing.seconds ?? 0.7);
    part!.lamp.emissiveIntensity = 0.55;
    tanks.push(part!);
    return;
  }
  const pin = pins.pieces.find(({ id }) => id === thing.fleet),
    asset = await LoadAssetContainerAsync(
      pin ? await fleetBytes(pin.sha256, pin.bytes) : `/assets/${thing.file!}`,
      scene,
      { pluginExtension: ".glb" },
    );
  asset.addAllToScene();
  for (const node of asset.rootNodes) node.parent = root;
  models.set(thing.key, asset);
  for (const mesh of asset.meshes)
    mesh.material =
      kitPaint(
        mesh.material?.name,
        thing.key.startsWith("floor") ? "floor" : "equipment",
      ) ?? mesh.material;
  if (thing.node)
    // One machine out of a file with many, moved to the middle.
    for (const node of asset.getNodes())
      if (
        node instanceof TransformNode &&
        asset.rootNodes.includes(node.parent as TransformNode)
      ) {
        node.setEnabled(node.name === thing.node);
        node.position.set(0, node.position.y, 0);
      }
}
/** One moment of a clip, without the way that leads there. */
function pose(key: string, clip: string, seconds: number, dt = 100) {
  const drive = drives.get(key);
  if (!drive) return;
  const name = clip as JumpDriveClip,
    t = Math.min(1, seconds / LENGTHS[name](key));
  drive.show({ clip: name, t, ...jumpDriveLight(name, t) }, dt, {
    bend: !params.has("flat"),
  });
}
function aim({ at, zoom, orbit = 0, beta }: Look) {
  camera.alpha = Math.PI / 2 - (orbit * Math.PI) / 180;
  camera.beta = beta === undefined ? RPG_BETA : (beta * Math.PI) / 180;
  camera.radius = zoom / Math.tan(camera.fov / 2);
  camera.minZ = Math.max(0.1, camera.radius * 0.02);
  camera.maxZ = 500;
  camera.target.set(at[0], at[2] ?? 0.8, -at[1]);
}
async function draw() {
  await scene.whenReadyAsync();
  scene.render();
  scene.render();
}
async function show({
  things,
  look,
  floor,
}: {
  things: Thing[];
  look: Look;
  floor?: [number, number, number, number];
}) {
  for (const root of roots.splice(0)) root.dispose();
  for (const drive of drives.values()) drive.dispose();
  for (const { root } of tanks.splice(0)) root.dispose();
  models.clear();
  drives.clear();
  await Promise.all(things.map(load));
  if (floor) {
    const asset = await LoadAssetContainerAsync(
      "/assets/ship-study/template-authored-r001/floor.square.plate.glb",
      scene,
      { pluginExtension: ".glb" },
    );
    for (const mesh of asset.meshes)
      mesh.material = kitPaint(mesh.material?.name, "floor") ?? mesh.material;
    for (let x = floor[0]; x < floor[2]; x++)
      for (let y = floor[1]; y < floor[3]; y++) {
        const root = new TransformNode("floor", scene);
        root.position.set(x, -0.02, -y);
        for (const node of asset.instantiateModelsToScene(undefined, false, {
          doNotInstantiate: false,
        }).rootNodes)
          node.parent = root;
        roots.push(root);
      }
  }
  aim(look);
  engine.resize();
  await draw();
  return { meshes: scene.getActiveMeshes().length };
}
Object.assign(window, {
  __jump: { show, pose, drives, aim, draw, scene, engine },
  __jumpReady: true,
});
