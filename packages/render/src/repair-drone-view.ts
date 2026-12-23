import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { itemModel } from "@sidereal/content/item-models";
import { studyMaterials } from "./crew/crew-study-materials";

const DRONE = itemModel({ id: "drone", crewItemId: "drone" })!;

type Bay = { shipId: string; deviceId: string; dronesJson: string };
type Flight = {
  slot: number;
  phase: string;
  position: [number, number, number];
  workMs: number;
};

// Decode only when the filtered view changes. A just-docked drone disappears
// immediately, with no client extrapolation of repairs or material balances.
export function createRepairDroneView(scene: Scene, parent: TransformNode) {
  const rows = new Map<
    string,
    { source: string; flights: Flight[]; stamp: number }
  >();
  const models = new Map<
    string,
    {
      root: TransformNode;
      arc: TransformNode;
      clips: AnimationGroup[];
      workMs: number;
      lastWork: number;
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
    const root = new TransformNode("repair-drone:" + key, scene);
    root.parent = parent;
    root.position.set(x, z, -y);
    const visual = new TransformNode("drone-body", scene);
    visual.parent = root;
    visual.position.y = -0.25;
    const copy = asset!.instantiateModelsToScene(
      (name) => key + "-" + name,
      false,
      { doNotInstantiate: true },
    );
    for (const node of copy.rootNodes) node.parent = visual;
    // In flight the launch stem stays behind and the fans turn.
    for (const node of visual.getChildTransformNodes(false))
      if (node.name.endsWith("part.dock")) node.setEnabled(false);
    for (const spin of copy.animationGroups)
      if (spin.name.endsWith("idle")) spin.start(true);
    if (!light) {
      light = new StandardMaterial("welding-arc", scene);
      light.disableLighting = true;
      light.emissiveColor = new Color3(0.34, 1.7, 2.6);
    }
    const arc = MeshBuilder.CreateCylinder(
      "repair-arc",
      {
        diameterTop: 0.022,
        diameterBottom: 0.08,
        height: 0.65,
        tessellation: 6,
      },
      scene,
    );
    arc.position.y = -0.325;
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
      workMs: 0,
      lastWork: -Infinity,
      stamp,
    };
    models.set(key, model);
    return model;
  }
  return {
    update(
      bays: readonly Bay[] | undefined,
      shipId: string | undefined,
      dt: number,
      now: number,
    ) {
      if (!bays?.length && !rows.size) return false;
      stamp++;
      const previous = models.size;
      for (const bay of bays ?? []) {
        if (bay.shipId !== shipId) continue;
        let row = rows.get(bay.deviceId);
        if (row?.source !== bay.dronesJson) {
          row = {
            source: bay.dronesJson,
            flights: JSON.parse(bay.dronesJson),
            stamp,
          };
          rows.set(bay.deviceId, row);
        }
        row.stamp = stamp;
        for (const flight of row.flights) {
          if (flight.phase === "docked") continue;
          if (!requested) request();
          if (!asset) continue;
          const key = bay.deviceId + "/" + flight.slot;
          const [x, y, z] = flight.position;
          const model = models.get(key) ?? spawn(key, x, y, z);
          model.stamp = stamp;
          const p = model.root.position;
          const dx = x - p.x,
            dz = -y - p.z,
            k = 1 - Math.exp(-28 * dt);
          if (Math.hypot(dx, dz) > 0.025)
            model.root.rotation.y = Math.atan2(dx, dz);
          p.x += k * dx;
          p.z += k * dz;
          p.y += k * (z - p.y);
          if (flight.workMs > model.workMs) model.lastWork = now;
          model.workMs = flight.workMs;
          model.arc.setEnabled(
            flight.phase === "welding" && now - model.lastWork < 160,
          );
        }
      }
      for (const [id, r] of rows) if (r.stamp !== stamp) rows.delete(id);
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
      rows.clear();
      light?.dispose();
      asset?.dispose();
    },
  };
}
