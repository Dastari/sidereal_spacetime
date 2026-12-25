import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { itemModel } from "@sidereal/content/item-models";
import { placedTileSize } from "@sidereal/content/construction-grammar";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  editVessel,
  PLAYER_PROFILE,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { studyMaterials } from "./crew/crew-study-materials";
import {
  dressHologramMeshes,
  type HologramDressing,
  type HologramState,
} from "./hologram-dress";
import type { PrefabShipBinding } from "./prefab-ship-interaction";
import type { PrefabShipView } from "./prefab-ship/ship-view";

const DRONE = itemModel({ id: "drone", crewItemId: "drone" })!;
const ALLOY_SHEET = itemModel({ id: "alloy-sheet" });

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
type RepairStageTarget =
  | { kind: "hull"; cell: [number, number] }
  | { kind: "component"; mountId: string };
type StagePayload = {
  target: [number, number, number];
  origin: [number, number, number];
  size: [number, number, number];
  progress: number;
  stage: 0 | 1 | 2 | 3;
  kind: string;
  paused: boolean;
  commands?: VesselCommand[];
  repair?: RepairStageTarget;
};
type BoxBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
};

/** Builds a minimal ShipPrefabDocumentV1 containing ONLY the piece(s) being added/moved in `commands`,
 * plus its ship-local alignment offset relative to `liveDoc`. */
function buildPieceDiffDoc(
  liveDoc: ShipPrefabDocumentV1,
  commands: readonly VesselCommand[],
  catalog: PrefabComponentCatalog,
):
  | {
      doc: ShipPrefabDocumentV1;
      offsetX: number;
      offsetZ: number;
    }
  | undefined {
  if (!commands.length) return undefined;
  let after: ShipPrefabDocumentV1;
  try {
    const res = editVessel(liveDoc, commands, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!res.ok) return undefined;
    after = res.document;
  } catch {
    return undefined;
  }

  const beforeTileKeys = new Set<string>();
  for (const v of liveDoc.volumes) {
    for (const t of v.tiles) {
      beforeTileKeys.add(`${v.id}|${v.deck ?? 0}|${t.x},${t.y}`);
    }
  }
  const addedVolumes = after.volumes
    .map((v) => ({
      ...v,
      spine: undefined,
      logo: undefined,
      tiles: v.tiles.filter(
        (t) => !beforeTileKeys.has(`${v.id}|${v.deck ?? 0}|${t.x},${t.y}`),
      ),
    }))
    .filter((v) => v.tiles.length > 0);

  const beforeMounts = new Map(
    liveDoc.mounts.map((m) => [m.id, JSON.stringify(m)]),
  );
  const addedMounts = after.mounts.filter(
    (m) => beforeMounts.get(m.id) !== JSON.stringify(m),
  );

  const beforeMountTiles = new Set(
    (liveDoc.mountTiles ?? []).map((t) => JSON.stringify(t)),
  );
  const addedMountTiles = (after.mountTiles ?? []).filter(
    (t) => !beforeMountTiles.has(JSON.stringify(t)),
  );

  const beforeFixtures = new Map(
    (liveDoc.fixtures ?? []).map((f) => [f.id, JSON.stringify(f)]),
  );
  const addedFixtures = (after.fixtures ?? []).filter(
    (f) => beforeFixtures.get(f.id) !== JSON.stringify(f),
  );

  const beforeRooms = new Set(liveDoc.rooms.map((r) => r.id));
  const addedRooms = after.rooms.filter((r) => !beforeRooms.has(r.id));

  const beforeEdges = new Set(
    (liveDoc.edges ?? []).map((e) => JSON.stringify(e)),
  );
  const addedEdges = (after.edges ?? []).filter(
    (e) => !beforeEdges.has(JSON.stringify(e)),
  );

  const hasHull = addedVolumes.length > 0;
  if (
    !hasHull &&
    !addedMounts.length &&
    !addedFixtures.length &&
    !addedMountTiles.length
  ) {
    return undefined;
  }

  // Keep `liveDoc.id` when hull structure is present so `createPrefabShipView` uses the exact same
  // native structure layer renderer & faction paint as the live ship; for mount/fixture-only steps,
  // use a distinct id so `usesShipStructure` skips empty-hull layer generation.
  const pieceDoc: ShipPrefabDocumentV1 = {
    ...after,
    id: hasHull ? liveDoc.id : `build-piece:${liveDoc.id}`,
    volumes: addedVolumes,
    rooms: hasHull ? addedRooms : [],
    edges: hasHull ? addedEdges : [],
    mounts: addedMounts,
    mountTiles: addedMountTiles.length ? addedMountTiles : undefined,
    skylights: [],
    markings: { ...after.markings, name: "" },
    logic: undefined,
    fixtures: addedFixtures,
  };

  const [lx, ly] = prefabOrigin(liveDoc);
  const [mx, my] = prefabOrigin(pieceDoc);
  return {
    doc: pieceDoc,
    offsetX: ly - my,
    offsetZ: -(mx - lx),
  };
}

