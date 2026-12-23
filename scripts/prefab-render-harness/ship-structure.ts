/** Review of ship structure (#509): a ship of today, and the same ship in the calm look. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { buildStructure } from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import {
  layerErrors,
  type StructureLayer,
} from "@sidereal/sim/structure/layers";
import {
  craterCells,
  drawLayers,
} from "../../packages/render/src/structure/draw";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { configureShipGlass } from "../../packages/render/src/prefab-ship/ship-glass";
import { configureShipBatches } from "../../packages/render/src/prefab-ship/ship-palette";
import { configureStructuralDetail } from "../../packages/render/src/prefab-ship/structural-detail";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { publishedShipAccessBytes } from "../../packages/render/src/prefab-ship/wayfarer-access-assets";
import { loadPrefabShipPresentation } from "../../packages/render/src/prefab-ship-presentation";
import {
  createStationGeometry,
  type StationGeometry,
  type StationSink,
} from "../../packages/render/src/station/geometry";
import { createStationMaterials } from "../../packages/render/src/station/materials";
import {
  createStationGlow,
  stationGlowCards,
} from "../../packages/render/src/station/glow-cards";
import { STATION_PAINT_SET_ROW } from "../../packages/render/src/station/geometry";
import stationPaints from "../../packages/render/src/station-kit/paints.json";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import {
  stationKitFaction,
  type StationKitPaint,
} from "../../packages/render/src/station-kit/paints";

const params = new URLSearchParams(location.search),
  proposal = params.has("new"),
  view = params.get("view") === "flight" ? "flight" : "deck",
  shipId = params.get("prefab") ?? "fed.s.wren",
  themeId = (params.get("theme") ??
    prefabById(shipId)!.theme) as keyof typeof SHIP_THEMES,
  /** Finish and lamps come from the station's paint of the same faction. */
  factionId = themeId as string,
  colours = shipStructurePaint(themeId);
