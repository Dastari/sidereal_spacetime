/** Review of ship structure (#509): a ship of today, or with `new` the same ship built
 * from layers, both through the game's own presentation. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { prefabById } from "@sidereal/content/prefabs";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { configureShipGlass } from "../../packages/render/src/prefab-ship/ship-glass";
import { configureShipBatches } from "../../packages/render/src/prefab-ship/ship-palette";
import { configureStructuralDetail } from "../../packages/render/src/prefab-ship/structural-detail";
import { publishedShipAccessBytes } from "../../packages/render/src/prefab-ship/wayfarer-access-assets";
import { loadPrefabShipPresentation } from "../../packages/render/src/prefab-ship-presentation";
import { createRemoteShipExteriors } from "../../packages/render/src/prefab-ship/remote-exteriors";
import { configureShipSkin } from "../../packages/render/src/structure/skin";
import { configureShipStructure } from "../../packages/render/src/structure/switch";

const params = new URLSearchParams(location.search),
  view = params.get("view") === "flight" ? "flight" : "deck",
  /** `far`: the ship as other players see it, near and far. */
  far = params.get("view") === "far",
  shipId = params.get("prefab") ?? "fed.s.wren",
  /** `plan`: a document of its own from `output/ship-plans`. */
  plan = params.get("plan"),
  source = (
    plan
      ? await (await fetch(`/assets/ship-plans/${plan}.json`)).json()
      : prefabById(shipId)!
  ) as ShipPrefabDocumentV1,
  theme = (params.get("theme") ??
    source.theme) as ShipPrefabDocumentV1["theme"],
  engine = new Engine(
    document.getElementById("view") as HTMLCanvasElement,
    true,
    { preserveDrawingBuffer: true, stencil: true },
  ),
  scene = new Scene(engine);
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
// As in the game.
configureShipGlass(scene, params);
configureShipBatches(scene, params);
configureStructuralDetail(scene, params);
configureShipStructure(
  scene,
  new URLSearchParams({
    shipStructure: params.has("new") ? "new" : "old",
    shipBelly: params.get("belly") ?? "",
    shipCockpit: params.get("cockpit") ?? "",
  }),
);
// `skin=off`: plain paint, without the detail maps; `small`: maps of half the size.
configureShipSkin(scene, {
  off: params.get("skin") === "off",
  small: params.has("small"),
});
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
if (params.has("star")) {
  // The star and the fill of the flight view, see `createConstructionLighting`.
  sky.direction.set(0, 1, 0);
  sky.intensity = 0.35;
  sky.groundColor.set(0.04, 0.06, 0.11);
  sun.direction.set(-0.6, -1, 0.45);
  sun.intensity = 2.1;
}
const cabin = cabinLighting(scene, [sky, sun]);

