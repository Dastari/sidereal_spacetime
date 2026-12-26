import { setPbrLightBudget, GAME_PBR_LIGHT_LIMIT } from "../pbr-light-budget";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF";
import {
  CREW_ITEM_CATALOG,
  crewItem,
  crewItemActionPlan,
  crewItemFx,
  crewItemMaterials,
  sampleCrewItemFx,
  toEquipmentPoseItem,
  type CrewItemAction,
  type CrewItemDefinition,
  type CrewItemSlot,
  type CrewItemSocketName,
} from "@sidereal/content/crew-items";
import { setMeshRole } from "../mesh-roles";
import { bindPoseEquipment } from "./pose-anchors";
import { crewStudyItem, crewStudyUrl } from "@sidereal/content/crew-study";
import {
  GUN_LAMP_URL,
  gunLampGlass,
  gunLampPlace,
} from "@sidereal/content/gun-lamp-model";
import { silencerModel } from "@sidereal/content/item-models";
import { readGunLook } from "@sidereal/content/gun-looks";
import { attachGunLamp, attachSilencer } from "./silencer";
import { handheldPalette, styleHandheld } from "./handheld-style";
import { paintGunPattern } from "./gun-pattern";
import { studyMaterials } from "../crew/crew-study-materials";

/** Socket.hand.R item rotation: convert the catalog's Blender axes to glTF (x, z, -y). */
export function crewItemHandSocketRotation(): Quaternion {
  const [w, x, y, z] = CREW_ITEM_CATALOG.handSocketRotationWXYZ;
  return new Quaternion(x, z, -y, w).normalize();
}

export interface VoxelItemVisualOptions {
  /** Exact in-memory asset for tests/review. */
  source?: ArrayBufferView;
  lod?: "lod0" | "lod1";
  /** Optional local rotation of the item root under `parent` (e.g. a socket whose axes differ). */
  localRotation?: Quaternion;
}

/**
 * Load an item's model under a socket or placement node: its root, sockets, moving parts and
 * colours. PRESENTATION ONLY: firing/reload/use clips play for already accepted events or previews.
 */
export async function createVoxelItemVisual(
  scene: Scene,
  parent: TransformNode,
  itemId: string,
  options: VoxelItemVisualOptions = {},
) {
  const item = crewItem(itemId);
  const studyItem = crewStudyItem(item);
  if (!studyItem) throw new Error(`No model for ${item.id}`);
  const lod = options.lod ?? "lod0",
    fitted = readGunLook(item.look).silenced
      ? silencerModel(item.id)
      : undefined,
    // Too small to be seen on the coarse model, and none where the caller brings the file.
    lampAt = lod === "lod0" && !options.source ? gunLampPlace(item) : undefined;
  const [container, silencer, lamp] = await Promise.all([
    SceneLoader.LoadAssetContainerAsync(
      "",
      options.source ?? crewStudyUrl(studyItem.files[lod].file),
      scene,
      undefined,
      ".glb",
    ),
    fitted
      ? SceneLoader.LoadAssetContainerAsync(
          "",
          lod === "lod0" ? fitted.near : fitted.far,
          scene,
          undefined,
          ".glb",
        )
      : undefined,
    lampAt &&
      SceneLoader.LoadAssetContainerAsync(
        "",
        GUN_LAMP_URL,
        scene,
        undefined,
        ".glb",
      ),
  ]);
  const materials = [container, silencer, lamp].flatMap(
    (file) => file?.materials ?? [],
  );
  for (const material of materials)
    if (material instanceof PBRMaterial)
      setPbrLightBudget(material, GAME_PBR_LIGHT_LIMIT);
  const registry = studyMaterials(
    materials,
    // A silencer and a lamp wear the colours of the gun.
    handheldPalette(item, item.look ? studyItem.palette : undefined),
    studyItem.families,
  );
  const root = new TransformNode(`crew-item-placement:${item.id}`, scene);
  root.parent = parent;
  if (options.localRotation)
    root.rotationQuaternion = options.localRotation.clone();
  container.addAllToScene();
  styleHandheld(container, item);
  paintGunPattern(item, container.meshes);
  for (const mesh of container.meshes) setMeshRole(mesh, "equipment");
  // An item under a crew glTF socket already inherits the crew handedness conversion.
  for (const node of container.rootNodes)
    if (node instanceof TransformNode && node.name === "__root__") {
      node.position.setAll(0);
      node.scaling.setAll(1);
      node.rotationQuaternion = Quaternion.Identity();
    }
  for (const node of container.rootNodes) node.parent = root;
  // Shots leave from its tip.
  const tip = silencer && attachSilencer(container, silencer);
  if (lamp && lampAt) attachGunLamp(container, lamp, lampAt);
  const imported = container.rootNodes[0];
  // Some compact props use one hand for carry and two for close poses.
  // The active study clip's supportIK windows own contact, including release.
  const supportTarget =
    container.transformNodes.find((node) => node.name === "socket.support") ??
    null;
  for (const group of container.animationGroups) group.stop();
  const sight = container.animationGroups.find(
    (group) => group.name === "deploy_sight",
  );
  let sightAmount = 0;
  let sightTarget = 0;
  if (sight) {
    sight.start(false, 0);
    sight.pause();
    sight.goToFrame(sight.from);
  }
  const sightObserver = sight
    ? scene.onBeforeRenderObservable.add(() => {
        if (sightAmount === sightTarget || !root.isEnabled()) return;
        const step =
          Math.min(0.1, scene.getEngine().getDeltaTime() / 1000) / 0.25;
        sightAmount +=
          Math.sign(sightTarget - sightAmount) *
          Math.min(Math.abs(sightTarget - sightAmount), step);
        sight.goToFrame(sight.from + (sight.to - sight.from) * sightAmount);
      })
    : undefined;
  const poseItem = item.poseProfile ? toEquipmentPoseItem(item) : undefined;
  let disposed = false;
  const socketWorld = (name: CrewItemSocketName) => {
    const node =
      (name === "muzzle" && tip) ||
      container.transformNodes.find((node) => node.name === `socket.${name}`);
    if (disposed || !node) return undefined;
    const world = node.computeWorldMatrix(true);
    return {
      position: world.getTranslation(),
      direction: Vector3.TransformNormal(
        new Vector3(0, 0, -1),
        world,
      ).normalize(),
    };
  };
  return {
    item,
    root,
    setPalette(palette: Record<string, string>) {
      if (!disposed) registry.setPalette(palette);
    },
    supportTarget,
    setSightDeployed(deployed: boolean) {
      sightTarget = deployed ? 1 : 0;
    },
    poseItem,
    createPoseBinding(poseParent: TransformNode) {
      if (disposed || !(imported instanceof TransformNode) || !poseItem)
        throw new Error(`Crew item ${item.id} has no pose binding`);
      return bindPoseEquipment(root, imported, poseItem, poseParent);
    },
    /** Plays the item-part clip matching an action and reports the character clip / FX to pair with it. */
    play(action: CrewItemAction) {
      const plan = crewItemActionPlan(item, action);
      if (!disposed)
        container.animationGroups
          .find((g) => g.name === action)
          ?.start(action === "idle");
      return plan;
    },
    /** The clip of the item's own parts for an action. */
    partClip: (action: CrewItemAction) =>
      container.animationGroups.find((g) => g.name === action),
    socketWorld,
    getMuzzleWorld: () =>
      socketWorld(item.sockets.muzzle ? "muzzle" : "emitter"),
    /** The glass of the gun's lamp, for guns that have one. It shines along the barrel. */
    getLampWorld() {
      const glass = gunLampGlass(item),
        muzzle = glass && socketWorld("muzzle");
      return muzzle && imported instanceof TransformNode
        ? {
            position: Vector3.TransformCoordinates(
              Vector3.FromArray(glass),
              imported.computeWorldMatrix(true),
            ),
            direction: muzzle.direction,
          }
        : undefined;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (sightObserver) scene.onBeforeRenderObservable.remove(sightObserver);
      silencer?.dispose();
      lamp?.dispose();
      container.dispose();
      root.dispose();
    },
  };
}

