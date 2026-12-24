/**
 * Review scene for the jump drives of large ships, their tanks and the canister, on a ship's deck
 * with the paints, lights and glow of the game. No server. The models come from
 * `scripts/art_library/jump_drive/build.py -- output/jump-drive`.
 *   await window.__jump.show({ things, look }); window.__jump.pose("lg", "charge", 7.5)
 */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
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

/** The light of the other space: colour and strength while it burns fully. */
const LIGHTS: Record<string, [Color3, number]> = {
  quantum: [new Color3(0.27, 0.035, 0.9), 1.25],
  stream: [new Color3(0.08, 0.7, 1), 1.15],
  spark: [new Color3(1, 0.5, 0.08), 1.5],
};
const lamps = new Map<string, PBRMaterial[]>(),
  spill = new Map<string, PointLight>(),
  models = new Map<string, AssetContainer>(),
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
  const pin = pins.pieces.find(({ id }) => id === thing.fleet),
    asset = await LoadAssetContainerAsync(
      pin ? await fleetBytes(pin.sha256, pin.bytes) : `/assets/${thing.file!}`,
      scene,
      { pluginExtension: ".glb" },
    );
  asset.addAllToScene();
  for (const node of asset.rootNodes) node.parent = root;
  models.set(thing.key, asset);
  const own = new Map<string, PBRMaterial>();
  for (const mesh of asset.meshes) {
    const name = mesh.material?.name.split(/[@~]/)[0],
      light = LIGHTS[name ?? ""];
    if (light) {
      let lamp = own.get(name!);
      if (!lamp) {
        own.set(name!, (lamp = mesh.material as PBRMaterial));
        lamp.albedoColor = light[0].scale(0.15);
        lamp.emissiveColor = light[0].clone();
        lamp.metallic = 0;
        lamp.roughness = 0.35;
      }
    } else if (!thing.file?.startsWith("factory"))
      mesh.material =
        kitPaint(name, thing.key.startsWith("floor") ? "floor" : "equipment") ??
        mesh.material;
  }
  lamps.set(thing.key, [...own.values()]);
  if (thing.file?.includes("jump-drive.")) {
    const light = new PointLight(thing.key, new Vector3(0, 1, 0), scene);
    light.parent = root;
    light.diffuse = new Color3(0.3, 0.5, 1);
    light.specular = Color3.Black();
    light.range = 7;
    light.intensity = 0;
    spill.set(thing.key, light);
  }
  for (const group of asset.animationGroups) group.stop();
  pose(thing.key, thing.clip ?? "idle", thing.seconds ?? 0);
}
/** How bright the light burns in a clip, from the same clock as its movement. */
function burning(clip: string, t: number) {
  if (clip === "charge") return 0.55 + 0.45 * t + 0.35 * t ** 4;
  if (clip === "jump")
    return t < 0.12 ? 1.4 + 12 * t : Math.max(0.35, 2.9 - 3.6 * (t - 0.12));
  if (clip === "cooldown") return 0.45;
  if (clip === "damaged") return Math.floor(t * 23) % 5 === 1 ? 0.12 : 0.45;
  return clip === "off" ? 0.03 : clip === "idle" ? 0.5 : 0.75;
}
function pose(key: string, clip: string, seconds: number) {
  const groups = models.get(key)?.animationGroups ?? [],
    group = groups.find(({ name }) => name === clip);
  let t = 0;
  if (group) {
    for (const other of groups) if (other !== group) other.stop();
    group.start(false, 1);
    group.goToFrame(
      Math.min(
        group.to,
        group.from + seconds * group.getFps?.() || seconds * 60,
      ),
    );
    group.pause();
    t = Math.min(1, (seconds * 60) / Math.max(1, group.to - group.from));
  }
  const level = burning(clip, t);
  for (const lamp of lamps.get(key) ?? []) {
    const name = lamp.name.split(".")[0]!;
    // Violet that burns too bright turns pink on the screen.
    lamp.emissiveIntensity =
      LIGHTS[name]![1] * (name === "quantum" ? Math.min(level, 1.15) : level);
  }
  const light = spill.get(key);
  if (light)
    light.intensity =
      clip === "charge"
        ? 14 * t * t
        : clip === "jump"
          ? 34 * Math.max(0, level - 0.4)
          : 0;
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
  for (const light of spill.values()) light.dispose();
  for (const map of [models, lamps, spill]) map.clear();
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
  __jump: { show, pose, aim, draw, scene, engine },
  __jumpReady: true,
});