const engine = new Engine(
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

/** A paint of the station kit in the colours of the ship. */
const paintIn = (surface: (typeof colours)["hull"]) => {
  const paint = structuredClone(
    (stationPaints.factions as unknown as Record<string, StationKitPaint>)[
      stationKitFaction(factionId)!
    ]!,
  );
  for (const slot of [
    "primary",
    "secondary",
    "accent",
    "trim",
    "metal",
    "dark",
    "glass",
  ] as const)
    paint.surface[slot].color = [...surface[slot]];
  return paint;
};
{
  const table = stationPaints.factions as unknown as Record<
    string,
    StationKitPaint
  >;
  table[stationKitFaction(factionId)!] = paintIn(colours.rooms);
}
const STRUCTURE = new Set(["floor", "glass", "hull", "post", "roof", "wall"]),
  // Walls while walking: 1.81 m above the floor.
  CUT = 32;
type Range = {
  object: string;
  piece: string;
  role: string;
  indexStart: number;
  indexCount: number;
};
void (async () => {
  const doc = {
      ...prefabById(shipId)!,
      theme: themeId,
    },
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
    ))!;
  // Doors half open, so that both leaves and the way through show.
  const halfOpen = new Map(
    shown
      .doors()
      .filter(({ airlock }) => !airlock)
      .map(({ id }) => [id, true]),
  );
  shown.updateDoors({ logic: halfOpen, dt: 0.3, nowMs: 0, actors: [] });
  const [ox, oy] = prefabOrigin(doc),
    doorsAt = structureOfShip(doc, catalog)
      .mounts.filter((m) => m.door)
      .map((m) => m.at),
    names: Record<string, number> = {};
  for (const mesh of root.getChildMeshes() as Mesh[]) {
    if (!mesh.isEnabled() || mesh.layerMask === 0) continue;
    const ranges = mesh.metadata?.authoredStudy?.placementRanges as
      Range[] | undefined;
    if (!ranges) {
      names[`MESH ${mesh.name}|${mesh.thinInstanceCount ?? 0}`] =
        mesh.getTotalIndices() / 3;
      if (proposal && /^(prefab-doors|access-door):|airlock/.test(mesh.name)) {
        mesh.setEnabled(false);
        mesh.isVisible = false;
      }
      continue;
    }
    for (const r of ranges)
      names[`${r.role}:${r.piece}`] =
        (names[`${r.role}:${r.piece}`] ?? 0) + r.indexCount / 3;
    if (!proposal) continue;
    // Today's structure goes; equipment, engines and guns stay.
    const index = mesh.getIndices()!,
      keep: number[] = [];
    for (const r of ranges)
      if (
        !STRUCTURE.has(r.role) &&
        !/airlock|access/.test(`${r.object} ${r.piece} ${mesh.name}`)
      )
        for (let i = r.indexStart; i < r.indexStart + r.indexCount; i++)
          keep.push(index[i]!);
    mesh.metadata = { ...mesh.metadata, authoredStudy: undefined };
    if (keep.length) mesh.setIndices(keep);
    else mesh.isVisible = false;
  }
  // Today's frame round an outer door is one mesh with other equipment.
  if (proposal)
    for (const mesh of root.getChildMeshes() as Mesh[]) {
      if (!mesh.name.includes(":batch:") || !mesh.getTotalIndices()) continue;
      const world = mesh.computeWorldMatrix(true),
        at = mesh.getVerticesData("position")!,
        index = mesh.getIndices()!,
        keep: number[] = [];
      for (let i = 0; i < index.length; i += 3) {
        const p = [0, 1, 2]
          .reduce(
            (sum, k) => sum.add(Vector3.FromArray(at, index[i + k]! * 3)),
            Vector3.Zero(),
          )
          .scale(1 / 3);
        const { x, z } = Vector3.TransformCoordinates(p, world),
          [px, py] = [ox - z, oy - x];
        if (
          !doorsAt.some(
            ([dx, dy]) => Math.abs(px - dx) < 1.35 && Math.abs(py - dy) < 1.35,
          )
        )
          keep.push(index[i]!, index[i + 1]!, index[i + 2]!);
      }
      if (keep.length === index.length) continue;
      mesh.metadata = {};
      if (keep.length) mesh.setIndices(keep);
      else mesh.setEnabled(false);
    }
  // Name plates where the ship has its marks today. On the roof and the wings
  // the letters lie one texel higher, on the new plates.
  const marks: { at: [number, number]; metres: number }[] = [];
  if (proposal)
    for (const mesh of root.getChildMeshes() as Mesh[]) {
      if (!mesh.name.startsWith("prefab-decal-")) continue;
      mesh.computeWorldMatrix(true);
      const { minimumWorld: low, maximumWorld: high } =
          mesh.getBoundingInfo().boundingBox,
        size = high.subtract(low);
      if (size.y < 0.05) {
        mesh.setAbsolutePosition(
          mesh.getAbsolutePosition().add(new Vector3(0, 1 / 16, 0)),
        );
        const { inkOnLight, inkOnDark } = SHIP_THEMES[doc.theme],
          // Numbers lie on the dark wings, a name on the pale back.
          ink = /number|emblem/.test(mesh.name) ? inkOnDark : inkOnLight;
        (mesh.material as PBRMaterial).albedoColor = new Color3(...ink);
      } else
        marks.push({
          at: [ox - (low.z + high.z) / 2, oy - (low.x + high.x) / 2],
          metres: Math.max(size.x, size.z),
        });
    }
  const input = structureOfShip(
      doc,
      catalog,
      0,
      view === "deck" ? CUT : undefined,
    ),
    built = buildStructure({
      ...input,
      marks,
      ...(params.has("open") && { doorsOpen: Number(params.get("open")) }),
    }),
    painted = built.layers.map((layer) => {
      const other = colours.parts[layer.part];
      return other
        ? { ...layer, slot: other[0], shade: (layer.shade ?? 1) * other[1] }
        : layer;
    }),
    errors = layerErrors(built.layers);
  if (errors.length) console.error([...new Set(errors)].join("; "));
  const materials = createStationMaterials(
      scene,
      KEYSTONE_PLAN,
      [paintIn(colours.hull)],
      factionId,
    ),
    row = (id: RegExp) =>
      Math.max(
        0,
        KEYSTONE_PLAN.districts.findIndex((d) => id.test(d.id)),
      ),
    works = row(/work|cargo|industr/i),
    living = row(/market|prom|public/i),
    rowOf = (zone: string) =>
      zone === "outside"
        ? STATION_PAINT_SET_ROW
        : input.rooms.find(({ id }) => id === zone)!.works
          ? works
          : living,
    // The same paint, seen through: a wall between the camera and the player.
    ghost = materials.solid.clone("ship-structure:see-through") as PBRMaterial,
    pane = new PBRMaterial("ship-structure:pane", scene);
  ghost.alpha = 0.26;
  ghost.transparencyMode = 2;
  pane.albedoColor = new Color3(...colours.pane.colour);
  pane.emissiveColor = new Color3(...colours.pane.shine);
  pane.metallic = 0;
  pane.roughness = 0.08;
  pane.alpha = colours.pane.alpha;
  pane.transparencyMode = 2;
  pane.backFaceCulling = false;
  const own: Mesh[] = [],
    counts: Record<string, number> = { layers: built.layers.length },
    glow = createStationGlow(scene, root, () => true);
  const hits = (params.get("hits") ?? "")
    .split(";")
    .filter(Boolean)
    .map((h) => h.split(",").map(Number))
    .map(([x, y, z, r]) => craterCells([x! * 16, y! * 16, z! * 16], r! * 16));
  /** Room walls between the player and the camera. */
  function between([x, y]: [number, number], [tx, ty]: [number, number]) {
    const names = new Set<string>();
    for (const [name, { a, b }] of built.runs) {
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        across = tx * dy - ty * dx;
      for (const side of [-0.7, 0, 0.7]) {
        const [qx, qy] = [x - ty * side, y + tx * side],
          t = ((a[0] - qx) * dy - (a[1] - qy) * dx) / across,
          u = ((a[0] - qx) * ty - (a[1] - qy) * tx) / across;
        if (
          Math.abs(across) > 0.05 &&
          t > 0 &&
          t < 2.2 &&
          u > -0.05 &&
          u < 1.05
        )
          names.add(name);
      }
    }
    return names;
  }
  function build(player: [number, number], toCamera: [number, number]) {
    for (const mesh of own.splice(0)) mesh.dispose();
    if (!proposal) return;
    const seeThrough =
        view === "deck" ? between(player, toCamera) : new Set<string>(),
      parts = new Map<
        string,
        {
          geometry: StationGeometry;
          sink: StationSink;
          kind: string;
          zone: string;
        }
      >();
    const sinkOf = (layer: StructureLayer) => {
      const kind =
          layer.role === "glass" && view === "deck"
            ? "pane"
            : layer.run && seeThrough.has(layer.run)
              ? "ghost"
              : "solid",
        key = `${kind}:${kind === "pane" ? "" : layer.zone}`;
      let part = parts.get(key);
      if (!part) {
        const geometry = createStationGeometry(rowOf(layer.zone));
        part = {
          geometry,
          sink: geometry.at(oy, -ox, 0, Math.PI / 2),
          kind,
          zone: layer.zone,
        };
        parts.set(key, part);
      }
      return part.sink;
    };
    drawLayers(painted, sinkOf, hits);
    const cards: Float32Array[] = [];
    for (const [key, { geometry, kind, zone }] of parts) {
      const lights = built.lamps
          .filter((lamp) => lamp.zone === zone)
          .map(({ at: [x, y, z], watts, slot }) => ({
            at: [oy - y, z, -(x - ox)] as [number, number, number],
            watts,
            color: materials.lampColor(slot, rowOf(zone)),
          })),
        room = input.rooms.find(({ id }) => id === zone);
      if (room) {
        const [x0, y0, x1, y1] = room.rect,
          nx = Math.max(1, Math.round((x1 - x0) / 4)),
          ny = Math.max(1, Math.round((y1 - y0) / 4));
        for (let i = 0; i < nx; i++)
          for (let j = 0; j < ny; j++)
            lights.push({
              at: [
                oy - (y0 + ((j + 0.5) / ny) * (y1 - y0)),
                2.4,
                -(x0 + ((i + 0.5) / nx) * (x1 - x0) - ox),
              ],
              watts: 13,
              color: [1, 0.97, 0.93],
            });
      }
      geometry.light(lights, room ? 0.55 : 0.95, !!room);
      if (kind === "solid")
        cards.push(stationGlowCards(geometry.glows, materials.lampColor, 0));
      const mesh = geometry.build(`proposal:${key}`, scene);
      if (!mesh) continue;
      mesh.parent = root;
      mesh.material =
        kind === "pane" ? pane : kind === "ghost" ? ghost : materials.solid;
      counts[key] = mesh.getTotalIndices() / 3;
      own.push(mesh);
    }
    glow.set(cards);
    glow.sync();
  }
  async function look({
    x,
    y,
    orbit = 0,
    zoom = 7,
    height = 0.9,
    beta = RPG_BETA,
    player = [x, y] as [number, number],
  }: {
    x: number;
    y: number;
    orbit?: number;
    zoom?: number;
    height?: number;
    beta?: number;
    player?: [number, number];
  }) {
    // Orbit 0 looks to the bow; 90 looks to port.
    const a = (orbit * Math.PI) / 180;
    engine.stopRenderLoop();
    build(player, [-Math.cos(a), -Math.sin(a)]);
    camera.alpha = Math.PI / 2 - a;
    camera.beta = beta;
    camera.radius = zoom / Math.tan(camera.fov / 2);
    camera.minZ = 0.2;
    camera.maxZ = 2000;
    camera.target.set(oy - y, height, -(x - ox));
    await scene.whenReadyAsync();
    scene.render();
    const active = scene.getActiveMeshes(),
      seen: Record<string, [number, number]> = {};
    let triangles = 0,
      draws = 0;
    for (let i = 0; i < active.length; i++) {
      const m = active.data[i] as Mesh,
        n = (m.getTotalIndices() / 3) * Math.max(1, m.thinInstanceCount || 1),
        key = own.includes(m)
          ? "proposal"
          : m.name.startsWith("station-glow")
            ? "glow"
            : "ship";
      if (!(m.layerMask & camera.layerMask)) continue;
      draws++;
      triangles += n;
      const s = (seen[key] ??= [0, 0]);
      s[0]++;
      s[1] += n;
    }
    return { draws, triangles, seen, counts };
  }
  Object.assign(window, {
    __kit: { look, scene, engine, names, shown, own },
    __kitReady: true,
  });
})().catch((e: unknown) => console.error(e));
addEventListener("resize", () => engine.resize());
