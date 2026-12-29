import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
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
  underFire?: boolean;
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
      /** Stands on the deck: only the view of the rooms has a model of it. */
      inside: boolean;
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
    inside:
      !hasHull &&
      !addedMountTiles.length &&
      addedMounts.every((m) => m.attach === "interior"),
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
      /** Stands on the deck: only the view of the rooms has a model of it. */
      inside: boolean;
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
    return {
      doc: pieceDoc,
      offsetX: ly - my,
      offsetZ: -(mx - lx),
      inside: false,
    };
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
  return {
    doc: pieceDoc,
    offsetX: ly - my,
    offsetZ: -(mx - lx),
    inside: mount.attach === "interior",
  };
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
const TORCHES = 16;
/** The light between a torch and its seam: a short flame that ends in a bead. One draw for all torches. */
export function createWeldLight(
  scene: Scene,
  parent: TransformNode,
  torches: () => readonly { at: Vector3; along: Vector3 }[],
) {
  const flame = MeshBuilder.CreateCylinder(
      "flame",
      {
        diameterTop: 0.05,
        diameterBottom: 0.014,
        height: 0.12,
        tessellation: 6,
      },
      scene,
    ),
    bead = MeshBuilder.CreateIcoSphere(
      "bead",
      { radius: 0.034, subdivisions: 1 },
      scene,
    ),
    matrices = new Float32Array(16 * TORCHES),
    matrix = new Matrix(),
    turn = new Quaternion(),
    size = new Vector3();
  flame.position.y = -0.06;
  bead.position.y = -0.12;
  const mesh = Mesh.MergeMeshes([flame, bead], true)!,
    light = new StandardMaterial("weld-light", scene);
  mesh.name = "weld-light";
  light.disableLighting = true;
  light.emissiveColor = new Color3(0.95, 1.9, 2.5);
  mesh.material = light;
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.metadata = { role: "effect" };
  mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
  mesh.setEnabled(false);
  return {
    update(now: number, calm = false) {
      const burning = torches().slice(0, TORCHES);
      burning.forEach(({ at, along }, i) => {
        // It breathes, faster than a blink and by a third at most; calm, it only stands there.
        const beat = calm ? 1 : 1 + 0.3 * Math.sin(now * 0.021 + i * 2.3);
        Quaternion.FromUnitVectorsToRef(
          Vector3.DownReadOnly,
          along.normalize(),
          turn,
        );
        Matrix.ComposeToRef(size.setAll(beat), turn, at, matrix);
        matrix.copyToArray(matrices, i * 16);
      });
      mesh.setEnabled(burning.length > 0);
      if (!burning.length) return;
      mesh.thinInstanceCount = burning.length;
      mesh.thinInstanceBufferUpdated("matrix");
    },
    dispose: () => mesh.dispose(false, true),
  };
}

