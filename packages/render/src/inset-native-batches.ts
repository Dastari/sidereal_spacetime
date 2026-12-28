import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import {
  createCompactMesh,
  hasPackedLight,
  uploadGeometry,
} from "./compact-geometry";
import { transformAuthoredVertices } from "./structural-batches";
import { insetNativeMaterialKey } from "./inset-native-materials";
import { farOfJoined, watchDetail } from "./screen-detail";
const controls = new WeakMap<AbstractMesh, (visibility: number) => void>();
export function applyInsetBatchedVisibility(
  mesh: AbstractMesh,
  visibility: number,
) {
  const control = controls.get(mesh);
  if (!control) return false;
  control(visibility);
  return true;
}

export interface InsetNativeBatchOptions {
  /** Allow static room meshes that do not carry `metadata.partId`. */
  allowUnidentified?: boolean;
  /** Name prefix for generated batch meshes. */
  namePrefix?: string;
  /** Skip registering a per-frame `onBeforeRenderObservable`; caller drives `update()`. */
  manualUpdate?: boolean;
  /**
   * Split large material/role groups into floor tiles of roughly this size
   * (metres, parent XZ plane) so off-screen parts of large rooms stay
   * frustum-cullable. Small groups stay a single batch.
   */
  tileSizeM?: number;
  /**
   * Merged pieces leave the list of the scene, which many steps walk in every
   * frame. They stay below their parent, for picking, outlines and disposal.
   */
  leaveScene?: boolean;
  /**
   * Pieces of this one see-through material are merged too. Only for a thin
   * even glass, where it does not show which pane is drawn first.
   */
  seeThrough?: Material;
}

function sourceGeometryOf(mesh: AbstractMesh): Mesh | undefined {
  if (mesh instanceof InstancedMesh)
    return mesh.hasThinInstances ? undefined : mesh.sourceMesh;
  if (mesh instanceof Mesh)
    return mesh.hasThinInstances || mesh.hasInstances ? undefined : mesh;
  return undefined;
}

/** True when `mesh` and every ancestor up to and including `stop` are locally enabled. */
function isEnabledWithin(mesh: AbstractMesh, stop: TransformNode): boolean {
  for (
    let node: {
      isEnabled(checkAncestors?: boolean): boolean;
      parent: unknown;
    } | null = mesh;
    node;
    node = node.parent as typeof node
  ) {
    if (!node.isEnabled(false)) return false;
    if (node === stop) return true;
  }
  return mesh.isEnabled();
}
/** Compatibility for historical thin-instance batches. New material batches use
 * metadata.trianglePlacements and the standard placementAtFace helper. */
export function insetPlacementAtThinInstance(
  mesh: Pick<Mesh, "metadata">,
  index: number,
): string | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  return mesh.metadata?.thinInstancePartIds?.[index];
}
const supported = new Set([
  "position",
  "normal",
  "tangent",
  "uv",
  "uv2",
  "uv3",
  "uv4",
  "uv5",
  "uv6",
  "color",
]);
/** Per-instance matrix streams attached by Babylon after an InstancedMesh renders once. */
const instancingKinds = new Set(["world0", "world1", "world2", "world3"]);
const ATTR_FIELDS = [
  ["positions", 3],
  ["normals", 3],
  ["tangents", 4],
  ["uvs", 2],
  ["uvs2", 2],
  ["uvs3", 2],
  ["uvs4", 2],
  ["uvs5", 2],
  ["uvs6", 2],
  ["colors", 4],
] as const;

/** Minimum locally-enabled triangles in a group before floor-tile splitting kicks in. */
const MIN_TILE_TRIANGLES = 21_000;
/** Lower threshold for very wide/long rooms (> 2 * tileSizeM) at far LOD so corridors still cull. */
const LONG_ROOM_MIN_TRIANGLES = 12_000;
/** Minimum average triangles per tile so light rooms do not fracture into sparse draws. */
const MIN_TRIS_PER_TILE = 8_000;
const LONG_ROOM_MIN_TRIS_PER_TILE = 5_000;

/** Pieces that a batch took out of the list of the scene. */
const offList = new WeakSet<AbstractMesh>();
function returnToScene(mesh: AbstractMesh) {
  if (offList.delete(mesh) && !mesh.isDisposed()) mesh.getScene().addMesh(mesh);
}

