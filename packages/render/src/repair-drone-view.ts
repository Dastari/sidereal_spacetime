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

type Bay = {
  shipId: string;
  deviceId: string;
  dronesJson: string;
  buildStageJson?: string;
};
type Flight = {
  slot: number;
  phase: string;
  position: [number, number, number];
  workMs: number;
  carryingPiece?: boolean;
  quality?: string;
};
type StagePayload = {
  target: [number, number, number];
  origin: [number, number, number];
  size: [number, number, number];
  progress: number;
  stage: 0 | 1 | 2 | 3;
  kind: string;
  paused: boolean;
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
      cargo: TransformNode;
      clips: AnimationGroup[];
      workMs: number;
      lastWork: number;
      stamp: number;
    }
  >();
  const stages = new Map<
    string,
    {
      root: TransformNode;
      cage: TransformNode;
      fill: TransformNode;
      seam: TransformNode;
      originPad: TransformNode;
      fillBaseY: number;
      height: number;
      stamp: number;
    }
  >();
  let asset: AssetContainer | undefined,
    requested = false,
    disposed = false,
    stamp = 0;
  let light: StandardMaterial | undefined;
  let plateMat: StandardMaterial | undefined;
  let cageMat: StandardMaterial | undefined;
  let pausedMat: StandardMaterial | undefined;
  let fillMat: StandardMaterial | undefined;
  let seamMat: StandardMaterial | undefined;
  function drop(model: { root: TransformNode; clips: AnimationGroup[] }) {
    for (const clip of model.clips) clip.dispose();
    model.root.dispose();
  }
  function dropStage(st: { root: TransformNode }) {
    st.root.dispose();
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
    // Carried hull plate/section piece slung beneath the drone during outbound trips (no new art).
    if (!plateMat) {
      plateMat = new StandardMaterial("drone-carried-plate", scene);
      plateMat.diffuseColor = new Color3(0.62, 0.68, 0.76);
      plateMat.specularColor = new Color3(0.45, 0.5, 0.55);
      plateMat.emissiveColor = new Color3(0.08, 0.14, 0.2);
    }
    const cargo = new TransformNode("drone-cargo", scene);
    cargo.parent = root;
    cargo.position.y = -0.38;
    const plate = MeshBuilder.CreateBox(
      "drone-plate",
      { width: 0.42, height: 0.08, depth: 0.42 },
      scene,
    );
    plate.material = plateMat;
    plate.parent = cargo;
    cargo.setEnabled(false);
    for (const mesh of root.getChildMeshes()) {
      mesh.isPickable = false;
      mesh.metadata = { ...mesh.metadata, role: "effect" };
    }
    const model = {
      root,
      arc,
      cargo,
      clips: copy.animationGroups,
      workMs: 0,
      lastWork: -Infinity,
      stamp,
    };
    models.set(key, model);
    return model;
  }

  function ensureStageMaterials() {
    if (!cageMat) {
      cageMat = new StandardMaterial("build-stage-cage", scene);
      cageMat.disableLighting = true;
      cageMat.emissiveColor = new Color3(0.22, 0.85, 1.0);
      cageMat.alpha = 0.22;
      cageMat.wireframe = true;
    }
    if (!pausedMat) {
      pausedMat = new StandardMaterial("build-stage-paused", scene);
      pausedMat.disableLighting = true;
      pausedMat.emissiveColor = new Color3(1.0, 0.68, 0.18);
      pausedMat.alpha = 0.28;
      pausedMat.wireframe = true;
    }
    if (!fillMat) {
      fillMat = new StandardMaterial("build-stage-fill", scene);
      fillMat.diffuseColor = new Color3(0.46, 0.58, 0.72);
      fillMat.emissiveColor = new Color3(0.12, 0.34, 0.52);
      fillMat.alpha = 0.52;
    }
    if (!seamMat) {
      seamMat = new StandardMaterial("build-stage-seam", scene);
      seamMat.disableLighting = true;
      seamMat.emissiveColor = new Color3(0.35, 1.5, 2.2);
      seamMat.alpha = 0.85;
    }
  }

  function spawnStage(key: string, payload: StagePayload) {
    ensureStageMaterials();
    const root = new TransformNode("build-stage:" + key, scene);
    root.parent = parent;
    const [sx, sy, sz] = payload.size;
    const width = Math.max(0.6, sx);
    const depth = Math.max(0.6, sy);
    const height = Math.max(0.6, sz);
    const fillBaseY = -height * 0.5;

    const cage = MeshBuilder.CreateBox(
      "build-stage-cage:" + key,
      { width, height, depth },
      scene,
    );
    cage.material = payload.paused ? pausedMat! : cageMat!;
    cage.parent = root;

    const fill = MeshBuilder.CreateBox(
      "build-stage-fill:" + key,
      { width: width * 0.96, height, depth: depth * 0.96 },
      scene,
    );
    fill.material = fillMat!;
    fill.parent = root;

    const seam = MeshBuilder.CreateBox(
      "build-stage-seam:" + key,
      { width: width * 1.02, height: 0.06, depth: depth * 1.02 },
      scene,
    );
    seam.material = seamMat!;
    seam.parent = root;

    const originPad = MeshBuilder.CreateCylinder(
      "build-origin-pad:" + key,
      { diameter: 0.9, height: 0.05, tessellation: 12 },
      scene,
    );
    originPad.material = seamMat!;
    originPad.parent = parent;

    for (const mesh of [...root.getChildMeshes(), originPad]) {
      mesh.isPickable = false;
      mesh.metadata = { ...mesh.metadata, role: "effect" };
    }
    const entry = {
      root,
      cage,
      fill,
      seam,
      originPad,
      fillBaseY,
      height,
      stamp,
    };
    stages.set(key, entry);
    return entry;
  }
  return {
    update(
      bays: readonly Bay[] | undefined,
      shipId: string | undefined,
      dt: number,
      now: number,
    ) {
      if (!bays?.length && !rows.size && !stages.size) return false;
      stamp++;
      const previous = models.size + stages.size;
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
          model.cargo.setEnabled(Boolean(flight.carryingPiece));
        }
        if (bay.buildStageJson) {
          try {
            const payload = JSON.parse(bay.buildStageJson) as StagePayload;
            const st =
              stages.get(bay.deviceId) ?? spawnStage(bay.deviceId, payload);
            st.stamp = stamp;
            const [tx, ty, tz] = payload.target;
            const [ox, oy, oz] = payload.origin;
            st.root.position.set(tx, tz - st.height * 0.45, -ty);
            st.originPad.position.set(ox, oz - 0.3, -oy);
            const prog = Math.max(0, Math.min(1, payload.progress));
            const cageMesh = st.cage as unknown as {
              material: StandardMaterial;
            };
            cageMesh.material = payload.paused ? pausedMat! : cageMat!;
            const showFill = !payload.paused && prog > 0.02;
            st.fill.setEnabled(showFill);
            st.seam.setEnabled(showFill);
            if (showFill) {
              const frac = Math.max(0.05, prog);
              st.fill.scaling.y = frac;
              st.fill.position.y = st.fillBaseY + st.height * frac * 0.5;
              st.seam.position.y = st.fillBaseY + st.height * frac;
            }
          } catch {
            /* Malformed stage metadata must not block the frame. */
          }
        }
      }
      for (const [id, r] of rows) if (r.stamp !== stamp) rows.delete(id);
      for (const [id, m] of models)
        if (m.stamp !== stamp) {
          drop(m);
          models.delete(id);
        }
      for (const [id, st] of stages)
        if (st.stamp !== stamp) {
          st.originPad.dispose();
          dropStage(st);
          stages.delete(id);
        }
      return !!(models.size || stages.size || previous);
    },
    dispose() {
      disposed = true;
      for (const m of models.values()) drop(m);
      models.clear();
      for (const st of stages.values()) {
        st.originPad.dispose();
        dropStage(st);
      }
      stages.clear();
      rows.clear();
      light?.dispose();
      plateMat?.dispose();
      cageMat?.dispose();
      pausedMat?.dispose();
      fillMat?.dispose();
      seamMat?.dispose();
      asset?.dispose();
    },
  };
}
