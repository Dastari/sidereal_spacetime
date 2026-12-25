/** Builder drones (#986) in the light of the game: standing beside the five combat drones, a person and a
 * ship, or working. `?ship=fed.m.wayfarer-plan` puts a ship there, `&roof=drone-bay.md@10,-1` a part on its
 * roof and `&shipParts=old` shows the parts of before. The capture script calls `review`. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import {
  characterEquipmentFromInventory,
  INVENTORY_DEFINITIONS,
} from "@sidereal/content/inventory";
import { itemModel } from "@sidereal/content/item-models";
import { BASTION_REPAIR_FIT, prefabById } from "@sidereal/content/prefabs";
import { top } from "@sidereal/content/prefabs/builders";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";
import { createVoxelCrewOutfit } from "../../packages/render/src/crew/voxel-crew-outfit";
import { studyMaterials } from "../../packages/render/src/crew/crew-study-materials";
import { loadPrefabShipPresentation } from "../../packages/render/src/prefab-ship-presentation";
import { configureShipGlass } from "../../packages/render/src/prefab-ship/ship-glass";
import { configureShipBatches } from "../../packages/render/src/prefab-ship/ship-palette";
import { configureStructuralDetail } from "../../packages/render/src/prefab-ship/structural-detail";
import { configureShipStructure } from "../../packages/render/src/structure/switch";
import { publishedShipAccessBytes } from "../../packages/render/src/prefab-ship/wayfarer-access-assets";
import { droneModelUrl } from "../../packages/render/src/station-drones/scene";
import {
  createStationDrones,
  type StationDronesOptions,
} from "../../packages/render/src/station-drones/view";
import {
  createUtilityDrones,
  type UtilityDrone,
} from "../../packages/render/src/utility-drones";

const params = new URLSearchParams(location.search),
  engine = new Engine(
    document.querySelector<HTMLCanvasElement>("#view")!,
    true,
    { preserveDrawingBuffer: true, stencil: true },
  ),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = Color4.FromHexString(params.get("back") ?? "#0b111cff");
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
configureShipGlass(scene, params);
configureShipBatches(scene, params);
configureStructuralDetail(scene, params);
configureShipStructure(
  scene,
  new URLSearchParams({
    shipStructure: "new",
    ...(params.has("shipParts") && { shipParts: params.get("shipParts")! }),
  }),
);
const camera = new ArcRotateCamera("review", 0, 1, 5, Vector3.Zero(), scene);
camera.fov = 0.5;
camera.minZ = 0.1;
camera.maxZ = 400;
const sky = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
sky.intensity = 0.55;
sky.groundColor = new Color3(0.12, 0.13, 0.16);
const sun = new DirectionalLight("key", new Vector3(-0.45, -1, -0.35), scene);
sun.intensity = 1.3;
cabinLighting(scene, [sky, sun]);
const root = new TransformNode("ship", scene);
if (params.has("floor")) {
  const floor = CreateGround("floor", { width: 60, height: 60 }, scene),
    m = new StandardMaterial("floor", scene);
  m.diffuseColor = new Color3(0.13, 0.15, 0.19);
  m.specularColor = Color3.Black();
  floor.material = m;
}
const drones = createUtilityDrones(scene, root);
const guards = createStationDrones(scene, root, {
  modelUrl: droneModelUrl as StationDronesOptions["modelUrl"],
});
let seconds = 0;
let arena: Parameters<typeof guards.update>[0] = [];
const flames: ReturnType<typeof CreateBox>[] = [];
const wait = () => new Promise(requestAnimationFrame);

const review = {
  ready: false,
  /** Opens or shuts the hatches of the bay. */
  bay: (_open: boolean): void => undefined,
  box: [] as number[][],
  look(
    [x, y, z]: [number, number, number],
    /** 0 looks north, at the back of a drone that flies north. */
    orbit: number,
    beta: number,
    radius: number,
  ) {
    camera.target.set(x, y, z);
    camera.alpha = Math.PI / 2 - (orbit * Math.PI) / 180;
    camera.beta = beta;
    camera.radius = radius;
  },
  /** Moves on by `dt` in small steps, so that everything arrives, and draws once. */
  step(rows: readonly UtilityDrone[], dt = 1 / 24, steps = 1, far = false) {
    for (let i = 0; i < steps; i++) {
      seconds += dt;
      drones.update(rows, seconds, dt, { far });
      guards.update(arena, seconds * 1000, dt, { floorM: 0 });
    }
    // A plain mark where a torch burns: the light itself is another piece of work.
    const seams = drones.seams();
    seams.forEach((s, i) => {
      flames[i] ??= CreateBox("flame", { size: 0.035 }, scene);
      flames[i]!.parent = root;
      const m = (flames[i]!.material ??= new StandardMaterial(
        "flame",
        scene,
      )) as StandardMaterial;
      m.emissiveColor = new Color3(0.8, 1, 1);
      m.disableLighting = true;
      flames[i]!.position.copyFrom(s.at).addInPlace(s.along.scale(0.02));
    });
    flames.forEach((f, i) => f.setEnabled(i < seams.length));
    scene.render();
    return seams.length;
  },
  async load(rows: readonly UtilityDrone[]) {
    for (let i = 0; i < 40; i++) {
      drones.update(rows, seconds, 0.016);
      guards.update(arena, seconds * 1000, 0.016, { floorM: 0 });
      await wait();
      await new Promise((r) => setTimeout(r, 60));
    }
    await scene.whenReadyAsync();
  },
  /** The five combat drones in a row from x, 1.6 m apart. */
  guards(x: number, z: number) {
    arena = ["scout", "trooper", "shield", "sniper", "brute"].map(
      (droneType, i) => ({
        id: droneType,
        droneType,
        x: x + i * 1.9,
        y: -z,
        yaw: Math.PI,
        aim: Math.PI,
        ducked: false,
        intent: "calm",
        health: 1,
        maxHealth: 1,
        guard: 1,
        shotSequence: 0,
        hitSequence: 0,
        raysJson: "[]",
      }),
    );
  },
  /** The model that builds ships today, hovering at the same height. */
  async old(x: number, y: number, z: number, turn = Math.PI) {
    const model = itemModel({ id: "drone", crewItemId: "drone" })!,
      file = await LoadAssetContainerAsync(model.near, scene);
    studyMaterials(file.materials, undefined, model.item?.families);
    file.addAllToScene();
    const at = new TransformNode("old", scene);
    at.position.set(x, y - 0.25, z);
    at.rotation.y = turn;
    for (const n of file.rootNodes) n.parent = at;
    for (const n of at.getChildTransformNodes(false))
      if (n.name.endsWith("part.dock")) n.setEnabled(false);
  },
  async person(x: number, y: number, z: number, turn = 0) {
    const feet = new TransformNode("person", scene),
      crew = await createVoxelCrewVisual(scene, feet),
      outfit = createVoxelCrewOutfit(scene, crew),
      look = {
        equippedComponents: characterEquipmentFromInventory(
          INVENTORY_DEFINITIONS.filter(({ id }) =>
            params.get("wears")?.split(",").includes(id),
          ).map(({ id, equipSlot }) => ({
            definitionId: id,
            equipmentSlot: equipSlot!,
          })),
        ),
      };
    crew.customize(look);
    outfit.apply(look);
    feet.position.set(x, y, z);
    feet.rotation.y = turn;
  },
  /** A plain solid to work on: a pile of sheets, a wall. Size 0 takes it away. */
  solid(
    name: string,
    at: [number, number, number],
    [width, height, depth]: [number, number, number],
    colour = "#8b95a8",
  ) {
    scene.getMeshByName(name)?.dispose(false, true);
    if (!width) return;
    const box = CreateBox(name, { width, height, depth }, scene),
      m = new StandardMaterial(name, scene);
    box.position.set(...at);
    m.diffuseColor = Color3.FromHexString(colour);
    m.specularColor = new Color3(0.1, 0.1, 0.1);
    box.material = m;
  },
  /** What the drones cost in this picture. */
  cost() {
    let draws = 0,
      triangles = 0;
    for (const m of scene.meshes)
      if (m.isEnabled() && m.name.startsWith("builder-drone")) {
        draws++;
        triangles +=
          (m.getTotalIndices() / 3) *
          (m as unknown as { thinInstanceCount: number }).thinInstanceCount;
      }
    return { draws, triangles };
  },
};
Object.assign(window, { review });
void (async () => {
  const ship = params.get("ship");
  if (ship) {
    const plan =
        ship === "bastion-repair" ? BASTION_REPAIR_FIT : prefabById(ship)!,
      roof = params.get("roof")?.match(/^(.+)@(-?\d+),(-?\d+)$/),
      doc = roof
        ? {
            ...plan,
            mounts: [
              ...plan.mounts,
              top("repair", roof[1]!, [Number(roof[2]), Number(roof[3])]),
            ],
          }
        : plan,
      catalog = defaultPrefabComponentCatalog();
    const shown = await loadPrefabShipPresentation(
      scene,
      root,
      JSON.stringify({
        prefab: { document: doc, catalog: catalog.revision },
      }),
      undefined,
      undefined,
      publishedShipAccessBytes,
      params.has("deck"),
    );
    Object.assign(window, { shown });
    review.bay = (open) =>
      shown.activeMounts?.(new Set(open ? ["mount:repair"] : []));
    const { min, max } = root.getHierarchyBoundingVectors();
    review.box = [min.asArray(), max.asArray()];
  }
  review.ready = true;
})();
