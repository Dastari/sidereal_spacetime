/**
 * Review only: many models on one sheet, each in its own cell, in the light and
 * with the materials of the game. No server.
 *   window.__sheet.draw([{ from: "station", id: "bench.2" }], { columns: 6 })
 */
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF";
import { cabinPaint } from "@sidereal/content/cabin-paint";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { itemModel, wornModel } from "@sidereal/content/item-models";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import {
  batchMesh,
  conveyorMaterials,
  loadPieceShapes,
} from "../../packages/render/src/conveyor/assets";
import { loadFlightlinePart } from "../../packages/render/src/crew/crew-flightline";
import { createEmptyTubes } from "../../packages/render/src/loaded-tubes";
import { studyMaterials } from "../../packages/render/src/crew/crew-study-materials";
import { loadWornItem } from "../../packages/render/src/crew/worn-item-view";
import {
  dressPiece,
  finishFreight,
} from "../../packages/render/src/freight-paint";
import { placeItemModel } from "../../packages/render/src/item-model-view";
import {
  fleetBytes,
  fleetMaterialChannel,
  fleetPieces,
} from "../../packages/render/src/prefab-ship/fleet-components";
import { repaintPlasmaLamp } from "../../packages/render/src/prefab-ship/gun-lamps";
import cabinPins from "../../packages/render/src/prefab-ship/cabin-kit.json";

import {
  isShipKitSlot,
  roleSlotMaterial,
  solarCellMaterial,
  slotOfMaterialName,
} from "../../packages/render/src/prefab-ship/materials";
import { stationFurnishKit } from "../../packages/render/src/station-furnish/game-furnish";
import { stationFurnishPaintSets } from "../../packages/render/src/station-furnish/furnish";
import { stationKit } from "../../packages/render/src/station-kit/game-kit";
import { createStationGeometry } from "../../packages/render/src/station/geometry";
import {
  createStationMaterials,
  stationPaletteRow,
} from "../../packages/render/src/station/materials";

export interface Entry {
  /** Which part of the game draws it. */
  from:
    | "station"
    | "ship"
    | "fleet"
    | "glb"
    | "item"
    | "worn"
    | "part"
    | "belt"
    | "freight";
  id: string;
  /** Path under /assets for ship, glb and freight; for fleet only to show another model. */
  file?: string;
  /** Only the meshes with this name, up to a colon, or this pattern. */
  node?: string;
  /** Ship pieces: "hull", "floor" or "wall" choose the colours of the game. */
  role?: string;
  theme?: ShipThemeId;
  faction?: string;
  far?: boolean;
  /** A launcher that is not full: its loaded tubes, the first in the lowest bit. */
  tubes?: number;
  /** Text under the picture instead of the id. */
  label?: string;
  /** Degrees; the default looks at the front from the right. */
  orbit?: number;
  /** Degrees from straight above; the default is the camera of the game. */
  beta?: number;
}
interface Options {
  columns?: number;
  width?: number;
  height?: number;
  title?: string;
  /** Every cell shows this many metres from top to bottom, so that all things
   * stand at their true size to each other. */
  metres?: number;
}
export interface Measure {
  id: string;
  triangles: number;
  /** Length, depth and height in metres. */
  size: [number, number, number];
  low: number;
  error?: string;
}
const engine = new Engine(
    document.getElementById("view") as HTMLCanvasElement,
    true,
    { preserveDrawingBuffer: true },
  ),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.035, 0.045, 0.062, 1);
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
  "sheet",
  0,
  RPG_BETA,
  5,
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

const row = stationPaletteRow(KEYSTONE_PLAN, KEYSTONE_PLAN.rooms[0]!.district);
const stationMaterials = new Map<
  string,
  ReturnType<typeof createStationMaterials>
>();
const belts = conveyorMaterials(scene);
/** One piece, or one set of pieces, out of a file that holds many. The shipyard keeps thousands of
 * pieces in one file; loading them all would draw them on top of each other. */