/** Builds a minimal ShipPrefabDocumentV1 containing ONLY the damaged/destroyed hull section
 * or component being restored in `repair`, aligned to `liveDoc` for bottom-up reveal. */
function buildRepairPieceDoc(
  liveDoc: ShipPrefabDocumentV1,
  repair: RepairStageTarget,
):
  | {
      doc: ShipPrefabDocumentV1;
      offsetX: number;
      offsetZ: number;
    }
  | undefined {
  if (repair.kind === "hull") {
    const [cx, cy] = repair.cell;
    const hullVol = liveDoc.volumes.find(
      (v) => v.kind === "hull" && (v.deck ?? 0) === 0,
    );
    if (!hullVol) return undefined;
    const tile = hullVol.tiles.find((t) => {
      const [w, h] = placedTileSize(t);
      return cx >= t.x && cx < t.x + w && cy >= t.y && cy < t.y + h;
    });
    const repairTile = tile ?? {
      shape: "square" as const,
      x: cx,
      y: cy,
      rot: 0 as const,
      reflected: false,
    };
    const pieceDoc: ShipPrefabDocumentV1 = {
      ...liveDoc,
      id: liveDoc.id,
      volumes: [
        {
          ...hullVol,
          spine: undefined,
          logo: undefined,
          tiles: [repairTile],
        },
      ],
      rooms: [],
      edges: [],
      mounts: [],
      mountTiles: undefined,
      skylights: [],
      markings: { ...liveDoc.markings, name: "" },
      logic: undefined,
      fixtures: [],
    };
    const [lx, ly] = prefabOrigin(liveDoc);
    const [mx, my] = prefabOrigin(pieceDoc);
    return { doc: pieceDoc, offsetX: ly - my, offsetZ: -(mx - lx) };
  }

  const mount = liveDoc.mounts.find((m) => m.id === repair.mountId);
  if (!mount) return undefined;
  const mountTiles = mount.tile
    ? liveDoc.mountTiles?.filter((t) => t.id === mount.tile)
    : undefined;
  const pieceDoc: ShipPrefabDocumentV1 = {
    ...liveDoc,
    id: `repair-piece:${liveDoc.id}`,
    volumes: [],
    rooms: [],
    edges: [],
    mounts: [mount],
    mountTiles: mountTiles?.length ? mountTiles : undefined,
    skylights: [],
    markings: { ...liveDoc.markings, name: "" },
    logic: undefined,
    fixtures: [],
  };
  const [lx, ly] = prefabOrigin(liveDoc);
  const [mx, my] = prefabOrigin(pieceDoc);
  return { doc: pieceDoc, offsetX: ly - my, offsetZ: -(mx - lx) };
}