export function createRepairDroneView(scene: Scene, parent: TransformNode) {
  const steadyShip =
    new URLSearchParams(globalThis.location?.search).get("steadyShip") !== "0";
  const rows = new Map<
    string,
    { source: string; flights: Flight[]; stamp: number }
  >();
  const drones = createUtilityDrones(scene, parent),
    welds = createWeldLight(scene, parent, drones.seams);
  /** Last welding step of each drone: the torch burns only while the work goes on. */
  const work = new Map<string, { ms: number; at: number }>();
  const cradles = new Map<string, readonly number[]>();
  const launching = new Set<string>();
  type Stage = {
    stageSig: string;
    root: TransformNode;
    modelAnchor: TransformNode;
    outlineTop: [Mesh, Mesh, Mesh, Mesh];
    outlineBottom: [Mesh, Mesh, Mesh, Mesh];
    outlineVerts: [Mesh, Mesh, Mesh, Mesh];
    bounds: BoxBounds;
    pieceView?: PrefabShipView;
    hologram?: HologramDressing;
    progress: number;
    disposed: boolean;
    stamp: number;
  };
  const stages = new Map<string, Stage>();

  let stamp = 0;
  let activeOutlineMat: StandardMaterial | undefined;
  let pausedOutlineMat: StandardMaterial | undefined;
  /** Pieces that are done: the ship has them now, their light goes out here. */
  const finished: { stage: Stage; from: number }[] = [];

  function dropStage(st: Stage) {
    st.disposed = true;
    st.hologram?.dispose();
    st.pieceView?.dispose();
    st.root.dispose();
  }
  /** The last light of a finished piece; anything else just goes. */
  function leaveStage(st: Stage, now: number) {
    if (st.hologram && st.progress > 0.9)
      finished.push({ stage: st, from: now });
    else dropStage(st);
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
  }

  const stateOf = (payload: StagePayload): HologramState =>
    payload.underFire
      ? "paused"
      : payload.paused
        ? "waiting"
        : payload.repair
          ? "repairing"
          : "building";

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
    const entry: Stage = {
      stageSig,
      root,
      modelAnchor,
      outlineTop,
      outlineBottom,
      outlineVerts,
      bounds: defaultBoundsOf(payload),
      progress: payload.progress,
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
              view: diff.inside ? "deck" : "flight",
              exteriorOnly: !diff.inside,
              roomLights: 0,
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
            const meshes = modelAnchor.getChildMeshes();
            for (const mesh of meshes) {
              mesh.isPickable = false;
              if (
                mesh.metadata?.role === "effect" ||
                /shadow|decal|light-pool|plume/i.test(mesh.name)
              )
                mesh.setEnabled(false);
            }
            const hologram = dressHologramMeshes({
              parent,
              meshes,
              reveal: true,
              progress: payload.progress,
              state: stateOf(payload),
              timeMs: performance.now(),
            });
            if (hologram.top > hologram.bottom) entry.hologram = hologram;
            else hologram.dispose();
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
      const reducedMotion = view?.reducedMotion;
      if (!bays?.length && !rows.size && !stages.size && !finished.length) {
        launching.clear();
        return false;
      }
      stamp++;
      const previous = rows.size + stages.size + finished.length;
      const flying: UtilityDrone[] = [];
      launching.clear();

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
              leaveStage(st, now);
              stages.delete(bay.deviceId);
              st = undefined;
            }
            if (!st) st = spawnStage(bay.deviceId, stageSig, payload, binding);
            st.stamp = stamp;

            const prog = Math.max(0, Math.min(1, payload.progress));
            const b = st.bounds;
            st.progress = prog;
            const cutY = b.minY + prog * Math.max(0.1, b.maxY - b.minY);
            st.hologram?.update({
              progress: prog,
              state: stateOf(payload),
              timeMs: now,
              reducedMotion,
            });

            // An outline for as long as there is no model to project.
            const outlineBottomY = Math.max(b.minY, cutY);
            const showOutline = !st.hologram && b.maxY - outlineBottomY > 0.04;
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
          } catch {
            /* Malformed stage metadata must not block the frame. */
          }
        }
      }
      for (const [id, r] of rows) if (r.stamp !== stamp) rows.delete(id);
      // The distance check for a flying drone needs the current ship matrix.
      // Parked drones have no such check. Forcing it dirties the whole deck.
      if (!steadyShip || flying.length || stages.size || finished.length)
        parent.computeWorldMatrix(true);
      drones.update(flying, now / 1000, dt, view);
      welds.update(now, view?.reducedFlash || reducedMotion);
      if (!flying.length) work.clear();
      for (const [id, st] of stages)
        if (st.stamp !== stamp) {
          leaveStage(st, now);
          stages.delete(id);
        }
      for (let i = finished.length - 1; i >= 0; i--) {
        const { stage, from } = finished[i]!;
        if (
          stage.hologram!.update({
            progress: 1,
            state: "finished",
            timeMs: now,
            reducedMotion,
          })
        )
          continue;
        // Until the ship itself has been drawn again with the new piece.
        if (now - from < 2500) continue;
        dropStage(stage);
        finished.splice(i, 1);
      }
      return !!(flying.length || stages.size || previous);
    },
    /** Bays with a drone right over them: their hatches stand open. */
    launching: launching as ReadonlySet<string>,
    dispose() {
      drones.dispose();
      welds.dispose();
      for (const st of stages.values()) dropStage(st);
      stages.clear();
      for (const { stage } of finished) dropStage(stage);
      finished.length = 0;
      rows.clear();
      activeOutlineMat?.dispose();
      pausedOutlineMat?.dispose();
    },
  };
}