interface Shot {
  x: number;
  y: number;
  orbit?: number;
  zoom?: number;
  height?: number;
  beta?: number;
}
/** Orbit 0 looks to the bow; 90 looks to port. */
function aim(
  [x, y, z]: [number, number, number],
  orbit: number,
  zoom: number,
  beta = RPG_BETA,
) {
  camera.alpha = Math.PI / 2 - (orbit * Math.PI) / 180;
  camera.beta = beta;
  camera.radius = zoom / Math.tan(camera.fov / 2);
  camera.minZ = 0.2;
  camera.maxZ = 4000;
  camera.target.set(x, y, z);
}
/** What the last picture cost. */
function counts() {
  const active = scene.getActiveMeshes(),
    seen: Record<string, [draws: number, triangles: number]> = {};
  let triangles = 0,
    draws = 0;
  for (let i = 0; i < active.length; i++) {
    const m = active.data[i] as Mesh,
      n = (m.getTotalIndices() / 3) * Math.max(1, m.thinInstanceCount || 1),
      s = (seen[
        m.metadata?.shipStructure
          ? "structure"
          : m.name.startsWith("prefab-doors:")
            ? "doors"
            : "ship"
      ] ??= [0, 0]);
    if (!(m.layerMask & camera.layerMask)) continue;
    draws++;
    triangles += n;
    s[0]++;
    s[1] += n;
  }
  return { draws, triangles, seen };
}
async function otherShip() {
  const doc = prefabById(shipId)!,
    [ox, oy] = prefabOrigin(doc),
    ship = { shipId: "other", x: 0, y: 0 },
    failed: string[] = [],
    snapshot = {
      epoch: 1,
      shipMotion: [ship],
      shipDescription: [
        {
          shipId: ship.shipId,
          publishedExteriorAssetId: `prefab:${doc.id}`,
          appearanceRevision: BigInt(doc.revision),
        },
      ],
    },
    remote = createRemoteShipExteriors(
      scene,
      {
        getSnapshot: () => snapshot,
        subscribeTable: () => () => {},
        sampleShip: () => ({ ...ship, heading: 0 }),
      },
      {
        localShipId: () => undefined,
        accessResolver: publishedShipAccessBytes,
        onError: (e) => failed.push(String(e)),
      },
    );
  let now = 0;
  const step = () => {
    remote.update(
      { x: 0, y: 0 },
      (now += 50),
      camera,
      innerHeight,
      undefined,
      undefined,
      undefined,
      new Set(params.has("dark") ? [ship.shipId] : []),
    );
    scene.render();
  };
  return async ({ x, y, orbit = 0, zoom = 7 }: Shot) => {
    aim([oy - y, 0.9, -(x - ox)], orbit, zoom);
    step();
    await remote.settled();
    const waiting = () =>
      remote
        .diagnostics()
        .ships.some((s) => !s.loaded || s.fullPending || s.accessPending);
    // The far version is worked out beside the game; it may come later.
    for (let i = 0; i < 90 || (i < 900 && waiting()); i++) {
      step();
      await new Promise(requestAnimationFrame);
    }
    await scene.whenReadyAsync();
    step();
    return {
      ...counts(),
      failed,
      tier: remote.diagnostics().ships.map((s) => s.tier),
    };
  };
}

void (async () => {
  if (far) {
    Object.assign(window, {
      __kit: { look: await otherShip(), scene, engine },
      __kitReady: true,
    });
    return;
  }
  const doc = { ...source, theme },
    catalog = defaultPrefabComponentCatalog(),
    root = new TransformNode("ship", scene),
    shown = (await loadPrefabShipPresentation(
      scene,
      root,
      JSON.stringify({ prefab: { document: doc, catalog: catalog.revision } }),
      undefined,
      undefined,
      publishedShipAccessBytes,
      view === "deck",
    ))!,
    [ox, oy] = prefabOrigin(doc);
  // `open`: how far the doors stand open. Without it the room doors are half open,
  // so that both leaves and the way through show.
  const open = Number(params.get("open") ?? 0.43),
    doors = new Map(
      shown
        .doors()
        .filter(({ airlock }) => params.has("open") || !airlock)
        .map(({ id }) => [id, true]),
    );
  shown.updateDoors({ logic: doors, dt: open * 0.7, nowMs: 0, actors: [] });
  if (view === "deck") {
    cabin.structure(root.getChildMeshes());
    cabin.update(true);
  }
  if (params.has("dark") || params.has("off") || params.has("alarm"))
    shown.updateSystems(
      {
        shipId: doc.id,
        revision: 1n,
        dark: params.has("dark"),
        ...(params.has("off") && {
          power: {
            corePowered: false,
            brownout: true,
            generationW: 0,
            energyJ: 0,
          },
        }),
        ...(params.has("alarm") && {
          pressureWarnings: [params.get("alarm") || doc.rooms[0]!.id],
        }),
      },
      1000,
      true,
    );
  const look = async ({
    x,
    y,
    orbit = 0,
    zoom = 7,
    height = 0.9,
    beta,
  }: Shot) => {
    engine.stopRenderLoop();
    aim([oy - y, height, -(x - ox)], orbit, zoom, beta);
    await scene.whenReadyAsync();
    scene.render();
    scene.render();
    return counts();
  };
  Object.assign(window, {
    __kit: { look, scene, engine, shown },
    __kitReady: true,
  });
})().catch((e: unknown) => console.error(e));
addEventListener("resize", () => engine.resize());