/** Extracts a compacted VertexData containing only the triangles in `triIndices`. */
function sliceVertexData(
  src: VertexData,
  triIndices: readonly number[],
): VertexData {
  const remap = new Map<number, number>();
  const indices = new Uint32Array(triIndices.length);
  for (let i = 0; i < triIndices.length; i++) {
    const oldIdx = triIndices[i]!;
    let nextIdx = remap.get(oldIdx);
    if (nextIdx === undefined) {
      nextIdx = remap.size;
      remap.set(oldIdx, nextIdx);
    }
    indices[i] = nextIdx;
  }
  const out = new VertexData();
  const vCount = remap.size;
  for (const [field, stride] of ATTR_FIELDS) {
    const data = src[field];
    if (!data) continue;
    const copy = new Float32Array(vCount * stride);
    for (const [oldIdx, newIdx] of remap) {
      const sOff = oldIdx * stride;
      const dOff = newIdx * stride;
      for (let k = 0; k < stride; k++) copy[dOff + k] = data[sOff + k]!;
    }
    out[field] = copy;
  }
  out.indices = indices;
  return out;
}

interface Item {
  mesh: AbstractMesh;
  geom: Mesh;
  data: VertexData;
  far?: VertexData;
}
const verticesOf = ({ data, far }: Item) =>
  ((data.positions?.length ?? 0) + (far?.positions?.length ?? 0)) / 3;

/** View-scoped exact opaque material batches. Authored channels are baked once
 * into ship-local coordinates; only index ranges change for visibility. Faded
 * placements use original separately sorted meshes/materials. Sources, UVs,
 * textures, collision and native files are never edited. */