/** Presentation FX instance driven by the pure sampler in @sidereal/content crew-items. */
export async function createVoxelItemFx(
  scene: Scene,
  parent: TransformNode,
  fxId: string,
  options: { baseUrl?: string; tint?: Color3; lengthM?: number } = {},
) {
  const fx = crewItemFx(fxId);
  const base = options.baseUrl ?? CREW_ITEM_CATALOG.assetBase;
  const container = await SceneLoader.LoadAssetContainerAsync(
    base,
    fx.file,
    scene,
    undefined,
    ".glb",
  );
  const root = new TransformNode(`crew-item-fx:${fx.id}`, scene);
  root.parent = parent;
  container.addAllToScene();
  for (const node of container.rootNodes) node.parent = root;
  for (const mesh of container.meshes) {
    setMeshRole(mesh, "equipment");
    mesh.isPickable = false;
  }
  const materials = container.materials.filter(
    (m): m is PBRMaterial => m instanceof PBRMaterial,
  );
  const baseAlpha = materials.map((m) => m.alpha);
  const baseIntensity = materials.map((m) => m.emissiveIntensity);
  if (options.tint && fx.tint !== "fixed")
    for (const m of materials)
      if (m.emissiveColor.toLuminance() > 0)
        m.emissiveColor = options.tint.clone();
  let t = 0;
  let disposed = false;
  let lengthScale =
    fx.lengthM && options.lengthM ? options.lengthM / fx.lengthM : 1;
  return {
    fx,
    root,
    /** Advance by dt seconds; returns false once a one-shot effect has finished. */
    update(dt: number) {
      if (disposed) return false;
      t += dt;
      const s = sampleCrewItemFx(fx, t);
      // Authored +Y (Blender forward) is glTF -Z; beams stretch along it to the measured length.
      root.scaling.set(s.scale[0], s.scale[2], s.scale[1] * lengthScale);
      materials.forEach((m, i) => {
        m.alpha = baseAlpha[i] * s.opacity;
        m.emissiveIntensity = baseIntensity[i] * s.emissive;
      });
      return !s.finished;
    },
    setLength(metres: number) {
      if (fx.lengthM) lengthScale = metres / fx.lengthM;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      container.dispose();
      root.dispose();
    },
  };
}