/** Creates 4 thin horizontal edge bars forming an open rectangle (no solid fill). */
function createEdgeLoop(
  scene: Scene,
  parent: TransformNode,
  prefix: string,
  mat: StandardMaterial,
): [Mesh, Mesh, Mesh, Mesh] {
  const make = (name: string) => {
    const bar = MeshBuilder.CreateBox(name, { size: 1 }, scene);
    bar.material = mat;
    bar.parent = parent;
    bar.isPickable = false;
    bar.metadata = { role: "effect" };
    return bar;
  };
  return [
    make(`${prefix}-n`),
    make(`${prefix}-s`),
    make(`${prefix}-e`),
    make(`${prefix}-w`),
  ];
}

function positionEdgeLoop(
  bars: readonly [Mesh, Mesh, Mesh, Mesh],
  b: BoxBounds,
  y: number,
  thickness: number,
) {
  const cx = (b.minX + b.maxX) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;
  const w = Math.max(0.05, b.maxX - b.minX);
  const d = Math.max(0.05, b.maxZ - b.minZ);
  // North / South bars along X
  bars[0].scaling.set(w + thickness, thickness, thickness);
  bars[0].position.set(cx, y, b.minZ);
  bars[1].scaling.set(w + thickness, thickness, thickness);
  bars[1].position.set(cx, y, b.maxZ);
  // East / West bars along Z
  bars[2].scaling.set(thickness, thickness, d + thickness);
  bars[2].position.set(b.maxX, y, cz);
  bars[3].scaling.set(thickness, thickness, d + thickness);
  bars[3].position.set(b.minX, y, cz);
}

/** Creates 4 vertical corner bars for an open architectural outline box (no diagonal wireframe clutter). */
function createCornerBars(
  scene: Scene,
  parent: TransformNode,
  prefix: string,
  mat: StandardMaterial,
): [Mesh, Mesh, Mesh, Mesh] {
  const make = (name: string) => {
    const bar = MeshBuilder.CreateBox(name, { size: 1 }, scene);
    bar.material = mat;
    bar.parent = parent;
    bar.isPickable = false;
    bar.metadata = { role: "effect" };
    return bar;
  };
  return [
    make(`${prefix}-v0`),
    make(`${prefix}-v1`),
    make(`${prefix}-v2`),
    make(`${prefix}-v3`),
  ];
}

function positionCornerBars(
  bars: readonly [Mesh, Mesh, Mesh, Mesh],
  b: BoxBounds,
  y0: number,
  y1: number,
  thickness: number,
) {
  const h = Math.max(0.01, y1 - y0);
  const cy = (y0 + y1) * 0.5;
  const corners: [number, number][] = [
    [b.minX, b.minZ],
    [b.maxX, b.minZ],
    [b.maxX, b.maxZ],
    [b.minX, b.maxZ],
  ];
  for (let i = 0; i < 4; i++) {
    bars[i].scaling.set(thickness, h, thickness);
    bars[i].position.set(corners[i]![0], cy, corners[i]![1]);
  }
}

