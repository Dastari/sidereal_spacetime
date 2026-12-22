/**
 * Review scene for the station kit: a station plan drawn by the game's own
 * station view with the kit files, seen by its deck camera. No server.
 *   station-kit.html?faction=riftjack
 *   window.__kit.look({ x, y, deck, orbit, zoom, people, outside })
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { createGlowOccluders } from "../../packages/render/src/glow-occluders";
import { LOCAL_GLOW } from "../../packages/render/src/local-glow-controller";
import { setStationGlow } from "../../packages/render/src/station/glow";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { createStationExteriors } from "../../packages/render/src/station/exterior";
import { createStationView } from "../../packages/render/src/station/station-view";
import { stationPiecesFromKit } from "../../packages/render/src/station-kit/game-kit";

const params = new URLSearchParams(location.search);
const plan = KEYSTONE_PLAN;
const engine = new Engine(
  document.getElementById("view") as HTMLCanvasElement,
  true,
  { preserveDrawingBuffer: true },
);
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.012, 0.016, 0.024, 1);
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
  47,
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
// The game's bloom, unless ?noglow: only lamps of the station are on its list.
const glow = params.has("noglow")
  ? undefined
  : new GlowLayer("glow", scene, {
      mainTextureFixedSize: LOCAL_GLOW.mainTextureFixedSize,
      blurKernelSize: LOCAL_GLOW.blurKernelSize,
    });
if (glow) {
  glow.intensity = LOCAL_GLOW.intensity;
  createGlowOccluders(glow);
}
const onLamps = (mesh: Mesh) => {
  if (!glow) return;
  glow.addIncludedOnlyMesh(mesh);
  setStationGlow(glow, mesh);
};

interface Look {
  x: number;
  y: number;
  deck?: number;
  /** Camera turn in degrees; 0 looks north, 90 looks east. */
  orbit?: number;
  /** Half the height of the view in metres; the game starts at 12. */
  zoom?: number;
  people?: [number, number][];
  /** The station from space, as from a ship. */
  outside?: boolean;
}

void (async () => {
  const started = performance.now(),
    pieces = await stationPiecesFromKit(),
    loadedMs = performance.now() - started;
  const root = new TransformNode("station", scene),
    input = {
      id: "keystone",
      planId: plan.id,
      planRevision: plan.revision,
      factionId: params.get("faction") ?? "federation",
    };
  const view = createStationView(scene, root, input, { pieces, onLamps }),
    exteriors = createStationExteriors(scene, {
      pieces: () => stationPiecesFromKit(!params.has("near")),
      onLamps,
    });
  async function look({
    x,
    y,
    deck = 2,
    orbit = 0,
    zoom = 12,
    people = [[x, y]],
    outside = false,
  }: Look) {
    const a = (orbit * Math.PI) / 180,
      from = performance.now();
    root.setEnabled(!outside);
    camera.alpha = Math.PI / 2 - a;
    camera.beta = RPG_BETA;
    camera.radius = zoom / Math.tan(camera.fov / 2);
    camera.minZ = Math.max(0.1, camera.radius * 0.02);
    camera.maxZ = 3000;
    camera.target.set(x, (deck - 2) * plan.deckPitchM + 0.8, -y);
    if (!outside)
      view.update({
        deck,
        player: people[0]!,
        toCamera: [-Math.sin(a), -Math.cos(a)],
        people: people.map(([px, py]) => ({ deck, x: px, y: py })),
        dt: Infinity,
      });
    const hull = () =>
      exteriors.update(
        outside ? [{ ...input, x: 0, y: 0, heading: 0 }] : [],
        { x: 0, y: 0 },
        undefined,
        camera,
        engine.getRenderHeight(),
        { x: 1e4, y: 1e4 },
      );
    hull();
    // The pieces of the outside come later; ask until it stands.
    while (outside && !exteriors.root("keystone")) {
      await new Promise((done) => setTimeout(done, 50));
      hull();
    }
    const builtMs = performance.now() - from;
    await scene.whenReadyAsync();
    scene.render();
    const active = scene.getActiveMeshes();
    let triangles = 0;
    for (let i = 0; i < active.length; i++)
      triangles += active.data[i]!.getTotalIndices() / 3;
    return {
      loadedMs: Math.round(loadedMs),
      builtMs: Math.round(builtMs),
      draws: active.length,
      triangles,
      rooms: view.rooms.visible.size,
    };
  }
  /** Middle frame time in ms, graphics work included, without and with the
   * bloom. Frames of both kinds take turns, so a busy computer hits both. */
  function time(pairs = 9) {
    const pixel = new Uint8Array(4),
      gl = engine._gl,
      times: [number[], number[]] = [[], []];
    for (let i = 0; i < pairs * 2; i++) {
      if (glow) glow.isEnabled = i % 2 > 0;
      const from = performance.now();
      scene.render();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      times[i % 2]!.push(performance.now() - from);
    }
    return times.map((all) => all.sort((a, b) => a - b)[pairs >> 1]!);
  }
  engine.runRenderLoop(() => scene.render());
  Object.assign(window, {
    __kit: { look, time, scene, engine, glow },
    __kitReady: true,
  });
})();
addEventListener("resize", () => engine.resize());