async function onePiece(file: string, name: string) {
  const answer = await fetch(`/assets/${file}`);
  if (!answer.ok) throw Error(`${file}: ${answer.status}`);
  const bytes = new Uint8Array(await answer.arrayBuffer()),
    from = 20 + new DataView(bytes.buffer).getUint32(12, true),
    doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, from)));
  const roots = (doc.scenes[doc.scene ?? 0].nodes as number[]).filter((i) =>
    name.endsWith("*")
      ? doc.nodes[i].name.startsWith(name.slice(0, -1))
      : doc.nodes[i].name === name,
  );
  // "bow.arc3.deck.s0.a0.*" puts all pieces of one nose together.
  if (!roots.length || (roots.length > 1 && !name.endsWith("*")))
    throw Error(`${name}: ${roots.length} in ${file}`);
  doc.scenes[doc.scene ?? 0].nodes = roots;
  let text = JSON.stringify(doc);
  text += " ".repeat((4 - (new TextEncoder().encode(text).length % 4)) % 4);
  const json = new TextEncoder().encode(text),
    out = new Uint8Array(20 + json.length + bytes.length - from),
    head = new DataView(out.buffer);
  out.set(bytes.subarray(0, 20));
  head.setUint32(8, out.length, true);
  head.setUint32(12, json.length, true);
  out.set(json, 20);
  out.set(bytes.subarray(from), 20 + json.length);
  return out;
}
/** Everything of one entry hangs under the node that comes back. */
async function place(entry: Entry): Promise<TransformNode> {
  const root = new TransformNode(entry.id, scene);
  const adopt = (asset: AssetContainer) => {
    asset.addAllToScene();
    for (const group of asset.animationGroups) group.stop();
    for (const node of asset.rootNodes) node.parent = root;
    return asset;
  };
  const load = async () =>
    entry.from === "ship" && entry.node
      ? LoadAssetContainerAsync(
          await onePiece(entry.file!, entry.node),
          scene,
          {
            pluginExtension: ".glb",
          },
        )
      : LoadAssetContainerAsync(`/assets/${entry.file}`, scene);
  if (entry.from === "station") {
    const faction = entry.faction ?? "federation";
    if (!stationMaterials.has(faction))
      stationMaterials.set(
        faction,
        createStationMaterials(
          scene,
          KEYSTONE_PLAN,
          stationFurnishPaintSets(),
          faction,
        ),
      );
    const own = stationMaterials.get(faction)!,
      kits = [await stationKit(), await stationFurnishKit()],
      kit = kits.find((one) => one.piece(entry.id));
    if (!kit) throw Error("no such piece");
    for (const clear of [false, true]) {
      const geometry = createStationGeometry(row);
      for (const layer of clear
        ? (["clear"] as const)
        : (["solid", "signal", "glow"] as const))
        kit.stamp(geometry.at(0, 0), entry.id, 0, 0, 0, 0, {
          lod: entry.far ? 1 : 0,
          layer,
        });
      if (!clear && !entry.far)
        for (const [moving, part] of Object.entries(
          kit.piece(entry.id)!.moving,
        ))
          kit.stamp(geometry.at(0, 0), entry.id, ...part!.pivot, 0, { moving });
      const mesh = geometry.build(entry.id, scene);
      if (!mesh) continue;
      mesh.parent = root;
      mesh.material = clear ? own.clear : own.solid;
    }
  } else if (entry.from === "ship" || entry.from === "fleet") {
    // The newer parts of ships are packed models with a checksum for a name.
    const pin = [...fleetPieces, ...cabinPins.pieces].find(
      ({ id }) => id === entry.id,
    );
    const asset = adopt(
      entry.from === "ship"
        ? await load()
        : entry.file
          ? await load()
          : await LoadAssetContainerAsync(
              await fleetBytes(pin!.sha256, pin!.bytes),
              scene,
              { pluginExtension: ".glb" },
            ),
    );
    const theme = entry.theme ?? "federation",
      role = entry.role ?? "hull";
    for (const mesh of asset.meshes) {
      // Lamps with a colour of their own keep it: water, white and warning lights.
      if (/@low-cab-(?!mid|dim)/.test(mesh.material?.name ?? "")) continue;
      const name = mesh.material?.name.split(/[@~]/)[0];
      const cell =
        entry.from === "fleet" && solarCellMaterial(scene, entry.id, name);
      if (cell) {
        mesh.material = cell;
        continue;
      }
      const slot = slotOfMaterialName(
        entry.from === "fleet" ? fleetMaterialChannel(name) : name,
      );
      if (slot && isShipKitSlot(slot))
        mesh.material = roleSlotMaterial(scene, theme, slot, role);
      // Ship furniture names a colour of the faction and a shade of it.
      const paint = name && cabinPaint({ id: theme }, name);
      if (paint && mesh.material instanceof PBRMaterial)
        mesh.material.albedoColor.fromArray(paint);
      if (mesh.material instanceof PBRMaterial)
        repaintPlasmaLamp(entry.id, mesh.material, theme);
    }
  } else if (entry.from === "glb") {
    const wanted = entry.node && new RegExp(`^(?:${entry.node})(?::|$)`);
    for (const mesh of adopt(await load()).meshes)
      if (wanted && mesh.getTotalVertices() && !wanted.test(mesh.name))
        mesh.setEnabled(false);
  } else if (entry.from === "freight") {
    for (const mesh of adopt(await load()).meshes)
      if (mesh instanceof Mesh && mesh.getTotalVertices()) {
        finishFreight(mesh);
        dressPiece(mesh, entry.id);
      }
  } else if (entry.from === "belt") {
    const shapes = await loadPieceShapes(
      scene,
      (path) => `/assets/factory/${path}`,
      entry.faction ?? "federation",
    );
    for (const { kind, data } of shapes.get(entry.id) ?? []) {
      const material = kind.startsWith("belt")
        ? belts.still
        : kind === "lamp" || kind === "metal"
          ? belts[kind]
          : belts.plastic;
      const mesh = new Mesh(entry.id, scene);
      data.applyToMesh(mesh);
      mesh.sideOrientation = 1;
      mesh.material = material;
      mesh.parent = root;
    }
    void batchMesh;
  } else if (entry.from === "part") {
    // A crew part nobody wears, in the colours of a new character.
    const part = CREW_STUDY.parts[entry.id]!,
      files = part.files as Record<string, { file: string }>,
      { file } =
        files["male#full"] ?? files["all#full"] ?? Object.values(files)[0]!;
    const asset = await loadFlightlinePart(scene, file);
    studyMaterials(asset.materials, {}, part.families);
    adopt(asset);
  } else {
    const definition = INVENTORY_DEFINITIONS.find(({ id }) => id === entry.id);
    if (!definition) throw Error("no such item");
    if (entry.from === "worn") {
      const worn = wornModel(definition);
      if (!worn) throw Error("not worn");
      (await loadWornItem(scene, definition, worn)).root.parent = root;
    } else {
      const model = itemModel(definition);
      if (!model) throw Error("no model");
      const asset = await LoadAssetContainerAsync(
        entry.far ? model.far : model.near,
        scene,
        { pluginExtension: ".glb" },
      );
      placeItemModel(scene, asset, model, definition.crewItemId).parent = root;
    }
  }
  return root;
}