function defaultBoundsOf(payload: StagePayload): BoxBounds {
  const [tx, ty, tz] = payload.target;
  const [sx, sy, sz] = payload.size;
  const w = Math.max(0.6, sx);
  const d = Math.max(0.6, sy);
  const h = Math.max(0.6, sz);
  const minY = Math.max(0, tz - h * 0.95);
  return {
    minX: tx - w * 0.5,
    maxX: tx + w * 0.5,
    minY,
    maxY: minY + h,
    minZ: -ty - d * 0.5,
    maxZ: -ty + d * 0.5,
  };
}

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
      cargoLoaded: boolean;
      clips: AnimationGroup[];
      workMs: number;
      lastWork: number;
      stamp: number;
    }
  >();
  const stages = new Map<
    string,
    {
      stageSig: string;
      root: TransformNode;
      modelAnchor: TransformNode;
      outlineTop: [Mesh, Mesh, Mesh, Mesh];
      outlineBottom: [Mesh, Mesh, Mesh, Mesh];
      outlineVerts: [Mesh, Mesh, Mesh, Mesh];
      weldRing: [Mesh, Mesh, Mesh, Mesh];
      bounds: BoxBounds;
      clipPlane: Plane;
      clonedMaterials: Material[];
      pieceView?: PrefabShipView;
      holoMeshes: AbstractMesh[];
      hologram?: HologramDressing;
      disposed: boolean;
      stamp: number;
    }
  >();

  let asset: AssetContainer | undefined,
    alloyAsset: AssetContainer | undefined,
    requested = false,
    disposed = false,
    stamp = 0;
  let light: StandardMaterial | undefined;
  let activeOutlineMat: StandardMaterial | undefined;
  let pausedOutlineMat: StandardMaterial | undefined;
  let weldEdgeMat: StandardMaterial | undefined;

  const tmpLocalCut = new Vector3();
  const tmpWorldCut = new Vector3();
  const tmpWorldUp = new Vector3();

  function drop(model: { root: TransformNode; clips: AnimationGroup[] }) {
    for (const clip of model.clips) clip.dispose();
    model.root.dispose();
  }

  function dropStage(st: {
    disposed: boolean;
    pieceView?: PrefabShipView;
    holoMeshes: AbstractMesh[];
    hologram?: HologramDressing;
    clonedMaterials: Material[];
    root: TransformNode;
  }) {
    st.disposed = true;
    st.hologram?.dispose();
    st.hologram = undefined;
    for (const mesh of st.holoMeshes) {
      if (!mesh.isDisposed()) mesh.dispose();
    }
    st.holoMeshes.length = 0;
    st.pieceView?.dispose();
    for (const mat of st.clonedMaterials) mat.dispose();
    st.clonedMaterials.length = 0;
    st.root.dispose();
  }

  function attachAlloySheet(cargo: TransformNode, key: string): boolean {
    if (!alloyAsset) return false;
    const copy = alloyAsset.instantiateModelsToScene(
      (name) => `${key}-alloy-${name}`,
      false,
      { doNotInstantiate: true },
    );
    const holder = new TransformNode(`${key}-alloy-holder`, scene);
    holder.parent = cargo;
    for (const node of copy.rootNodes) node.parent = holder;
    // Measure the instantiated alloy-sheet GLB in holder-local space and normalize its footprint beneath the drone.
    holder.computeWorldMatrix(true);
    const invHolder = holder.getWorldMatrix().clone().invert();
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const mesh of holder.getChildMeshes()) {
      mesh.isPickable = false;
      mesh.metadata = { ...mesh.metadata, role: "effect" };
      if (mesh.getTotalVertices() === 0) continue;
      mesh.computeWorldMatrix(true);
      for (const wc of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
        const lc = Vector3.TransformCoordinates(wc, invHolder);
        minX = Math.min(minX, lc.x);
        maxX = Math.max(maxX, lc.x);
        minY = Math.min(minY, lc.y);
        maxY = Math.max(maxY, lc.y);
        minZ = Math.min(minZ, lc.z);
        maxZ = Math.max(maxZ, lc.z);
      }
    }
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    if (Number.isFinite(span) && span > 0.001) {
      const targetSpan = 0.48;
      const s = targetSpan / span;
      holder.scaling.set(s, s, s);
      holder.position.set(
        -((minX + maxX) * 0.5) * s,
        -((minY + maxY) * 0.5) * s,
        -((minZ + maxZ) * 0.5) * s,
      );
    }
    return true;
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
    if (ALLOY_SHEET) {
      void LoadAssetContainerAsync(ALLOY_SHEET.far, scene)
        .then((data) => {
          if (disposed) {
            data.dispose();
            return;
          }
          studyMaterials(data.materials, undefined, ALLOY_SHEET.item?.families);
          alloyAsset = data;
        })
        .catch(() => {
          /* A missing optional item model must not stop the frame. */
        });
    }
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
    // Real alloy-sheet item model slung beneath the drone during outbound trips (no custom slab).
    const cargo = new TransformNode("drone-cargo", scene);
    cargo.parent = root;
    cargo.position.y = -0.36;
    const cargoLoaded = attachAlloySheet(cargo, key);
    cargo.setEnabled(false);
    for (const mesh of root.getChildMeshes()) {
      mesh.isPickable = false;
      mesh.metadata = { ...mesh.metadata, role: "effect" };
    }
    const model = {
      root,
      arc,
      cargo,
      cargoLoaded,
      clips: copy.animationGroups,
      workMs: 0,
      lastWork: -Infinity,
      stamp,
    };
    models.set(key, model);
    return model;
  }

  function ensureStageMaterials() {
    if (!activeOutlineMat) {
      activeOutlineMat = new StandardMaterial("build-stage-outline", scene);
      activeOutlineMat.disableLighting = true;
      activeOutlineMat.emissiveColor = new Color3(0.42, 0.82, 1.0);
      activeOutlineMat.alpha = 0.55;
    }
    if (!pausedOutlineMat) {
      pausedOutlineMat = new StandardMaterial("build-stage-paused", scene);
      pausedOutlineMat.disableLighting = true;
      pausedOutlineMat.emissiveColor = new Color3(1.0, 0.68, 0.2);
      pausedOutlineMat.alpha = 0.68;
    }
    if (!weldEdgeMat) {
      weldEdgeMat = new StandardMaterial("build-stage-weld-edge", scene);
      weldEdgeMat.disableLighting = true;
      weldEdgeMat.emissiveColor = new Color3(0.7, 1.9, 2.6);
      weldEdgeMat.alpha = 0.96;
    }
  }

  function spawnStage(
    key: string,
    stageSig: string,
    payload: StagePayload,
    binding: PrefabShipBinding | undefined,
  ) {
    ensureStageMaterials();
    const root = new TransformNode("build-stage:" + key, scene);
    root.parent = parent;
    const modelAnchor = new TransformNode("build-stage-model:" + key, scene);
    modelAnchor.parent = root;

    const initialMat = payload.paused ? pausedOutlineMat! : activeOutlineMat!;
    const outlineTop = createEdgeLoop(
      scene,
      root,
      `build-outline-top:${key}`,
      initialMat,
    );
    const outlineBottom = createEdgeLoop(
      scene,
      root,
      `build-outline-bot:${key}`,
      initialMat,
    );
    const outlineVerts = createCornerBars(
      scene,
      root,
      `build-outline-vert:${key}`,
      initialMat,
    );
    const weldRing = createEdgeLoop(
      scene,
      root,
      `build-weld-edge:${key}`,
      weldEdgeMat!,
    );

    const entry: NonNullable<ReturnType<typeof stages.get>> = {
      stageSig,
      root,
      modelAnchor,
      outlineTop,
      outlineBottom,
      outlineVerts,
      weldRing,
      bounds: defaultBoundsOf(payload),
      clipPlane: new Plane(0, 1, 0, 0),
      clonedMaterials: [],
      holoMeshes: [],
      disposed: false,
      stamp,
    };
    stages.set(key, entry);

    // Load the real game model of the section/mount being built or repaired so it reveals bottom-up.
    if (
      binding &&
      payload.kind !== "remove" &&
      (payload.commands?.length || payload.repair)
    ) {
      const diff = payload.repair
        ? buildRepairPieceDoc(binding.doc, payload.repair)
        : buildPieceDiffDoc(binding.doc, payload.commands!, binding.catalog);
      if (diff) {
        modelAnchor.position.set(diff.offsetX, 0, diff.offsetZ);
        void import("./prefab-ship/ship-view")
          .then(({ createPrefabShipView }) =>
            createPrefabShipView(scene, diff.doc, {
              catalog: binding.catalog,
              view: "flight",
              exteriorOnly: true,
              parent: modelAnchor,
              staticPlumes: false,
              externalDoorLeaves: true,
              theme: binding.doc.theme,
            }),
          )
          .then((view) => {
            if (disposed || entry.disposed || scene.isDisposed) {
              view.dispose();
              return;
            }
            entry.pieceView = view;
            const matMap = new Map<Material, Material>();
            let minX = Infinity,
              maxX = -Infinity,
              minY = Infinity,
              maxY = -Infinity,
              minZ = Infinity,
              maxZ = -Infinity;
            parent.computeWorldMatrix(true);
            const invParent = parent.getWorldMatrix().clone().invert();
            const sourceMeshes = modelAnchor.getChildMeshes();
            for (const mesh of sourceMeshes) {
              mesh.isPickable = false;
              const role = (mesh.metadata as { role?: string } | null)?.role;
              const isShadowOrDecal =
                role === "effect" ||
                /shadow|decal|light-pool|plume/i.test(mesh.name);
              if (isShadowOrDecal) {
                mesh.setEnabled(false);
                continue;
              }
              if (mesh.material) {
                let cloned = matMap.get(mesh.material);
                if (!cloned) {
                  cloned =
                    mesh.material.clone(
                      `build-stage-clip:${key}:${matMap.size}`,
                    ) ?? undefined;
                  if (cloned) {
                    cloned.clipPlane = entry.clipPlane;
                    cloned.backFaceCulling = false;
                    matMap.set(mesh.material, cloned);
                    entry.clonedMaterials.push(cloned);
                  }
                }
                if (cloned) mesh.material = cloned;
              }
              if (!mesh.isEnabled() || mesh.getTotalVertices() === 0) continue;
              // Clone the real piece geometry for the upper missing hologram projection.
              let holoClone: Mesh | null = null;
              if (mesh instanceof InstancedMesh) {
                holoClone = mesh.sourceMesh.clone(
                  `holo:${mesh.name}`,
                  mesh.parent,
                  true,
                );
                if (holoClone) {
                  holoClone.position.copyFrom(mesh.position);
                  holoClone.scaling.copyFrom(mesh.scaling);
                  if (mesh.rotationQuaternion) {
                    holoClone.rotationQuaternion =
                      mesh.rotationQuaternion.clone();
                  } else {
                    holoClone.rotation.copyFrom(mesh.rotation);
                  }
                }
              } else if (mesh instanceof Mesh) {
                holoClone = mesh.clone(`holo:${mesh.name}`, mesh.parent, true);
              }
              if (holoClone) {
                holoClone.isPickable = false;
                holoClone.setEnabled(true);
                entry.holoMeshes.push(holoClone);
              }
              mesh.computeWorldMatrix(true);
              const worldCorners =
                mesh.getBoundingInfo().boundingBox.vectorsWorld;
              for (const wc of worldCorners) {
                const lc = Vector3.TransformCoordinates(wc, invParent);
                minX = Math.min(minX, lc.x);
                maxX = Math.max(maxX, lc.x);
                minY = Math.min(minY, lc.y);
                maxY = Math.max(maxY, lc.y);
                minZ = Math.min(minZ, lc.z);
                maxZ = Math.max(maxZ, lc.z);
              }
            }
            if (entry.holoMeshes.length) {
              const holoState: HologramState = payload.paused
                ? "paused"
                : payload.repair
                  ? "repairing"
                  : "building";
              entry.hologram = dressHologramMeshes({
                scene,
                meshes: entry.holoMeshes,
                name: key,
                cuttingHeight: entry.bounds.minY,
                progress: payload.progress,
                state: holoState,
                timeMs: performance.now(),
              });
            }
            if (
              Number.isFinite(minX) &&
              maxX - minX > 0.05 &&
              maxY - minY > 0.05 &&
              maxZ - minZ > 0.05
            ) {
              entry.bounds = { minX, maxX, minY, maxY, minZ, maxZ };
            }
            // Marker node name so review scripts can verify the real section model has loaded.
            modelAnchor.name = "build-stage-real:" + key;
          })
          .catch(() => {
            /* Fall back gracefully to the thin outline if an optional model fails to load. */
          });
      }
    }

    return entry;
  }

  return {
    update(
      bays: readonly Bay[] | undefined,
      shipId: string | undefined,
      dt: number,
      now: number,
      binding?: PrefabShipBinding,
    ) {
      if (!bays?.length && !rows.size && !stages.size) return false;
      stamp++;
      const previous = models.size + stages.size;
      const parentWorld = parent.computeWorldMatrix(true);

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
          if (!model.cargoLoaded && alloyAsset) {
            model.cargoLoaded = attachAlloySheet(model.cargo, key);
          }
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
          model.cargo.setEnabled(
            Boolean(flight.carryingPiece) && model.cargoLoaded,
          );
        }
        if (bay.buildStageJson) {
          try {
            const payload = JSON.parse(bay.buildStageJson) as StagePayload;
            const stageSig = `${bay.deviceId}|${payload.kind}|${JSON.stringify(payload.repair ?? payload.commands ?? payload.target)}|${binding?.doc.id ?? ""}`;
            let st = stages.get(bay.deviceId);
            if (st && st.stageSig !== stageSig) {
              dropStage(st);
              stages.delete(bay.deviceId);
              st = undefined;
            }
            if (!st) st = spawnStage(bay.deviceId, stageSig, payload, binding);
            st.stamp = stamp;

            const prog = Math.max(0, Math.min(1, payload.progress));
            const b = st.bounds;
            const height = Math.max(0.1, b.maxY - b.minY);
            const activeBuild = !payload.paused && prog > 0.005;
            const cutY = activeBuild ? b.minY + prog * height : b.minY - 0.08;

            // Update world-space clip plane to reveal the real section model from bottom up (y <= cutY).
            tmpLocalCut.set(0, cutY, 0);
            Vector3.TransformCoordinatesToRef(
              tmpLocalCut,
              parentWorld,
              tmpWorldCut,
            );
            Vector3.TransformNormalToRef(
              Vector3.UpReadOnly,
              parentWorld,
              tmpWorldUp,
            );
            tmpWorldUp.normalize();
            st.clipPlane.normal.copyFrom(tmpWorldUp);
            st.clipPlane.d = -Vector3.Dot(tmpWorldCut, tmpWorldUp);
            for (const mat of st.clonedMaterials) mat.clipPlane = st.clipPlane;

            // Update upper missing-piece hologram projection behind the shared dressHologramMeshes hook.
            if (st.hologram) {
              const holoState: HologramState = payload.paused
                ? "paused"
                : payload.repair
                  ? "repairing"
                  : "building";
              st.hologram.update({
                cuttingHeight: cutY,
                cutPoint: tmpWorldCut,
                cutNormal: tmpWorldUp,
                progress: prog,
                state: holoState,
                timeMs: now,
              });
            }

            // Thin outline ONLY for the still-missing upper portion (cutY .. maxY).
            const outlineBottomY = Math.max(b.minY, cutY);
            const showOutline = b.maxY - outlineBottomY > 0.04;
            const outlineMat = payload.paused
              ? pausedOutlineMat!
              : activeOutlineMat!;
            for (const bar of [
              ...st.outlineTop,
              ...st.outlineBottom,
              ...st.outlineVerts,
            ]) {
              bar.setEnabled(showOutline);
              bar.material = outlineMat;
            }
            if (showOutline) {
              const outlineThick = 0.016;
              positionEdgeLoop(
                st.outlineBottom,
                b,
                outlineBottomY,
                outlineThick,
              );
              positionEdgeLoop(st.outlineTop, b, b.maxY, outlineThick);
              positionCornerBars(
                st.outlineVerts,
                b,
                outlineBottomY,
                b.maxY,
                outlineThick,
              );
            }

            // Razor-thin bright weld edge right along the horizontal cutting line.
            const showWeld = activeBuild && prog < 0.995;
            for (const bar of st.weldRing) bar.setEnabled(showWeld);
            if (showWeld) {
              positionEdgeLoop(st.weldRing, b, cutY, 0.032);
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
          dropStage(st);
          stages.delete(id);
        }
      return !!(models.size || stages.size || previous);
    },
    dispose() {
      disposed = true;
      for (const m of models.values()) drop(m);
      models.clear();
      for (const st of stages.values()) dropStage(st);
      stages.clear();
      rows.clear();
      light?.dispose();
      activeOutlineMat?.dispose();
      pausedOutlineMat?.dispose();
      weldEdgeMat?.dispose();
      asset?.dispose();
      alloyAsset?.dispose();
    },
  };
}
