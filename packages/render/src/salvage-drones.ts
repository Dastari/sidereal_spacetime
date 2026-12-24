import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { itemModel } from "@sidereal/content/item-models";
import { salvageDronePosition } from "@sidereal/sim/salvage-drone";
import { studyMaterials } from "./crew/crew-study-materials";

const DRONE = itemModel({ id: "drone", crewItemId: "drone" })!;

export interface SalvageDroneSceneState {
  salvageId: string;
  shipId: string;
  mountId: string;
  slot: number;
  fromX: number;
  fromY: number;
  targetX: number;
  targetY: number;
  bayX: number;
  bayY: number;
  startMicros: bigint;
  arriveMicros: bigint;
  departMicros: bigint;
  returnMicros: bigint;
}

/**
 * Renders space salvage drones (#1034) using the existing drone model and
 * flight style from `repair-drone-view.ts`. Zero allocations or asset loads
 * while no salvage drone is in flight.
 */
export function createSalvageDroneView(scene: Scene) {
  const models = new Map<
    string,
    {
      root: TransformNode;
      arc: TransformNode;
      clips: AnimationGroup[];
      stamp: number;
    }
  >();
  let asset: AssetContainer | undefined,
    requested = false,
    disposed = false,
    stamp = 0;
  let light: StandardMaterial | undefined;

  function drop(model: { root: TransformNode; clips: AnimationGroup[] }) {
    for (const clip of model.clips) clip.dispose();
    model.root.dispose();
  }

  function request() {
    requested = true;
    void LoadAssetContainerAsync(DRONE.far, scene)
      .then((data) => {
        if (disposed) {
          data.dispose();
          return;
        }
        studyMaterials(data.materials, undefined, DRONE.item?.families);
        asset = data;
      })
      .catch(() => {
        /* A missing optional model must not stop the frame. */
      });
  }

  function spawn(key: string, x: number, y: number, z: number) {
    const root = new TransformNode("salvage-drone:" + key, scene);
    root.position.set(x, z, y);
    const visual = new TransformNode("drone-body", scene);
    visual.parent = root;
    visual.position.y = -0.25;
    const copy = asset!.instantiateModelsToScene(
      (name) => key + "-" + name,
      false,
      { doNotInstantiate: true },
    );
    for (const node of copy.rootNodes) node.parent = visual;
    for (const node of visual.getChildTransformNodes(false))
      if (node.name.endsWith("part.dock")) node.setEnabled(false);
    for (const spin of copy.animationGroups)
      if (spin.name.endsWith("idle")) spin.start(true);
    if (!light) {
      light = new StandardMaterial("salvage-drone-beam", scene);
      light.disableLighting = true;
      light.emissiveColor = new Color3(0.34, 1.7, 2.6);
    }
    const arc = MeshBuilder.CreateCylinder(
      "salvage-drone-arc",
      {
        diameterTop: 0.028,
        diameterBottom: 0.14,
        height: 0.9,
        tessellation: 6,
      },
      scene,
    );
    arc.position.y = -0.45;
    arc.material = light;
    arc.parent = root;
    for (const mesh of root.getChildMeshes()) {
      mesh.isPickable = false;
      mesh.metadata = { ...mesh.metadata, role: "effect" };
    }
    const model = {
      root,
      arc,
      clips: copy.animationGroups,
      stamp,
    };
    models.set(key, model);
    return model;
  }

  return {
    update(
      drones: readonly SalvageDroneSceneState[] | undefined,
      origin: { x: number; y: number },
      dt: number,
      nowMs: number,
    ) {
      if (!drones?.length && !models.size) return false;
      stamp++;
      const previous = models.size;
      const nowMicros = BigInt(Math.round(nowMs)) * 1000n;
      for (const drone of drones ?? []) {
        if (!requested) request();
        if (!asset) continue;
        const pose = salvageDronePosition(
          drone,
          [drone.bayX, drone.bayY],
          nowMicros,
        );
        const rx = pose.x - origin.x;
        const rz = origin.y - pose.y;
        const key = `${drone.shipId}/${drone.mountId}/${drone.slot}/${drone.salvageId}`;
        const model = models.get(key) ?? spawn(key, rx, rz, pose.z);
        model.stamp = stamp;
        const p = model.root.position;
        const dx = rx - p.x,
          dz = rz - p.z,
          k = 1 - Math.exp(-24 * dt);
        if (Math.hypot(dx, dz) > 0.025)
          model.root.rotation.y = Math.atan2(dx, dz);
        p.x += k * dx;
        p.z += k * dz;
        p.y += k * (pose.z - p.y);
        model.arc.setEnabled(pose.phase === "gathering");
      }
      for (const [id, m] of models)
        if (m.stamp !== stamp) {
          drop(m);
          models.delete(id);
        }
      return !!(models.size || previous);
    },
    dispose() {
      disposed = true;
      for (const m of models.values()) drop(m);
      models.clear();
      light?.dispose();
      asset?.dispose();
    },
  };
}