const emptyTubes = createEmptyTubes(scene);
const sheet = document.createElement("canvas"),
  paper = sheet.getContext("2d")!;
async function draw(entries: Entry[], options: Options = {}) {
  const { columns = 6, width = 256, height = 224, title, metres } = options;
  const text = 40,
    top = title ? 40 : 0,
    rows = Math.ceil(entries.length / columns);
  sheet.width = columns * width;
  sheet.height = top + rows * (height + text);
  paper.fillStyle = "#05070b";
  paper.fillRect(0, 0, sheet.width, sheet.height);
  if (title) {
    paper.fillStyle = "#ffffff";
    paper.font = "600 22px sans-serif";
    paper.fillText(title, 12, 28);
  }
  engine.setSize(width, height);
  const measures: Measure[] = [];
  for (const [i, entry] of entries.entries()) {
    const x = (i % columns) * width,
      y = top + Math.floor(i / columns) * (height + text);
    const measure: Measure = {
      id: entry.id,
      triangles: 0,
      size: [0, 0, 0],
      low: 0,
    };
    let root: TransformNode | undefined;
    let metre = 0;
    try {
      root = await place(entry);
      let min = new Vector3(Infinity, Infinity, Infinity),
        max = min.negate();
      for (const mesh of root.getChildMeshes()) {
        if (!mesh.getTotalVertices() || !mesh.isEnabled()) continue;
        measure.triangles += mesh.getTotalIndices() / 3;
        mesh.computeWorldMatrix(true);
        mesh.refreshBoundingInfo({ applySkeleton: true });
        const box = mesh.getBoundingInfo().boundingBox;
        min = Vector3.Minimize(min, box.minimumWorld);
        max = Vector3.Maximize(max, box.maximumWorld);
      }
      const span = max.subtract(min);
      if (!Number.isFinite(span.x)) throw Error("nothing to draw");
      measure.size = [span.x, span.z, span.y].map(
        (n) => Math.round(n * 1000) / 1000,
      ) as Measure["size"];
      measure.low = Math.round(min.y * 1000) / 1000;
      camera.target.copyFrom(min.add(max).scale(0.5));
      camera.alpha = Math.PI / 2 - ((entry.orbit ?? 30) * Math.PI) / 180;
      camera.beta =
        entry.beta === undefined ? RPG_BETA : (entry.beta * Math.PI) / 180;
      camera.radius = (span.length() / 2 / Math.sin(camera.fov / 2)) * 0.86;
      if (metres) camera.radius = metres / (2 * Math.tan(camera.fov / 2));
      camera.minZ = camera.radius * 0.02;
      camera.maxZ = camera.radius * 5;
      metre = height / (2 * camera.radius * Math.tan(camera.fov / 2));
      emptyTubes.begin();
      if (entry.tubes !== undefined)
        emptyTubes.add(
          entry.id.replace(/^module\./, ""),
          entry.tubes,
          root.computeWorldMatrix(true),
        );
      emptyTubes.end();
      await scene.whenReadyAsync();
      scene.render();
      paper.drawImage(engine.getRenderingCanvas()!, x, y, width, height);
      if (metres) {
        // A crew member's height, for the eye.
        paper.fillStyle = "#33d17a";
        paper.fillRect(x + 4, y + height - 8 - 1.55 * metre, 3, 1.55 * metre);
      }
    } catch (error) {
      measure.error = String(error);
      paper.fillStyle = "#5a1620";
      paper.fillRect(x, y, width, height);
    }
    root?.dispose(false, false);
    measures.push(measure);
    paper.fillStyle = "#ffffff";
    paper.font = "600 14px sans-serif";
    paper.fillText(
      `${i + 1}  ${entry.label ?? entry.id}`,
      x + 8,
      y + height + 16,
      width - 14,
    );
    paper.fillStyle = "#a9b8cc";
    paper.font = "12px sans-serif";
    paper.fillText(
      measure.error ??
        `${measure.size.map((n) => n.toFixed(2)).join(" × ")} m · ${measure.triangles} tri`,
      x + 8,
      y + height + 32,
      width - 14,
    );
    // One metre, or a tenth of one for small things.
    const step = metre > width * 0.6 ? 0.1 : 1;
    if (metre) {
      paper.fillStyle = step === 1 ? "#33d17a" : "#e5a50a";
      paper.fillRect(x + 8, y + height - 7, metre * step, 3);
    }
    paper.strokeStyle = "#1b2534";
    paper.strokeRect(x + 0.5, y + 0.5, width - 1, height + text - 1);
  }
  return { measures, png: sheet.toDataURL("image/png") };
}
engine.runRenderLoop(() => {});
Object.assign(window, { __sheet: { draw, scene, engine }, __sheetReady: true });
