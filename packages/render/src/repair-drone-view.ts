import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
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
import {
  dressHologramMeshes,
  type HologramDressing,
  type HologramState,
} from "./hologram-dress";
import type { PrefabShipBinding } from "./prefab-ship-interaction";
import type { PrefabShipView } from "./prefab-ship/ship-view";
import { createUtilityDrones, type UtilityDrone } from "./utility-drones";

/** A bay holds its hatches open for a drone that is no farther away than this. */
const HATCH_REACH_M = 2.5;

type Bay = {
  shipId: string;
  deviceId: string;
  /** Mount of the drone bay on the ship. Drones of a shipyard have none. */
  mountId?: string;
  dronesJson: string;
  buildStageJson?: string;
};
type Flight = {
  slot: number;
  phase: string;
  position: [number, number, number];
  workMs: number;
  carryingPiece?: boolean;
  /** The bay of the ship itself says it like this. */
  carryingPatch?: boolean;
  quality?: string;
  level?: number;
  load?: number | "crate";
  /** Ship-local metres, as `position`. */
  seam?: [number, number, number];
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
  const drones = createUtilityDrones(scene, parent);
  /** Last welding step of each drone: the torch burns only while the work goes on. */
  const work = new Map<string, { ms: number; at: number }>();
  const cradles = new Map<string, readonly number[]>();
  const launching = new Set<string>();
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

  let stamp = 0;
  let activeOutlineMat: StandardMaterial | undefined;
  let pausedOutlineMat: StandardMaterial | undefined;
  let weldEdgeMat: StandardMaterial | undefined;

  const tmpLocalCut = new Vector3();
  const tmpWorldCut = new Vector3();
  const tmpWorldUp = new Vector3();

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
            if (entry.disposed || scene.isDisposed) {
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

  function asDrone(
    id: string,
    f: Flight,
    now: number,
    binding: PrefabShipBinding | undefined,
  ): UtilityDrone {
    const [x, y, z] = f.position,
      at: [number, number, number] = [x, z, -y],
      welding = f.phase === "welding",
      load = f.load ?? (f.carryingPiece || f.carryingPatch ? 1 : undefined);
    let last = work.get(id);
    if (!last) work.set(id, (last = { ms: f.workMs, at: -Infinity }));
    if (f.workMs > last.ms) last.at = now;
    last.ms = f.workMs;
    return {
      id,
      at,
      task: welding
        ? "weld"
        : f.phase === "charging"
          ? "charge"
          : f.phase === "waiting"
            ? "wait"
            : load
              ? "haul"
              : "fly",
      quality: f.quality,
      level: f.level,
      // Lent by a station: the plain shell. Everybody else flies the colours of the ship.
      paint: f.quality === "station" ? undefined : binding?.doc.theme,
      load,
      seam:
        welding && now - last.at < 160
          ? f.seam
            ? [f.seam[0], f.seam[2], -f.seam[1]]
            : // The bay of a ship hovers right above the hole it mends.
              [x, z - 0.36, -y]
          : undefined,
    };
  }

  return {
    update(
      bays: readonly Bay[] | undefined,
      shipId: string | undefined,
      dt: number,
      now: number,
      binding?: PrefabShipBinding,
      view?: { reducedFlash?: boolean; reducedMotion?: boolean },
    ) {
      if (!bays?.length && !rows.size && !stages.size) {
        launching.clear();
        return false;
      }
      stamp++;
      const previous = rows.size + stages.size;
      const flying: UtilityDrone[] = [];
      launching.clear();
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
          if (flight.phase === "docked" || !cradles.has(bay.deviceId))
            cradles.set(bay.deviceId, flight.position);
          if (flight.phase === "docked") continue;
          const home = cradles.get(bay.deviceId)!;
          if (
            bay.mountId &&
            Math.hypot(
              flight.position[0] - home[0]!,
              flight.position[1] - home[1]!,
            ) < HATCH_REACH_M
          )
            launching.add("mount:" + bay.mountId.replace(/^mount:/, ""));
          flying.push(
            asDrone(`${bay.deviceId}/${flight.slot}`, flight, now, binding),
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
      drones.update(flying, now / 1000, dt, view);
      if (!flying.length) work.clear();
      for (const [id, st] of stages)
        if (st.stamp !== stamp) {
          dropStage(st);
          stages.delete(id);
        }
      return !!(flying.length || stages.size || previous);
    },
    /** Torches that burn now, in the frame of the ship: the place for the light of the weld (#986). */
    seams: drones.seams,
    /** Bays with a drone right over them: their hatches stand open. */
    launching: launching as ReadonlySet<string>,
    dispose() {
      drones.dispose();
      for (const st of stages.values()) dropStage(st);
      stages.clear();
      rows.clear();
      activeOutlineMat?.dispose();
      pausedOutlineMat?.dispose();
      weldEdgeMat?.dispose();
    },
  };
}
