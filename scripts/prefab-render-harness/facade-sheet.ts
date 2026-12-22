/** Review only: composed outer walls on their own, without a station plan. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { createStationGeometry } from "../../packages/render/src/station/geometry";
import {
  createStationMaterials,
  STATION_OUTSIDE_ROW,
} from "../../packages/render/src/station/materials";
import {
  createStationGlow,
  stationGlowCards,
} from "../../packages/render/src/station/glow-cards";
import { loadStationKit } from "../../packages/render/src/station-kit/kit-file";
import { STATION_KIT_URLS } from "../../packages/render/src/station-kit/game-kit";
import { stationKitPieces } from "../../packages/render/src/station-kit/kit-pieces";
import {
  STATION_FIXED_PAINT_ROW,
  stationKitFaction,
} from "../../packages/render/src/station-kit/paints";
import {
  composeFacade,
  type FacadeSpec,
  type FacadeStretch,
} from "../../packages/render/src/station-kit/facade";
import { stampFacade } from "../../packages/render/src/station-kit/facade-pieces";

const engine = new Engine(
    document.getElementById("view") as HTMLCanvasElement,
    true,
    { preserveDrawingBuffer: true },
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
const camera = new ArcRotateCamera("c", 0, RPG_BETA, 47, Vector3.Zero(), scene);
camera.fov = 0.5;
const sky = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
sky.intensity = 0.55;
sky.groundColor = new Color3(0.12, 0.13, 0.16);
const sun = new DirectionalLight("key", new Vector3(-0.45, -1, -0.35), scene);
sun.intensity = 1.3;
cabinLighting(scene, [sky, sun]);

/** A block of a station: front, right, back and left side. */
export interface Box {
  x: number;
  y: number;
  w: number;
  d: number;
  decks: 1 | 2;
  front: FacadeStretch[][];
  side?: FacadeStretch[][];
  /** Single pieces: id, x, y, z, turn in degrees. */
  extra?: [string, number, number, number, number, [number, number, number]?][];
  /** The hall cut open, instead of a box. */
  section?: boolean;
}
void (async () => {
  const kit = await loadStationKit(
      [
        ...STATION_KIT_URLS,
        "/assets/station/kit-r001/facade.glb",
        "/assets/station/kit-r001/review-section.glb",
      ].filter((url, i, all) => all.indexOf(url) === i),
      undefined,
      (paint) =>
        STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW],
    ),
    root = new TransformNode("sheet", scene),
    glow = createStationGlow(scene, root, () => true),
    own: Mesh[] = [];
  let materials: ReturnType<typeof createStationMaterials> | undefined;
  async function look({
    boxes,
    faction = "federation",
    at,
    orbit = 0,
    beta = RPG_BETA,
    zoom,
    lod = 1,
    fov = 0.5,
  }: {
    boxes: Box[];
    faction?: string;
    at: [number, number, number];
    orbit?: number;
    beta?: number;
    zoom: number;
    lod?: 0 | 1;
    fov?: number;
  }) {
    for (const mesh of own.splice(0)) mesh.dispose();
    materials?.dispose();
    materials = createStationMaterials(scene, KEYSTONE_PLAN, [], faction);
    const pieces = stationKitPieces(kit, {
        hullLod: lod,
        faction: stationKitFaction(faction),
      }),
      geometry = createStationGeometry(STATION_OUTSIDE_ROW),
      panes = createStationGeometry(STATION_OUTSIDE_ROW),
      blocks: unknown[] = [];
    for (const box of boxes) {
      const { x, y, w, d, decks, front, side } = box;
      for (const [id, px, py, z, turn, stretch] of box.extra ?? [])
        for (const layer of ["solid", "glow", "clear"] as const)
          kit.stamp(
            layer === "clear" ? panes.at(x, y) : geometry.at(x, y),
            id,
            px,
            py,
            z,
            (turn * Math.PI) / 180,
            { lod, layer, stretch },
          );
      if (box.section) continue;
      const plain = (length: number): FacadeStretch[][] =>
        Array.from({ length: decks }, () => [
          { from: 0, to: length, behind: "freight", room: `s${x}${length}` },
        ]);
      const walls: [number, number, number, number, FacadeStretch[][]][] = [
        [x, y, 0, w, front],
        [x + w, y, Math.PI / 2, d, side ?? plain(d)],
        [x + w, y + d, Math.PI, w, plain(w)],
        [x, y + d, -Math.PI / 2, d, side ?? plain(d)],
      ];
      const glazed = (i: number, end: 0 | -1) =>
          walls[(i + 4) % 4]![4].every((deck) => !!deck.at(end)?.glass),
        round = (i: number) => glazed(i, -1) && glazed(i + 1, 0);
      walls.forEach(([wx, wy, turn, length, stretches], i) => {
        const spec: FacadeSpec = {
            glassCorners: [round(i - 1 + 4), round(i)],
            length,
            decks: stretches,
            ends: ["corner", "corner"],
          },
          facade = composeFacade(spec),
          sink = geometry.at(wx, wy, 0, turn);
        if (i === 0) blocks.push(facade.blocks);
        for (const layer of ["solid", "stage"] as const)
          stampFacade(kit, sink, facade, layer, { lod });
        for (const layer of ["solid", "glow"] as const)
          kit.stamp(
            sink,
            `facade.corner.${round(i) ? "glass" : "blade"}.${decks}`,
            length,
            0,
            0,
            0,
            { lod, layer },
          );
      });
      pieces.roof!(geometry.at(x, y, decks * 5 - 0.1, 0), {
        w,
        d,
        room: `r${x}`,
        bay: false,
      });
    }
    geometry.light(
      geometry.lamps.map(({ at, watts, slot, row }) => ({
        at,
        watts,
        color: materials!.lampColor(slot, row),
      })),
      1,
    );
    glow.set([stationGlowCards(geometry.glows, materials.lampColor)]);
    glow.sync();
    for (const mesh of geometry.buildParts("sheet", scene)) {
      mesh.parent = root;
      mesh.material = materials.solid;
      own.push(mesh);
    }
    const clear = panes.build("panes", scene);
    if (clear) {
      clear.parent = root;
      clear.material = materials.clear;
      own.push(clear);
    }
    engine.stopRenderLoop();
    camera.alpha = Math.PI / 2 - (orbit * Math.PI) / 180;
    camera.beta = beta;
    camera.fov = fov;
    camera.radius = zoom / Math.tan(camera.fov / 2);
    camera.minZ = 0.5;
    camera.maxZ = 3000;
    camera.target.set(at[0], at[2], -at[1]);
    await scene.whenReadyAsync();
    scene.render();
    const active = scene.getActiveMeshes();
    let triangles = 0;
    for (let i = 0; i < active.length; i++)
      triangles += active.data[i]!.getTotalIndices() / 3;
    return { draws: active.length, triangles, blocks };
  }
  Object.assign(window, { __kit: { look, scene, engine }, __kitReady: true });
})().catch((e: unknown) => console.error(e));
engine.onResizeObservable.add(() => scene.activeCamera && scene.render());
addEventListener("resize", () => engine.resize());
