/**
 * Crew motion review page: the game's own crew visual, wardrobe and held items on a measured 1 m
 * deck, driven by the scripted scenarios in crew-motion-driver.ts with an even time step. The left
 * view uses the game's deck camera angle, the right view follows from the side. Presentation only.
 * window.__motion.play(name, options) posts JPEG frames to /frame/<clip>/<n> for crew-motion-capture.mjs.
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/loaders/glTF";
import {
  characterEquipmentFromInventory,
  INVENTORY_DEFINITIONS,
} from "@sidereal/content/inventory";
import {
  createVoxelCrewOutfit,
  toneCrewEmissive,
} from "../../packages/render/src/crew/voxel-crew-outfit";
import { createVoxelHeldItem } from "../../packages/render/src/crew/voxel-held-item";
import { moldedLightRig } from "../../packages/render/src/molded-plastic";
import {
  SCENARIOS,
  commandAt,
  createReviewActor,
  scenarioSeconds,
} from "./crew-motion-driver";

const DT = 0.016;
const q = new URLSearchParams(location.search);
const num = (name: string, d: number) => Number(q.get(name) ?? d);
const w = num("w", 960),
  h = num("h", 540);
const bytes = async (url: string) => {
  const r = await fetch(url);
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined;
};

async function main() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = w;
  canvas.height = h;
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
  engine.getDeltaTime = () => DT * 1000;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.clearColor = new Color4(0.045, 0.06, 0.11, 1);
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
  const key = new DirectionalLight("key", new Vector3(-0.45, -1, -0.6), scene);
  key.intensity = 2.1;
  key.position.set(4, 9, 6);
  // 1 m deck tiles with a 0.25 m grid, so any foot slide is visible against the floor.
  const tile = new DynamicTexture("tile", 512, scene, true);
  const g = tile.getContext() as unknown as CanvasRenderingContext2D;
  g.fillStyle = "#46526b";
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = "#4d5a75";
  g.fillRect(0, 0, 256, 256);
  g.fillRect(256, 256, 256, 256);
  g.strokeStyle = "#5b6a88";
  g.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    g.beginPath();
    g.moveTo(i * 64, 0);
    g.lineTo(i * 64, 512);
    g.moveTo(0, i * 64);
    g.lineTo(512, i * 64);
    g.stroke();
  }
  g.strokeStyle = "#7f93bb";
  g.lineWidth = 5;
  for (let i = 0; i <= 2; i++) {
    g.beginPath();
    g.moveTo(i * 256, 0);
    g.lineTo(i * 256, 512);
    g.moveTo(0, i * 256);
    g.lineTo(512, i * 256);
    g.stroke();
  }
  tile.update();
  const floor = CreateGround("floor", { width: 200, height: 200 }, scene);
  const mat = new StandardMaterial("floor", scene);
  tile.uScale = tile.vScale = 100;
  tile.anisotropicFilteringLevel = 8;
  mat.diffuseTexture = tile;
  mat.specularColor = Color3.Black();
  floor.material = mat;
  floor.receiveShadows = true;
  const base = "/assets/crew/study-v2-r002/";
  const actor = await createReviewActor(scene, {
    body: (await bytes(base + "crew-body.glb"))!,
    animation: (await bytes(base + "anim/crew-anims.glb"))!,
    gait: q.get("gait") ? await bytes(q.get("gait")!) : undefined,
  });
  const { crew } = actor;
  const ids = (
    q.get("equip") ??
    "crew-pilot-chest,crew-pilot-legs,crew-pilot-boots,crew-pilot-gloves,crew-pilot-belt"
  )
    .split(",")
    .filter(Boolean);
  const items = ids.flatMap((id) => {
    const d = INVENTORY_DEFINITIONS.find((x) => x.id === id);
    return d?.equipSlot
      ? [{ definitionId: id, equipmentSlot: d.equipSlot }]
      : [];
  });
  const look = {
    bodyType: q.get("body") === "female" ? "female" : "male",
    hairStyle: q.get("hair") ?? undefined,
    equippedComponents: characterEquipmentFromInventory(items),
    weapon: "none",
  } as never;
  crew.customize(look);
  const outfit = createVoxelCrewOutfit(scene, crew);
  outfit.apply(look);
  const held = createVoxelHeldItem(scene, crew, {});
  const shadows = new ShadowGenerator(1024, key);
  shadows.usePercentageCloserFiltering = true;
  const game = new ArcRotateCamera(
    "game",
    Math.PI / 2,
    0.955,
    num("dist", 8.5),
    Vector3.Zero(),
    scene,
  );
  const side = new ArcRotateCamera(
    "side",
    num("alpha", 0.35),
    num("beta", 1.38),
    num("near", 3.4),
    Vector3.Zero(),
    scene,
  );
  game.fov = 0.5;
  side.fov = 0.55;
  for (const c of [game, side]) c.minZ = 0.05;
  const view = q.get("view") ?? "both";
  if (view === "both") {
    game.viewport = new Viewport(0, 0, 0.5, 1);
    side.viewport = new Viewport(0.5, 0, 0.5, 1);
    scene.activeCameras = [game, side];
  } else scene.activeCamera = view === "game" ? game : side;
  const settle = async () => {
    let n = -1,
      still = 0;
    for (let i = 0; i < 400 && still < 12; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const count = crew.root
        .getChildMeshes()
        .filter((m) => m.isEnabled()).length;
      still = count === n ? still + 1 : 0;
      n = count;
    }
    const meshes = crew.root.getChildMeshes();
    toneCrewEmissive(meshes);
    moldedLightRig(scene).include(meshes);
    for (const m of meshes) shadows.addShadowCaster(m, false);
    await scene.whenReadyAsync();
  };
  const follow = () => {
    const p = actor.position;
    const k = 0.18;
    game.target.x += (p.localX - game.target.x) * k;
    game.target.z += (-p.localY - game.target.z) * k;
    game.target.y = 0.8;
    side.target.set(p.localX, num("eye", 0.72), -p.localY);
    if (q.get("orbit") === "body") side.alpha = num("alpha", 0.35) - actor.yaw;
  };
  (window as unknown as Record<string, unknown>).__motion = {
    async play(name: string, clip: string, every = 2, from = 0, to = Infinity) {
      const s = SCENARIOS[name];
      held.set(s.item ?? null);
      actor.warp(0, 0);
      await settle();
      const total = scenarioSeconds(s);
      let shot = 0;
      const lead = 0.6;
      const pending: Promise<unknown>[] = [];
      for (let i = 0; i < Math.round((Math.min(total, to) + lead) / DT); i++) {
        const t = i * DT - lead;
        const command = commandAt(s, Math.max(0, t));
        actor.step(t < 0 ? { ...command, play: undefined } : command, DT);
        follow();
        if (i === 0) {
          game.target.set(actor.position.localX, 0.8, -actor.position.localY);
        }
        const wanted = t >= from && i % every === 0;
        key.position.set(
          actor.position.localX + 4,
          9,
          -actor.position.localY + 6,
        );
        if (wanted) scene.render();
        else {
          // Advance the rig without paying for pixels.
          const cams = scene.activeCameras;
          const meshes = scene.meshes.filter((m) => m.isVisible);
          for (const m of meshes) m.isVisible = false;
          const map = key.shadowEnabled;
          key.shadowEnabled = false;
          scene.render();
          key.shadowEnabled = map;
          for (const m of meshes) m.isVisible = true;
          scene.activeCameras = cams;
        }
        if (wanted) {
          const n = shot++;
          const blob = await new Promise<Blob>((r) =>
            canvas.toBlob((b) => r(b!), "image/jpeg", 0.92),
          );
          pending.push(
            fetch(`/frame/${clip}/${n}`, { method: "POST", body: blob }),
          );
        }
      }
      await Promise.all(pending);
      return shot;
    },
  };
  (window as unknown as Record<string, unknown>).__ready = true;
}
main().catch((e) => {
  console.error(e);
  (window as unknown as Record<string, unknown>).__error = String(
    e?.stack ?? e,
  );
});