export function createInsetNativeBatches(
  scene: Scene,
  parent: TransformNode,
  sources: readonly AbstractMesh[],
  options: InsetNativeBatchOptions = {},
) {
  if (sources.length > 32768 || parent.getScene() !== scene)
    throw Error("Inset batch scene or work budget invalid");
  const groups = new Map<string, { mesh: AbstractMesh; geom: Mesh }[]>(),
    materialKeys = new Map<Material, string>();
  const prefix = options.namePrefix ?? "inset-material-batch";
  for (const mesh of sources) {
    const geom = sourceGeometryOf(mesh);
    const material = mesh.material ?? geom?.material ?? null;
    const vertexKinds = geom
      ? geom
          .getVerticesDataKinds()
          .filter(
            (k) => !(mesh instanceof InstancedMesh && instancingKinds.has(k)),
          )
      : [];
    if (
      !geom ||
      mesh.getScene() !== scene ||
      !mesh.parent ||
      geom.skeleton ||
      geom.morphTargetManager ||
      !geom.geometry ||
      !geom.getTotalIndices() ||
      geom.subMeshes.length !== 1 ||
      !material ||
      material.getClassName() === "MultiMaterial" ||
      mesh.visibility !== 1 ||
      !mesh.isVisible ||
      mesh.billboardMode ||
      mesh.scaling.x * mesh.scaling.y * mesh.scaling.z <= 0 ||
      geom.hasVertexAlpha ||
      (!options.allowUnidentified && !mesh.metadata?.partId) ||
      mesh.metadata?.hullDecal ||
      mesh.metadata?.decal ||
      mesh.alphaIndex !== Number.MAX_VALUE ||
      (material !== options.seeThrough &&
        material.needAlphaBlendingForMesh(geom)) ||
      material.needAlphaTestingForMesh(geom) ||
      material.zOffset !== 0 ||
      material.zOffsetUnits !== 0 ||
      material.disableDepthWrite ||
      material.stencil.enabled ||
      vertexKinds.some((k) => !supported.has(k))
    )
      continue;
    let materialKey = materialKeys.get(material);
    if (!materialKey) {
      materialKey = insetNativeMaterialKey(material);
      materialKeys.set(material, materialKey);
    }
    const seePlayer =
      mesh.metadata?.seePlayer ?? geom.metadata?.seePlayer ?? null;
    const key = JSON.stringify([
      materialKey,
      mesh.metadata?.role ?? geom.metadata?.role ?? null,
      seePlayer,
      geom.sideOrientation,
      mesh.renderingGroupId,
      mesh.layerMask,
      mesh.receiveShadows,
      geom.useVertexColors,
      mesh.isPickable,
      vertexKinds.sort(),
      hasPackedLight(geom),
    ]);
    const group = groups.get(key) ?? [];
    group.push({ mesh, geom });
    groups.set(key, group);
  }
  const meshes: Mesh[] = [],
    acceptedSet = new Set<AbstractMesh>();
  const batches: {
    mesh: Mesh;
    members: {
      mesh: AbstractMesh;
      partId: string;
      start: number;
      count: number;
      far?: { start: number; count: number };
    }[];
    indices: Uint16Array | Uint32Array;
    buffer: Uint16Array | Uint32Array;
    last: string;
    /** False while it is so small on the screen that what has a far version shows it. */
    near: boolean;
  }[] = [];
  let disposed = false,
    vertexBudget = 0;
  const show = (batch: (typeof batches)[number]) => {
    if (batch.mesh.isDisposed()) return;
    const active = batch.members.filter(
      (m) =>
        !m.mesh.isDisposed() &&
        isEnabledWithin(m.mesh, parent) &&
        m.mesh.visibility === 1,
    );
    const key =
      active.map((m) => m.mesh.uniqueId).join(",") + (batch.near ? "" : ":far");
    if (key === batch.last) return;
    batch.last = key;
    let offset = 0;
    const placements: {
      start: number;
      count: number;
      placementId: string;
    }[] = [];
    for (const m of active) {
      const { start, count } = (!batch.near && m.far) || m;
      batch.buffer.set(batch.indices.subarray(start, start + count), offset);
      if (m.partId)
        placements.push({
          start: offset / 3,
          count: count / 3,
          placementId: m.partId,
        });
      offset += count;
    }
    batch.mesh.metadata.trianglePlacements = placements;
    batch.mesh.setEnabled(offset > 0);
    if (offset)
      batch.mesh.updateIndices(batch.buffer.subarray(0, offset), 0, false);
  };
  try {
    parent.computeWorldMatrix(true);
    const inverse = Matrix.Invert(parent.getWorldMatrix());
    const tileSizeM =
      options.tileSizeM && options.tileSizeM > 0 ? options.tileSizeM : 0;
    const emitBatch = (items: Item[], tileTag = "") => {
      if (!items.length) return;
      const vertices = items.reduce((n, g) => n + verticesOf(g), 0);
      if (
        !vertices ||
        vertices > 1_000_000 ||
        vertexBudget + vertices > 4_000_000 ||
        (!scene.getEngine().getCaps().uintIndices && vertices > 65535)
      )
        return;
      let start = 0;
      const members = items.map(({ mesh, data }) => {
        const member = {
          mesh,
          partId: mesh.metadata?.partId ? String(mesh.metadata.partId) : "",
          start,
          count: data.indices!.length,
        };
        start += member.count;
        return member as (typeof batches)[number]["members"][number];
      });
      const nearIndices = start;
      // The far versions lie behind all near ones.
      const fars = items.flatMap(({ far }, i) => {
        if (!far) return [];
        members[i]!.far = { start, count: far.indices!.length };
        start += far.indices!.length;
        return [far];
      });
      const combined = items[0]!.data;
      if (items.length + fars.length > 1)
        combined.merge(
          [...items.slice(1).map((item) => item.data), ...fars],
          true,
          true,
        );
      const { mesh: source, geom: sourceGeom } = items[0]!;
      const Indices = vertices < 65_535 ? Uint16Array : Uint32Array;
      const indices = Indices.from(combined.indices!);
      // They change with what is shown, so they come below in their own buffer.
      combined.indices = null;
      const batch = createCompactMesh(
        `${prefix}${tileTag}--${source.name}`,
        scene,
        combined,
        { light: hasPackedLight(sourceGeom) ? "keep" : undefined },
      );
      meshes.push(batch);
      batch.parent = parent;
      batch.setIndices(indices, null, true);
      batch.material = source.material ?? sourceGeom.material;
      batch.sideOrientation = sourceGeom.sideOrientation;
      batch.renderingGroupId = source.renderingGroupId;
      batch.layerMask = source.layerMask;
      batch.receiveShadows = source.receiveShadows;
      batch.useVertexColors = sourceGeom.useVertexColors;
      batch.hasVertexAlpha = sourceGeom.hasVertexAlpha;
      batch.isPickable = source.isPickable;
      batch.cullingStrategy = sourceGeom.cullingStrategy;
      batch.isVisible = true;
      const seePlayer =
        source.metadata?.seePlayer ?? sourceGeom.metadata?.seePlayer;
      batch.metadata = {
        role: source.metadata?.role ?? sourceGeom.metadata?.role,
        ...(seePlayer !== undefined ? { seePlayer } : {}),
        nativeBatch: true,
        physicalQualification: "unqualified",
        trianglePlacements: [],
        nativeKeys: [
          ...new Set(items.map(({ mesh }) => mesh.metadata?.nativeKey)),
        ],
      };
      for (const { mesh } of members) {
        if (!acceptedSet.has(mesh)) {
          acceptedSet.add(mesh);
          mesh.isVisible = false;
          controls.set(mesh, (visibility) => {
            const v =
              visibility >= 0.995 ? 1 : visibility <= 0.005 ? 0 : visibility;
            mesh.visibility = v;
            mesh.setEnabled(v > 0);
            mesh.isVisible = v > 0 && v < 1;
            if (mesh.isVisible) returnToScene(mesh);
            if (mesh.isVisible && mesh instanceof Mesh) uploadGeometry(mesh);
          });
        }
      }
      const made: (typeof batches)[number] = {
        mesh: batch,
        members,
        indices,
        buffer: new Indices(nearIndices),
        last: "uninitialized",
        near: true,
      };
      batches.push(made);
      if (fars.length)
        watchDetail(scene, batch, (near) => {
          made.near = near;
          show(made);
        });
      vertexBudget += vertices;
    };
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const valid: { mesh: AbstractMesh; geom: Mesh; matrix: Matrix }[] = [];
      for (const { mesh, geom } of group) {
        const matrix = mesh.computeWorldMatrix(true).multiply(inverse);
        const det = matrix.determinant();
        if (Number.isFinite(det) && det > 1e-12)
          valid.push({ mesh, geom, matrix });
      }
      if (valid.length < 2) continue;
      const totalVertices = valid.reduce(
        (n, g) => n + g.geom.getTotalVertices(),
        0,
      );
      if (
        totalVertices > 1_000_000 ||
        vertexBudget + totalVertices > 4_000_000 ||
        (!tileSizeM &&
          !scene.getEngine().getCaps().uintIndices &&
          totalVertices > 65535)
      )
        continue;
      const extracted = valid.map(({ mesh, geom, matrix }) => {
        const data = VertexData.ExtractFromMesh(geom, true, true);
        transformAuthoredVertices(data, matrix);
        const plain = farOfJoined(geom);
        let far: VertexData | undefined;
        // What it has to say must be the same as in the near version, or it does not join it.
        if (
          plain &&
          ATTR_FIELDS.every(([field]) => !data[field] === !plain[field])
        ) {
          far = plain.clone();
          transformAuthoredVertices(far, matrix);
        }
        return { mesh, geom, data, far };
      });
      const enabledTris = extracted.reduce(
        (n, g) =>
          n + (g.mesh.isEnabled(false) ? (g.data.indices?.length ?? 0) / 3 : 0),
        0,
      );
      if (!tileSizeM || enabledTris < LONG_ROOM_MIN_TRIANGLES) {
        emitBatch(extracted);
        continue;
      }
      let gMinX = Infinity,
        gMaxX = -Infinity,
        gMinZ = Infinity,
        gMaxZ = -Infinity;
      for (const { data } of extracted) {
        const pos = data.positions;
        if (!pos) continue;
        for (let p = 0; p < pos.length; p += 3) {
          const x = pos[p]!;
          const z = pos[p + 2]!;
          if (x < gMinX) gMinX = x;
          if (x > gMaxX) gMaxX = x;
          if (z < gMinZ) gMinZ = z;
          if (z > gMaxZ) gMaxZ = z;
        }
      }
      const spanX = gMaxX - gMinX;
      const spanZ = gMaxZ - gMinZ;
      const longRoom = Math.max(spanX, spanZ) > tileSizeM * 2;
      const minGroupTris = longRoom
        ? LONG_ROOM_MIN_TRIANGLES
        : MIN_TILE_TRIANGLES;
      const minPerTile = longRoom
        ? LONG_ROOM_MIN_TRIS_PER_TILE
        : MIN_TRIS_PER_TILE;
      if (enabledTris < minGroupTris) {
        emitBatch(extracted);
        continue;
      }
      const wantTiles = (span: number) =>
        span > tileSizeM * 1.25 ? Math.max(2, Math.round(span / tileSizeM)) : 1;
      let tilesX = wantTiles(spanX);
      let tilesZ = wantTiles(spanZ);
      while (
        tilesX * tilesZ > 1 &&
        enabledTris / (tilesX * tilesZ) < minPerTile
      ) {
        if (tilesX > 1 && (tilesZ === 1 || spanX / tilesX <= spanZ / tilesZ)) {
          tilesX--;
        } else {
          tilesZ--;
        }
      }
      if (tilesX === 1 && tilesZ === 1) {
        emitBatch(extracted);
        continue;
      }
      const tileMap = new Map<string, Item[]>();
      for (const { mesh, geom, data, far } of extracted) {
        const pos = data.positions;
        const idx = data.indices;
        if (!pos || !idx?.length) continue;
        const perTile = new Map<string, number[]>();
        for (let t = 0; t < idx.length; t += 3) {
          // A thing with a far version stays whole, where its first triangle is.
          const own = far ? 0 : t,
            a = idx[own]! * 3,
            b = idx[own + 1]! * 3,
            c = idx[own + 2]! * 3;
          const cx = (pos[a]! + pos[b]! + pos[c]!) / 3;
          const cz = (pos[a + 2]! + pos[b + 2]! + pos[c + 2]!) / 3;
          const tx = Math.min(
            tilesX - 1,
            Math.max(0, Math.floor(((cx - gMinX) / (spanX || 1)) * tilesX)),
          );
          const tz = Math.min(
            tilesZ - 1,
            Math.max(0, Math.floor(((cz - gMinZ) / (spanZ || 1)) * tilesZ)),
          );
          const key = `:t${tx}_${tz}`;
          let arr = perTile.get(key);
          if (!arr) perTile.set(key, (arr = []));
          arr.push(idx[t]!, idx[t + 1]!, idx[t + 2]!);
        }
        for (const [key, triIndices] of perTile) {
          let bucket = tileMap.get(key);
          if (!bucket) tileMap.set(key, (bucket = []));
          bucket.push({
            mesh,
            geom,
            data: perTile.size === 1 ? data : sliceVertexData(data, triIndices),
            far,
          });
        }
      }
      const slicedEntries = [...tileMap.entries()].map(([tag, bucket]) => ({
        tag,
        bucket,
        vertices: bucket.reduce((n, g) => n + verticesOf(g), 0),
      }));
      const slicedTotal = slicedEntries.reduce((n, e) => n + e.vertices, 0);
      const uintIndices = scene.getEngine().getCaps().uintIndices;
      if (
        vertexBudget + slicedTotal > 4_000_000 ||
        slicedEntries.some(
          (e) => e.vertices > 1_000_000 || (!uintIndices && e.vertices > 65535),
        )
      )
        continue;
      for (const { tag, bucket } of slicedEntries) emitBatch(bucket, tag);
    }
    const update = () => {
      if (!disposed) batches.forEach(show);
    };
    update();
    if (options.leaveScene)
      for (const mesh of acceptedSet) {
        offList.add(mesh);
        scene.removeMesh(mesh);
      }
    // Accepted pieces are never drawn by themselves; these are.
    for (const mesh of sources)
      if (!acceptedSet.has(mesh) && mesh instanceof Mesh) uploadGeometry(mesh);
    const observer = options.manualUpdate
      ? null
      : scene.onBeforeRenderObservable.add(update);
    return {
      meshes,
      update,
      metrics: {
        fallbackMeshes: acceptedSet.size,
        batchMeshes: meshes.length,
        unbatchedMeshes: sources.length - acceptedSet.size,
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        if (observer) scene.onBeforeRenderObservable.remove(observer);
        for (const mesh of acceptedSet) {
          controls.delete(mesh);
          if (!mesh.isDisposed()) mesh.isVisible = true;
          returnToScene(mesh);
        }
        for (const mesh of meshes) mesh.dispose(false, false);
      },
    };
  } catch {
    for (const mesh of acceptedSet) {
      controls.delete(mesh);
      if (!mesh.isDisposed()) mesh.isVisible = true;
    }
    for (const mesh of meshes) mesh.dispose(false, false);
    for (const mesh of sources) if (mesh instanceof Mesh) uploadGeometry(mesh);
    // Unsupported batching cannot replace working native rendering with a failure.
    return {
      meshes: [] as Mesh[],
      update() {},
      metrics: {
        fallbackMeshes: 0,
        batchMeshes: 0,
        unbatchedMeshes: sources.length,
      },
      dispose() {},
    };
  }
}
