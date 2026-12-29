import { inHelmBatch, jointVertices } from "./prefab-ship/helm-detail-batches";
import { glowPalette } from "./ship-glow-palette";
import { createMaskThinner } from "./glow-mask-detail";
import { addBodyShapes } from "./glow-occluders";
import type { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { isRotor } from "./orbital-motion";
const mergeRoles = new Set([
  "hull",
  "roof",
  "floor",
  "wall",
  "equipment",
  "cargo",
]);

type PreviewPatcher = (source: Mesh, objectId: string, hidden: boolean) => void;
const previewPatchers = new WeakMap<Mesh, Set<PreviewPatcher>>();
const previewPatchedGeometries = new WeakSet<
  import("@babylonjs/core/Meshes/geometry").Geometry
>();

// A room cut can replace the GPU index contents without changing the count.
export const changedGlowCuts = new WeakSet<AbstractMesh>();

/** Meshes a visitor is not shown because their room is hidden. The merged masks still cover them:
 * the room cull shortens those masks itself, so opening a door never rebuilds them. */
const hiddenByRoom = new WeakSet<AbstractMesh>();
export function setHiddenByRoom(mesh: AbstractMesh, hidden: boolean) {
  if (hidden) hiddenByRoom.add(mesh);
  else hiddenByRoom.delete(mesh);
}
export const isHiddenByRoom = (mesh: AbstractMesh) => hiddenByRoom.has(mesh);

/** Replace a geometry's index buffer with the same contents without rebuilding the masks. */
export function keepGlowMask(
  geometry: import("@babylonjs/core/Meshes/geometry").Geometry,
  apply: () => void,
) {
  previewPatchedGeometries.add(geometry);
  try {
    apply();
  } finally {
    previewPatchedGeometries.delete(geometry);
  }
}

/** Hide or restore one placement's triangles during a transient drag preview
 * without invalidating or rebuilding the whole ship's merged glow masks. */
export function withGlowPreviewIndexPatch(
  mesh: Mesh,
  objectId: string,
  hidden: boolean,
  apply: () => void,
) {
  const geometry = mesh.geometry;
  if (geometry) previewPatchedGeometries.add(geometry);
  try {
    apply();
  } finally {
    if (geometry) previewPatchedGeometries.delete(geometry);
  }
  const patchers = previewPatchers.get(mesh);
  if (patchers) for (const patch of patchers) patch(mesh, objectId, hidden);
}

export interface GlowPlacementRange {
  start: number;
  count: number;
  placementId: string;
  sourceMeshId: number;
}

/** Authored batches have several placement identities instead of a single partId.
 * Require complete, ordered triangle coverage before admitting the static surface. */
function placementRanges(
  mesh: AbstractMesh,
  prior?: readonly GlowPlacementRange[],
): readonly GlowPlacementRange[] | undefined {
  const sourceMeshId = mesh.uniqueId;
  // Generated ship surfaces have role ranges but no single placement.
  // Their mesh ID identifies the complete generated batch in this mask.
  const placementId =
    mesh.metadata?.partId ??
    mesh.metadata?.authoredAccessDoor?.id ??
    (mesh.metadata?.shipSurfaceCharts && mesh.metadata.roleRanges?.length
      ? mesh.id
      : undefined);
  if (typeof placementId === "string" && placementId) {
    const count = mesh.getTotalIndices() / 3;
    if (
      prior?.length === 1 &&
      prior[0].placementId === placementId &&
      prior[0].sourceMeshId === sourceMeshId &&
      prior[0].count === count
    )
      return prior;
    return [
      {
        start: 0,
        count,
        placementId,
        sourceMeshId,
      },
    ];
  }
  const authored = mesh.metadata?.authoredStudy;
  if (
    typeof authored?.materialKey !== "string" ||
    !authored.materialKey ||
    !Array.isArray(authored.placementRanges) ||
    !authored.placementRanges.length
  )
    return;
  let cursor = 0;
  let ranges: GlowPlacementRange[] | undefined;
  let used = 0;
  for (const range of authored.placementRanges) {
    if (
      !range ||
      typeof range.object !== "string" ||
      !range.object ||
      typeof range.piece !== "string" ||
      !range.piece ||
      typeof range.role !== "string" ||
      !range.role ||
      typeof range.material !== "string" ||
      !range.material ||
      !Number.isSafeInteger(range.indexStart) ||
      range.indexStart !== cursor ||
      !Number.isSafeInteger(range.indexCount) ||
      range.indexCount < 0 ||
      range.indexCount % 3 !== 0
    )
      return;
    // A placement fully clipped away by a mitre or hatch recess owns
    // no triangles. Its cursor must still be exact. Don't send the rest
    // of a large, otherwise valid hull batch through the lit mesh path.
    if (!range.indexCount) continue;
    const old = prior?.[used];
    if (
      !ranges &&
      (!old ||
        old.start !== cursor / 3 ||
        old.count !== range.indexCount / 3 ||
        old.placementId !== range.object ||
        old.sourceMeshId !== sourceMeshId)
    )
      ranges = prior?.slice(0, used) ?? [];
    used++;
    ranges?.push({
      start: cursor / 3,
      count: range.indexCount / 3,
      placementId: range.object,
      sourceMeshId,
    });
    cursor += range.indexCount;
  }
  if (cursor !== mesh.getTotalIndices()) return;
  return (
    ranges ?? (prior?.length === used ? prior : (prior?.slice(0, used) ?? []))
  );
}
function placementRangesEqual(
  a: readonly GlowPlacementRange[] | undefined,
  b: readonly GlowPlacementRange[] | undefined,
) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i],
      y = b[i];
    if (
      x.start !== y.start ||
      x.count !== y.count ||
      x.placementId !== y.placementId ||
      x.sourceMeshId !== y.sourceMeshId
    )
      return false;
  }
  return true;
}

/** The merged corners and triangles of one mask, and what they were made of. */
interface BuiltMask {
  luminous: boolean;
  sources: { mesh: Mesh; geometry: unknown; version: number; place?: Matrix }[];
  positions: VertexData["positions"];
  indices: Uint16Array | Uint32Array;
  uvs: VertexData["uvs"];
  ranges: readonly GlowPlacementRange[];
}
/** A ship on its way gives the same part another last digit in every frame. */
const samePlace = (a?: Matrix, b?: Matrix) => {
  if (!a || !b) return a === b;
  for (let i = 0; i < 16; i++)
    if (Math.abs(a.m[i]! - b.m[i]!) > (i < 12 ? 1e-5 : 1e-4)) return false;
  return true;
};

/** The black mask only reads position. Share corners split for UVs and normals
 * in the lit mesh. Keep the index stream in triangle order for placement lookup.
 * Compare the actual float32 coordinates, with no rounding tolerance at seams. */
function compactMask(data: Pick<VertexData, "positions" | "indices">) {
  const positions = data.positions as Float32Array;
  const bits = new Uint32Array(positions.buffer);
  const count = positions.length / 3;
  const slots = new Uint32Array(2 ** Math.ceil(Math.log2(count * 2)));
  const mask = slots.length - 1;
  const remap = new Uint32Array(count);
  let used = 0;
  for (let i = 0; i < count; i++) {
    const k = i * 3,
      x = bits[k],
      y = bits[k + 1],
      z = bits[k + 2];
    const hash =
      Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    // Mix the exponent and high mantissa bits of grid-aligned coordinates.
    const mixed = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    let slot = (mixed ^ (mixed >>> 13)) & mask;
    while (slots[slot]) {
      const a = (slots[slot] - 1) * 3;
      if (bits[a] === x && bits[a + 1] === y && bits[a + 2] === z) break;
      slot = (slot + 1) & mask;
    }
    if (!slots[slot]) {
      const a = used * 3;
      bits[a] = x;
      bits[a + 1] = y;
      bits[a + 2] = z;
      slots[slot] = ++used;
    }
    remap[i] = slots[slot] - 1;
  }
  const indices = data.indices!;
  const packed =
    used < 65536
      ? new Uint16Array(indices.length)
      : new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) packed[i] = remap[indices[i]];
  data.indices = packed;
  data.positions = positions.slice(0, used * 3);
}

// orbital-parts drives every finish of a mounted joint with the same pivot,
// displacement and quaternion. Keep each mount independent and fall back to
// the original surfaces if any finish ever moves independently.
function sameJointPose(group: readonly Mesh[]) {
  const first = group[0];
  for (let i = 1; i < group.length; i++) {
    const m = group[i];
    if (
      m.parent !== first.parent ||
      !m.position.equals(first.position) ||
      !m.scaling.equals(first.scaling) ||
      !m.rotation.equals(first.rotation) ||
      !m.getPivotMatrix().equals(first.getPivotMatrix()) ||
      (m.rotationQuaternion !== first.rotationQuaternion &&
        (!first.rotationQuaternion ||
          !m.rotationQuaternion?.equals(first.rotationQuaternion)))
    )
      return false;
  }
  return true;
}

/** Offscreen-only copies. Original surfaces, materials and picking stay untouched. */
export function createShipGlowOccluders(
  scene: Scene,
  root: TransformNode,
  layer: GlowLayer,
  batchMask = false,
  detail?: { readonly active: boolean; sources: ReadonlySet<AbstractMesh> },
) {
  const caps = scene.getEngine().getCaps();
  let emitters = new Set<AbstractMesh>();
  const palettes: ReturnType<typeof glowPalette>[] = [];
  let sources: AbstractMesh[] = [],
    proxies: Mesh[] = [],
    retained: AbstractMesh[] = [];
  let dirty = true,
    disposed = false;
  // Only the tactical tier can park and restore this whole group.
  // Ordinary visibility changes still invalidate individual source ranges.
  const fullHullMasks = new Set<Mesh>();
  let parked = false;
  // Both authored views are immutable siblings. Keep each mask attached
  // to its own bank so switching the parent needs no CPU mesh merge, vertex
  // compaction or GPU allocation. A hidden individual source still invalidates.
  function viewBank(m: AbstractMesh) {
    const p = m.parent;
    return batchMask &&
      p instanceof TransformNode &&
      p.name.startsWith("authored-template:") &&
      p.parent === root
      ? p
      : undefined;
  }
  function visibleForBake(m: AbstractMesh) {
    const bank = viewBank(m);
    return (
      (m.isVisible || hiddenByRoom.has(m)) &&
      (m.isEnabled(!bank) ||
        (parked && detail?.sources.has(m) && (!!bank || m.parent?.isEnabled())))
    );
  }
  // A merged hull mesh lists hundreds of placements. A change comes with a new
  // list or another triangle count. Each frame reads the whole list of one mesh
  // only, in turn, so an edit in place is seen as well.
  let turn = 0;
  const checkedRanges = new WeakMap<
    AbstractMesh,
    {
      list: readonly unknown[];
      length: number;
      materialKey: unknown;
      indices: number;
      ranges: readonly GlowPlacementRange[] | undefined;
    }
  >();
  function rangesOf(
    mesh: AbstractMesh,
    prior: readonly GlowPlacementRange[] | undefined,
    whole: boolean,
  ): readonly GlowPlacementRange[] | undefined {
    const meta = mesh.metadata;
    const list: unknown = meta?.authoredStudy?.placementRanges;
    if (
      !Array.isArray(list) ||
      meta.partId !== undefined ||
      meta.authoredAccessDoor ||
      meta.shipSurfaceCharts
    )
      return placementRanges(mesh, prior);
    const indices = mesh.getTotalIndices(),
      materialKey: unknown = meta.authoredStudy.materialKey,
      known = checkedRanges.get(mesh);
    if (
      !whole &&
      known &&
      known.list === list &&
      known.length === list.length &&
      known.materialKey === materialKey &&
      known.indices === indices
    )
      return known.ranges;
    const ranges = placementRanges(mesh, prior);
    checkedRanges.set(mesh, {
      list,
      length: list.length,
      materialKey,
      indices,
      ranges,
    });
    return ranges;
  }
  const retainedSet = new Set<AbstractMesh>();
  const movingMasks: { mesh: Mesh; move: () => boolean }[] = [];
  const rigidGroups: Mesh[][] = [];
  const geometryCallbacks = new Map<
    import("@babylonjs/core/Meshes/geometry").Geometry,
    {
      previous: import("@babylonjs/core/Meshes/geometry").Geometry["onGeometryUpdated"];
      callback: import("@babylonjs/core/Meshes/geometry").Geometry["onGeometryUpdated"];
    }
  >();
  type SourceState = {
    isMesh: boolean;
    enabled: boolean;
    joint: unknown;
    jointParent: unknown;
    eligible: boolean;
    material: unknown;
    geometry: unknown;
    indices: number;
    role: unknown;
    deckId: unknown;
    partId: unknown;
    placements: readonly GlowPlacementRange[] | undefined;
    region: unknown;
    group: number;
    orientation: number;
    cull: boolean | undefined;
    cullBack: boolean | undefined;
    depth: number | undefined;
    disableDepthWrite: boolean | undefined;
    alpha: number | undefined;
    visibility: number;
    parent: unknown;
    receives: boolean;
    bankIndex: number;
  };
  const stateList: (SourceState | undefined)[] = [];
  type BankState = { node: TransformNode; enabled: boolean };
  const bankStates: BankState[] = [];
  const bankIndexByNode = new Map<TransformNode, number>();
  function registerBank(node: TransformNode): number {
    let idx = bankIndexByNode.get(node);
    if (idx === undefined) {
      idx = bankStates.length;
      bankStates.push({
        node,
        enabled: !node.isDisposed() && node.isEnabled(false),
      });
      bankIndexByNode.set(node, idx);
    }
    return idx;
  }
  type MatCheck = {
    mat: Material;
    bankIndex: number;
    cull: boolean;
    cullBack: boolean;
    depth: number;
    disableDepthWrite: boolean;
    alpha: number;
  };
  const matChecks: MatCheck[] = [];
  const matCheckMap = new Map<Material, MatCheck>();
  function trackMaterial(mat: Material | null, bankIndex: number) {
    if (!mat) return;
    let entry = matCheckMap.get(mat);
    if (!entry) {
      entry = {
        mat,
        bankIndex,
        cull: mat.backFaceCulling,
        cullBack: mat.cullBackFaces,
        depth: mat.depthFunction,
        disableDepthWrite: mat.disableDepthWrite,
        alpha: mat.alpha,
      };
      matCheckMap.set(mat, entry);
      matChecks.push(entry);
    } else {
      if (entry.bankIndex !== bankIndex) entry.bankIndex = -1;
      entry.cull = mat.backFaceCulling;
      entry.cullBack = mat.cullBackFaces;
      entry.depth = mat.depthFunction;
      entry.disableDepthWrite = mat.disableDepthWrite;
      entry.alpha = mat.alpha;
    }
  }
  type TransformState = {
    node: TransformNode;
    parent: unknown;
    bankIndex: number;
    px: number;
    py: number;
    pz: number;
    sx: number;
    sy: number;
    sz: number;
    rx: number;
    ry: number;
    rz: number;
    qx: number;
    qy: number;
    qz: number;
    qw: number;
    hasQ: boolean;
  };
  const transformList: TransformState[] = [];
  const transformSet = new Set<TransformNode>();
  const parentEnabledCache = new Map<TransformNode | null, boolean>();
  const oldList = layer.mainTexture.renderList,
    oldCustom = layer.mainTexture.getCustomRenderList;
  const materials = new Map<string, StandardMaterial>();
  const renderList: AbstractMesh[] = [];
  const batched = new Set<AbstractMesh>();
  const proxySet = new Set<AbstractMesh>();
  const patchedRanges = new Map<string, Uint16Array | Uint32Array>();
  const proxyIndicesMap = new WeakMap<
    Mesh,
    { data: Uint16Array | Uint32Array; updatable: boolean }
  >();
  /** Masks of standing parts; lamps and moving parts keep every triangle. */
  const still: Mesh[] = [];
  const thinner = batchMask
    ? createMaskThinner(
        // The lamps of the other view are never seen together with this mask.
        (mask) =>
          [...emitters].filter((lamp) => {
            const bank = viewBank(lamp);
            return !lamp.isDisposed() && (!bank || bank === mask.parent);
          }),
        (mask) => {
          proxyIndicesMap.delete(mask);
          maskDirty = true;
        },
        () => {
          const camera = scene.activeCamera;
          if (!(camera instanceof ArcRotateCamera)) return 0;
          return (
            (2 * camera.radius * Math.tan(camera.fov / 2)) /
            layer.mainTexture.getSize().height
          );
        },
      )
    : undefined;
  // A lamp with a new material, or one part more, concerns one mask of about twenty.
  // The others come from here instead of being merged again.
  const built = new Map<string, BuiltMask>();
  const uploaded: {
    positions: BuiltMask["positions"];
    geometry: Mesh["geometry"];
  }[] = [];
  const geometryVersions = new WeakMap<object, number>();
  const registeredPatchSources: Mesh[] = [];
  const patchPreviewPlacement: PreviewPatcher = (source, objectId, hidden) => {
    if (disposed || dirty) return;
    const sourceId = source.uniqueId;
    let patched = false;
    for (let pi = 0; pi < proxies.length; pi++) {
      const proxy = proxies[pi];
      if (proxy.isDisposed()) continue;
      const ranges = proxy.metadata?.trianglePlacements as
        GlowPlacementRange[] | undefined;
      if (!ranges?.length) continue;
      let matching: GlowPlacementRange[] | undefined;
      for (let ri = 0; ri < ranges.length; ri++) {
        const r = ranges[ri];
        if (r.sourceMeshId === sourceId && r.placementId === objectId) {
          matching ??= [];
          matching.push(r);
        }
      }
      if (!matching) continue;
      let entry = proxyIndicesMap.get(proxy);
      if (!entry) {
        const raw = proxy.getIndices();
        if (!raw) {
          dirty = true;
          return;
        }
        const data =
          raw instanceof Uint16Array
            ? new Uint16Array(raw)
            : new Uint32Array(raw);
        entry = { data, updatable: false };
        proxyIndicesMap.set(proxy, entry);
      }
      const data = entry.data;
      let changed = false;
      for (let mi = 0; mi < matching.length; mi++) {
        const r = matching[mi];
        const start = r.start * 3;
        const end = start + r.count * 3;
        if (end > data.length) {
          dirty = true;
          return;
        }
        const rangeKey = `${proxy.uniqueId}:${r.start}:${r.count}`;
        if (hidden) {
          if (!patchedRanges.has(rangeKey))
            patchedRanges.set(rangeKey, data.slice(start, end));
          const anchor = data[start];
          for (let i = start; i < end; i++) data[i] = anchor;
          changed = true;
        } else {
          const saved = patchedRanges.get(rangeKey);
          if (saved) {
            data.set(saved, start);
            patchedRanges.delete(rangeKey);
            changed = true;
          }
        }
      }
      if (changed) {
        if (entry.updatable) {
          proxy.updateIndices(data);
        } else {
          proxy.setIndices(data, null, true);
          entry.updatable = true;
        }
        patched = true;
      }
    }
    if (patched) maskDirty = true;
  };
  const unregisterPatchSources = () => {
    for (let i = 0; i < registeredPatchSources.length; i++) {
      const mesh = registeredPatchSources[i];
      const set = previewPatchers.get(mesh);
      if (set) {
        set.delete(patchPreviewPlacement);
        if (!set.size) previewPatchers.delete(mesh);
      }
    }
    registeredPatchSources.length = 0;
    patchedRanges.clear();
  };
  const ownedList: AbstractMesh[] = [];
  // Explicit RTT lists bypass the main camera's layer mask. Proxy layer 0 never
  // enters the main pass or its picking/lighting/shadow lists.
  layer.mainTexture.renderList = ownedList;
  const customRenderList: NonNullable<
    typeof layer.mainTexture.getCustomRenderList
  > = (face, current, length) => {
    renderList.length = 0;
    const active = scene.getActiveMeshes();
    const previous = oldCustom?.(
      face,
      oldList ?? current,
      oldList?.length ?? length,
    );
    const candidates = previous ?? active.data;
    const count = previous ? previous.length : active.length;
    // Included meshes can arrive after set(): actor masks and firing exhaust
    // belong to independent owners. Exclude only surfaces replaced by a proxy.
    for (let i = 0; i < count; i++) {
      const mesh = candidates[i];
      if (
        !mesh.metadata?.helmBatch &&
        !batched.has(mesh) &&
        !proxySet.has(mesh) &&
        (retainedSet.has(mesh) || layer.hasMesh(mesh))
      )
        renderList.push(mesh);
    }
    // Sources hidden from the camera are absent from its active mesh list.
    // Preserve their independent mask draws unless a glow proxy owns them.
    for (const source of retained)
      if (inHelmBatch(source) && !renderList.includes(source))
        renderList.push(source);
    // Joined people are no part of the picture that the active meshes are.
    if (!previous) addBodyShapes(layer, renderList);
    wasDynamic = renderList.length > 0;
    for (const proxy of proxies)
      if (proxy.isEnabled() && (!parked || !fullHullMasks.has(proxy)))
        renderList.push(proxy);
    return renderList;
  };
  layer.mainTexture.getCustomRenderList = customRenderList;
  // Native pressure doors consist of rigid GLB primitives. Bind their black
  // masks to the immediate moving parent so cycling never rebakes the hull.
  function maskParent(mesh: AbstractMesh) {
    return mesh.metadata?.authoredAccessDoor &&
      mesh.parent instanceof TransformNode
      ? mesh.parent
      : (viewBank(mesh) ?? root);
  }
  function eligible(
    mesh: AbstractMesh,
    placements = placementRanges(mesh),
  ): mesh is Mesh {
    if (
      !(mesh instanceof Mesh) ||
      // Generated surfaces already form a few large per-view draws. Their
      // own enabled flags change on each switch, unlike authored banks.
      (batchMask &&
        mesh.metadata?.shipSurfaceCharts &&
        mesh.metadata?.roleRanges) ||
      // Only a single authored placement can share a moving mask.
      (mesh.metadata?.authoredAccessDoor &&
        (!batchMask ||
          mesh.material?.clipPlane ||
          maskParent(mesh) === root)) ||
      (mesh.metadata?.orbitalJoint &&
        (!batchMask ||
          !placements?.length ||
          !mesh.metadata.authoredStudy?.placementRanges?.length ||
          mesh.metadata.authoredStudy.placementRanges.some(
            (p: { object: string }) => p.object !== placements[0].placementId,
          ) ||
          mesh.material?.clipPlane)) ||
      isRotor(mesh.material?.name) ||
      mesh.hasThinInstances ||
      !placements?.length ||
      !mergeRoles.has(mesh.metadata?.role) ||
      mesh.skeleton ||
      mesh.morphTargetManager ||
      mesh.bakedVertexAnimationManager ||
      mesh.animations.length > 0 ||
      mesh.hasVertexAlpha ||
      mesh.visibility !== 1 ||
      mesh.billboardMode !== 0
    )
      return false;
    const mat = mesh.material;
    if (!mat) return false;
    const className = mat.getClassName();
    if (
      (className !== "PBRMaterial" && className !== "StandardMaterial") ||
      mat.disableDepthWrite ||
      mat.fillMode !== 0 ||
      mat.stencil.enabled ||
      mat.needAlphaBlendingForMesh(mesh) ||
      mat.needAlphaTestingForMesh(mesh) ||
      mat.alpha !== 1 ||
      mat.zOffset !== 0 ||
      mat.zOffsetUnits !== 0
    )
      return false;
    const emission = mat as typeof mat & {
      emissiveTexture?: unknown;
      emissiveColor?: Color3;
      emissiveIntensity?: number;
    };
    if (emitters.has(mesh)) {
      if (
        !mesh.metadata?.authoredStudy ||
        emission.emissiveTexture ||
        mesh.subMeshes.length !== 1
      )
        return false;
    } else if (
      (emission.emissiveIntensity ?? 1) !== 0 &&
      emission.emissiveColor &&
      (emission.emissiveColor.r !== 0 ||
        emission.emissiveColor.g !== 0 ||
        emission.emissiveColor.b !== 0)
    )
      return false;
    let parent = mesh.parent;
    while (parent && parent !== root) parent = parent.parent;
    return parent === root && mesh.getTotalIndices() > 0;
  }
  function releaseGeometryCallbacks() {
    for (const [geometry, { previous, callback }] of geometryCallbacks)
      if (geometry.onGeometryUpdated === callback)
        geometry.onGeometryUpdated = previous;
    geometryCallbacks.clear();
  }
  function clear() {
    unregisterPatchSources();
    thinner?.clear();
    for (const palette of palettes) palette.dispose();
    palettes.length = 0;
    for (const proxy of proxies) {
      layer.removeIncludedOnlyMesh(proxy);
      // It is gone already when its half of the ship was replaced.
      if (proxy.metadata?.glowPalette)
        (proxy.material as StandardMaterial).emissiveTexture = null;
      proxy.dispose(false, false);
    }
    fullHullMasks.clear();
    proxySet.clear();
    proxies = [];
    still.length = 0;
    uploaded.length = 0;
    movingMasks.length = 0;
  }
  function rememberTransforms() {
    transformList.length = 0;
    transformSet.clear();
    const transformByNode = new Map<TransformNode, TransformState>();
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (
        batched.has(source) &&
        !source.isDisposed() &&
        !source.metadata?.orbitalJoint
      ) {
        const bank = viewBank(source);
        const bankIndex = bank ? registerBank(bank) : -1;
        const stop = maskParent(source);
        for (
          let node: TransformNode | null = source;
          node && node !== stop;
          node = node.parent as TransformNode | null
        ) {
          const existing = transformByNode.get(node);
          if (existing) {
            if (existing.bankIndex !== bankIndex) existing.bankIndex = -1;
            break;
          }
          transformSet.add(node);
          const entry: TransformState = {
            node,
            parent: node.parent,
            bankIndex,
            px: Number.NaN,
            py: Number.NaN,
            pz: Number.NaN,
            sx: Number.NaN,
            sy: Number.NaN,
            sz: Number.NaN,
            rx: Number.NaN,
            ry: Number.NaN,
            rz: Number.NaN,
            qx: Number.NaN,
            qy: Number.NaN,
            qz: Number.NaN,
            qw: Number.NaN,
            hasQ: false,
          };
          transformByNode.set(node, entry);
          transformList.push(entry);
        }
      }
    }
  }
  let steadyFrame = 0;
  function moved(full = true) {
    let changed = false,
      reparented = false;
    const stride = steadyFrame & 7;
    for (let i = 0; i < transformList.length; i++) {
      if (!full && (i & 7) !== stride) continue;
      const s = transformList[i];
      if (!full && s.bankIndex >= 0 && !bankStates[s.bankIndex].enabled)
        continue;
      const node = s.node;
      if (node.isDisposed()) continue;
      const q = node.rotationQuaternion;
      const pos = node.position,
        scl = node.scaling,
        rot = node.rotation;
      const qx = q ? q.x : 0,
        qy = q ? q.y : 0,
        qz = q ? q.z : 0,
        qw = q ? q.w : 0,
        hasQ = !!q;
      if (
        s.parent !== node.parent ||
        s.px !== pos.x ||
        s.py !== pos.y ||
        s.pz !== pos.z ||
        s.sx !== scl.x ||
        s.sy !== scl.y ||
        s.sz !== scl.z ||
        s.rx !== rot.x ||
        s.ry !== rot.y ||
        s.rz !== rot.z ||
        s.qx !== qx ||
        s.qy !== qy ||
        s.qz !== qz ||
        s.qw !== qw ||
        s.hasQ !== hasQ
      ) {
        if (s.parent !== node.parent) {
          reparented = true;
          s.parent = node.parent;
        }
        s.px = pos.x;
        s.py = pos.y;
        s.pz = pos.z;
        s.sx = scl.x;
        s.sy = scl.y;
        s.sz = scl.z;
        s.rx = rot.x;
        s.ry = rot.y;
        s.rz = rot.z;
        s.qx = qx;
        s.qy = qy;
        s.qz = qz;
        s.qw = qw;
        s.hasQ = hasQ;
        changed = true;
      }
    }
    if (reparented) rememberTransforms();
    for (let i = 0; i < rigidGroups.length; i++)
      if (!sameJointPose(rigidGroups[i])) return true;
    return changed;
  }
  /** Barrels, dishes and the lamps on them are one mask, which follows each of them (#766). */
  function sharedJoint(m: Mesh) {
    return (
      batchMask &&
      m.metadata.orbitalJoint &&
      m.parent instanceof TransformNode &&
      sources.length <= caps.maxTextureSize
    );
  }
  function mergeMask(
    group: readonly Mesh[],
    inverse: Matrix | undefined,
    luminous: boolean,
  ) {
    const data = new VertexData();
    // Pre-size the two immutable banks. Avoid allocating a boxed copy of
    // every triangle and growing another list while merging the ship.
    const vertices = group.reduce((sum, m) => sum + m.getTotalVertices(), 0);
    const positions = new Float32Array(vertices * 3);
    const indices = new Uint32Array(
      group.reduce((sum, m) => sum + m.getTotalIndices(), 0),
    );
    data.positions = positions;
    data.indices = indices;
    let offset = 0,
      cursor = 0;
    const ranges: GlowPlacementRange[] = [];
    const uv: number[] = [];
    let slot = 0;
    for (const source of group) {
      if (luminous) {
        const u = (slot++ + 0.5) / group.length;
        for (let v = 0; v < source.getTotalVertices(); v++) uv.push(u, 0.5);
      }
      const points = source.getVerticesData("position")!,
        triangles = source.getIndices()!;
      positions.set(points, offset * 3);
      for (let i = 0; i < triangles.length; i++)
        indices[cursor + i] = triangles[i] + offset;
      if (inverse) {
        // Transform only owned slices. Babylon flips triangle winding for mirrors.
        const part = new VertexData();
        part.positions = positions.subarray(
          offset * 3,
          offset * 3 + points.length,
        );
        part.indices = indices.subarray(cursor, cursor + triangles.length);
        part.transform(source.computeWorldMatrix(true).multiply(inverse));
      }
      const start = cursor / 3;
      for (const range of placementRanges(source)!)
        ranges.push({ ...range, start: start + range.start });
      cursor += triangles.length;
      offset += points.length / 3;
    }
    if (luminous) data.uvs = uv;
    return {
      positions: data.positions,
      indices: data.indices as Uint32Array,
      uvs: data.uvs,
      ranges,
    };
  }
  function builtMask(
    key: string,
    group: readonly Mesh[],
    inverse: Matrix | undefined,
    luminous: boolean,
    /** Its corners move with their sources, so they keep the order of those. */
    moving: boolean,
  ): BuiltMask {
    const sources = group.map((mesh) => ({
      mesh,
      geometry: mesh.geometry,
      version: geometryVersions.get(mesh.geometry!) ?? 0,
      place: inverse && mesh.computeWorldMatrix(true).multiply(inverse),
    }));
    const old = built.get(key);
    if (
      old?.luminous === luminous &&
      old.sources.length === sources.length &&
      old.sources.every((was, i) => {
        const is = sources[i]!;
        return (
          was.mesh === is.mesh &&
          was.geometry === is.geometry &&
          was.version === is.version &&
          samePlace(was.place, is.place)
        );
      })
    ) {
      // Who owns which triangles can change without a new geometry.
      let start = 0;
      const ranges = group.flatMap((mesh) => {
        const own = placementRanges(mesh)!.map((range) => ({
          ...range,
          start: start + range.start,
        }));
        start += mesh.getTotalIndices() / 3;
        return own;
      });
      return { ...old, ranges };
    }
    const made = mergeMask(group, inverse, luminous);
    if (!luminous && !moving) compactMask(made);
    const mask = { luminous, sources, ...made };
    built.set(key, mask);
    return mask;
  }
  function rebuild(keep: boolean) {
    batched.clear();
    rigidGroups.length = 0;
    const pending: {
      key: string;
      group: Mesh[];
      parent: Mesh["parent"];
      moving: boolean;
      luminous: boolean;
      made: BuiltMask;
    }[] = [];
    retained = [];
    retainedSet.clear();
    const groups = new Map<string, Mesh[]>();
    for (const source of sources) {
      if (source.isDisposed()) continue;
      if (!eligible(source)) {
        retained.push(source);
        retainedSet.add(source);
        continue;
      }
      if (!visibleForBake(source)) continue;
      const mat = source.material!;
      const joint = source.metadata.orbitalJoint;
      const key = JSON.stringify([
        sharedJoint(source)
          ? ["joints", source.parent!.uniqueId]
          : joint
            ? [
                source.parent?.uniqueId,
                source.metadata.authoredStudy.placementRanges[0].object,
                joint,
              ]
            : maskParent(source).uniqueId,
        source.metadata.role,
        source.metadata.deckId ?? null,
        // Mask shading has no local light receivers. Main pass links are unchanged.
        batchMask
          ? null
          : (source.metadata.authoredStudy?.receiverRegion ?? null),
        // A joint's solid finishes and lamps share one transform. Use
        // black texels for the solid parts in the same glow mask.
        joint && sources.length <= caps.maxTextureSize
          ? null
          : emitters.has(source),
        detail?.sources.has(source),
        source.renderingGroupId,
        source.sideOrientation,
        mat.backFaceCulling,
        mat.cullBackFaces,
        mat.depthFunction,
        source.receiveShadows,
      ]);
      const group = groups.get(key) ?? [];
      group.push(source);
      groups.set(key, group);
      batched.add(source);
    }
    for (const source of sources)
      if (
        eligible(source) &&
        source.geometry &&
        !geometryCallbacks.has(source.geometry)
      ) {
        const geometry = source.geometry,
          previous = geometry.onGeometryUpdated;
        const callback: typeof previous = (geometry, kind) => {
          previous?.(geometry, kind);
          geometryVersions.set(
            geometry,
            (geometryVersions.get(geometry) ?? 0) + 1,
          );
          if (!previewPatchedGeometries.has(geometry)) dirty = true;
        };
        geometry.onGeometryUpdated = callback;
        geometryCallbacks.set(geometry, { previous, callback });
      }
    for (const key of built.keys()) if (!groups.has(key)) built.delete(key);
    for (const [key, group] of groups) {
      const joint = group[0].metadata.orbitalJoint;
      const moving = sharedJoint(group[0]);
      if (joint && !moving) {
        if (group.length < 2 || !sameJointPose(group)) {
          for (const source of group) {
            retained.push(source);
            retainedSet.add(source);
            batched.delete(source);
          }
          continue;
        }
        rigidGroups.push(group);
      }
      // Helm masks span multiple independent pivots in their common bank.
      // Elsewhere a rigid group inherits the pose of its first finish.
      const parent = moving
        ? group[0].parent
        : joint
          ? group[0]
          : maskParent(group[0]);
      const inverse = joint
        ? undefined
        : Matrix.Invert(parent!.computeWorldMatrix(true));
      const luminous = group.some((source) => emitters.has(source));
      const made = builtMask(key, group, inverse, luminous, !!moving);
      pending.push({ key, group, parent, moving: !!moving, luminous, made });
    }
    // A camera batch or another separately drawn part can change the source
    // list without changing a single mask. builtMask already checked sources,
    // versions and poses. Require the same order, exact (unthinned) buffers
    // and triangle owners before keeping all the live proxies together.
    if (
      keep &&
      pending.length === proxies.length &&
      pending.every(({ parent, made }, i) => {
        const proxy = proxies[i]!,
          live = uploaded[i]!;
        return (
          !proxy.isDisposed() &&
          proxy.parent === parent &&
          live.positions === made.positions &&
          live.geometry === proxy.geometry &&
          placementRangesEqual(proxy.metadata.trianglePlacements, made.ranges)
        );
      })
    ) {
      rememberTransforms();
      moved();
      dirty = false;
      thinner?.start(still);
      return;
    }
    clear();
    for (const { key, group, parent, moving, luminous, made } of pending) {
      const data = new VertexData();
      data.positions = made.positions;
      // Room by room and in a preview, triangles are taken out of the list.
      data.indices = made.indices.slice();
      if (made.uvs) data.uvs = made.uvs;
      const ranges = made.ranges.map((range) => ({ ...range }));
      const source = group[0],
        mat = source.material!;
      let black = materials.get(key);
      if (!black) {
        black = new StandardMaterial("glow-occlusion", scene);
        black.disableLighting = true;
        black.diffuseColor = Color3.Black();
        black.emissiveColor = Color3.Black();
        black.backFaceCulling = mat.backFaceCulling;
        black.cullBackFaces = mat.cullBackFaces;
        black.depthFunction = mat.depthFunction;
        materials.set(key, black);
      }
      black.emissiveColor.set(0, 0, 0);
      const proxy = new Mesh("ship-glow-occluder", scene);
      proxy.metadata = {
        role: "proxy",
        glowOccluder: true,
        staticMaterial: true,
        structuralRole: source.metadata.role,
        deckId: source.metadata.deckId,
        trianglePlacements: ranges,
      };
      if (luminous) {
        const palette = glowPalette(layer, group);
        palettes.push(palette);
        proxy.metadata.glowPalette = true;
        black.emissiveTexture = palette.texture;
        black.emissiveColor.set(1, 1, 1);
      } else if (!moving) still.push(proxy);
      data.applyToMesh(proxy);
      proxy.parent = parent;
      if (moving)
        movingMasks.push({
          mesh: proxy,
          move: jointVertices(proxy, group, false, true),
        });
      proxy.material = black;
      proxy.layerMask = 0;
      // Only the glow draws it, with a shader of its own. Whoever asks whether the ship is ready would
      // build the shader of its paint, which no picture ever uses.
      proxy.isReady = () => true;
      proxy.isPickable = false;
      proxy.sideOrientation = source.sideOrientation;
      proxy.renderingGroupId = source.renderingGroupId;
      if (detail?.sources.has(source)) fullHullMasks.add(proxy);
      uploaded.push({ positions: made.positions, geometry: proxy.geometry });
      proxies.push(proxy);
      proxySet.add(proxy);
      layer.addIncludedOnlyMesh(proxy);
    }
    for (const source of batched) {
      if (source instanceof Mesh && !source.isDisposed()) {
        let set = previewPatchers.get(source);
        if (!set) {
          set = new Set();
          previewPatchers.set(source, set);
        }
        set.add(patchPreviewPlacement);
        registeredPatchSources.push(source);
      }
    }
    rememberTransforms();
    moved();
    dirty = false;
    thinner?.start(still);
  }
  // Decide at Babylon's mask request, after the active list is available
  // (including frozen flight lists). Keep the existing lamp sample cadence.
  // A moving door, room cut or camera change cannot wait for that sample.
  const texture = layer.mainTexture,
    previousRate = texture.refreshRate,
    previousShouldRender = texture._shouldRender;
  const view = new Matrix(),
    projection = new Matrix(),
    ship = new Matrix();
  const poses = new WeakMap<Mesh, Matrix>();
  let maskDirty = true,
    lastSample = -Infinity,
    wasDynamic = false;
  function refreshMask() {
    const camera = scene.activeCamera;
    if (!camera || !layer.isEnabled || !root.isEnabled()) {
      maskDirty = true;
      return previousShouldRender.call(texture);
    }
    if (texture.refreshRate !== 0) texture.refreshRate = 0;
    const world = root.computeWorldMatrix(),
      v = camera.getViewMatrix(),
      p = camera.getProjectionMatrix();
    let changed =
      maskDirty ||
      !view.equals(v) ||
      !projection.equals(p) ||
      !ship.equals(world);
    maskDirty = false;
    for (const mesh of proxies) {
      const old = poses.get(mesh);
      if (changedGlowCuts.delete(mesh)) changed = true;
      if (
        !mesh.isEnabled() ||
        !mesh.isVisible ||
        (parked && fullHullMasks.has(mesh))
      ) {
        if (poses.delete(mesh)) changed = true;
        continue;
      }
      const matrix = mesh.computeWorldMatrix();
      if (!old) {
        poses.set(mesh, matrix.clone());
        changed = true;
      } else if (!old.equals(matrix)) {
        old.copyFrom(matrix);
        changed = true;
      }
    }
    const now = performance.now();
    if (
      changed ||
      now - lastSample >= 1000 / 30 ||
      texture.currentRefreshId === -1
    ) {
      lastSample = now;
      for (const palette of palettes) if (palette.refresh()) changed = true;
      // Only our rigid proxies have fully tracked inputs. An independent
      // emitter or actor can also leave the list, so erase its last silhouette.
      if (!changed) {
        const previous = wasDynamic;
        customRenderList(0, ownedList, 0);
        changed = previous || wasDynamic;
      }
      if (changed) {
        view.copyFrom(v);
        projection.copyFrom(p);
        ship.copyFrom(world);
        texture.resetRefreshCounter();
      }
    }
    return previousShouldRender.call(texture);
  }
  let lastParent: unknown = null;
  let lastParentOk = true;
  function parentOkForBake(parent: TransformNode | null): boolean {
    if (!parent) return true;
    if (parent === lastParent) return lastParentOk;
    let cached = parentEnabledCache.get(parent);
    if (cached === undefined) {
      cached =
        (batchMask &&
          parent instanceof TransformNode &&
          parent.name.startsWith("authored-template:") &&
          parent.parent === root) ||
        parent.isEnabled();
      parentEnabledCache.set(parent, cached);
    }
    lastParent = parent;
    lastParentOk = cached;
    return cached;
  }
  function visibleForBakeFast(
    m: AbstractMesh,
    parent: TransformNode | null,
    previous?: SourceState,
  ): boolean {
    if (!m.isVisible && !hiddenByRoom.has(m)) return false;
    if (m.isEnabled(false)) {
      if (
        previous &&
        previous.bankIndex >= 0 &&
        parent === previous.parent &&
        bankStates[previous.bankIndex].node.parent === root
      )
        return true;
      return parentOkForBake(parent);
    }
    return !!(parked && detail?.sources.has(m) && parentOkForBake(parent));
  }
  function update(full = true, keep = false) {
    // The mask is consumed only by this layer. Keep dirty state until it
    // wakes, including geometry updates that arrive while bloom is off.
    if (disposed || !layer.isEnabled || (batchMask && !root.isEnabled())) {
      maskDirty = true;
      return;
    }
    if (parked !== !!detail?.active) {
      parked = !!detail?.active;
      maskDirty = true;
    }
    steadyFrame = (steadyFrame + 1) & 0x7fffffff;
    let bankToggled = false;
    for (let i = 0; i < bankStates.length; i++) {
      const b = bankStates[i];
      const en = !b.node.isDisposed() && b.node.isEnabled(false);
      if (en !== b.enabled) {
        b.enabled = en;
        bankToggled = true;
      }
    }
    if (bankToggled) full = true;
    // Check shared material state once per unique active material instead of
    // once per mesh on steady frames (#766). Any material mutation forces full.
    if (!full) {
      let matChanged = false;
      for (let i = 0; i < matChecks.length; i++) {
        const mc = matChecks[i];
        if (mc.bankIndex >= 0 && !bankStates[mc.bankIndex].enabled) continue;
        const m = mc.mat;
        const cull = m.backFaceCulling;
        const cullBack = m.cullBackFaces;
        const depth = m.depthFunction;
        const ddw = m.disableDepthWrite;
        const alpha = m.alpha;
        if (
          mc.cull !== cull ||
          mc.cullBack !== cullBack ||
          mc.depth !== depth ||
          mc.disableDepthWrite !== ddw ||
          mc.alpha !== alpha
        ) {
          mc.cull = cull;
          mc.cullBack = cullBack;
          mc.depth = depth;
          mc.disableDepthWrite = ddw;
          mc.alpha = alpha;
          matChanged = true;
        }
      }
      if (matChanged) full = true;
    }
    if (parentEnabledCache.size > 0) parentEnabledCache.clear();
    lastParent = null;
    lastParentOk = true;
    turn = turn + 1 < sources.length ? turn + 1 : 0;
    const auditStride = steadyFrame & 7;
    for (let at = 0; at < sources.length; at++) {
      const previous = stateList[at];
      // Parked authored-template banks are not rendered; bankStates catches the
      // exact frame a bank switches back on and promotes that frame to `full`.
      if (
        !full &&
        at !== turn &&
        previous &&
        previous.bankIndex >= 0 &&
        !bankStates[previous.bankIndex].enabled
      ) {
        continue;
      }
      const source = sources[at];
      const disposedMesh = source.isDisposed();
      const parent = disposedMesh
        ? null
        : (source.parent as TransformNode | null);
      const enabled =
        !disposedMesh && visibleForBakeFast(source, parent, previous);
      if (!full && at !== turn && previous && !enabled && !previous.enabled) {
        continue;
      }
      // On steady frames, check visibility/enabled/disposed/parent every frame,
      // and audit rarely-mutated static attributes (material/geometry/visibility/
      // shadows/renderingGroup) on a 1/8 round-robin stride (#766).
      if (
        !full &&
        at !== turn &&
        previous &&
        previous.enabled === enabled &&
        previous.parent === parent &&
        previous.bankIndex >= 0 &&
        previous.eligible &&
        (at & 7) !== auditStride
      ) {
        continue;
      }
      const isMesh = previous ? previous.isMesh : source instanceof Mesh;
      const geometry = isMesh ? (source as Mesh).geometry : null;
      const mat = source.material;
      // Steady-state fast path: skip expensive eligible() / rangesOf() scans,
      // redundant Material ES getters (checked once per unique material above),
      // and getTotalIndices() on geometries already hooked by onGeometryUpdated.
      if (
        !full &&
        at !== turn &&
        previous &&
        previous.enabled === enabled &&
        previous.material === mat &&
        previous.parent === parent &&
        previous.geometry === geometry &&
        previous.visibility === source.visibility &&
        previous.receives === source.receiveShadows &&
        previous.group === source.renderingGroupId &&
        (!mat || matCheckMap.has(mat))
      ) {
        if (
          previous.eligible &&
          geometry !== null &&
          geometryCallbacks.has(geometry)
        ) {
          continue;
        }
        const indices = disposedMesh
          ? 0
          : geometry
            ? geometry.getTotalIndices()
            : source.getTotalIndices();
        if (previous.indices === indices) {
          continue;
        }
      }
      const indices = disposedMesh
        ? 0
        : geometry
          ? geometry.getTotalIndices()
          : source.getTotalIndices();
      const ranges = enabled
        ? rangesOf(source, previous?.placements, full || at === turn)
        : undefined;
      const canMerge = !!ranges && eligible(source, ranges);
      const placements = canMerge ? ranges : undefined;
      const bank = viewBank(source);
      const bankIndex = bank ? registerBank(bank) : -1;
      trackMaterial(mat, bankIndex);
      if (
        !previous ||
        previous.eligible !== canMerge ||
        ((canMerge || previous.eligible) &&
          (previous.joint !== source.metadata?.orbitalJoint ||
            previous.jointParent !==
              (source.metadata?.orbitalJoint ? source.parent : null) ||
            previous.material !== mat ||
            previous.geometry !== geometry ||
            previous.indices !== indices ||
            previous.role !== source.metadata?.role ||
            previous.deckId !== source.metadata?.deckId ||
            previous.partId !== source.metadata?.partId ||
            !placementRangesEqual(previous.placements, placements) ||
            previous.region !==
              source.metadata?.authoredStudy?.receiverRegion ||
            previous.group !== source.renderingGroupId ||
            previous.orientation !==
              (source instanceof Mesh ? source.sideOrientation : 0) ||
            previous.cull !== mat?.backFaceCulling ||
            previous.cullBack !== mat?.cullBackFaces ||
            previous.depth !== mat?.depthFunction ||
            previous.receives !== source.receiveShadows))
      ) {
        dirty = true;
      }
      stateList[at] = {
        isMesh,
        enabled,
        eligible: canMerge,
        joint: source.metadata?.orbitalJoint,
        jointParent: source.metadata?.orbitalJoint ? source.parent : null,
        material: mat,
        geometry,
        indices,
        role: source.metadata?.role,
        deckId: source.metadata?.deckId,
        partId: source.metadata?.partId,
        placements,
        region: source.metadata?.authoredStudy?.receiverRegion,
        group: source.renderingGroupId,
        orientation: source instanceof Mesh ? source.sideOrientation : 0,
        cull: mat?.backFaceCulling,
        cullBack: mat?.cullBackFaces,
        depth: mat?.depthFunction,
        disableDepthWrite: mat?.disableDepthWrite,
        alpha: mat?.alpha,
        visibility: source.visibility,
        parent: source.parent,
        receives: source.receiveShadows,
        bankIndex,
      };
    }
    if (moved(full)) dirty = true;
    if (dirty) {
      rebuild(keep);
      maskDirty = true;
    }
    // Even when another gun already moved, update this one too. A hidden
    // bank redraws once when its proxies reappear in refreshMask.
    for (const { mesh, move } of movingMasks)
      if (move() && mesh.isEnabled() && mesh.isVisible) maskDirty = true;
    thinner?.step(patchedRanges.size > 0);
  }
  const observer = scene.onBeforeRenderObservable.add(() => update(false));
  if (batchMask) texture._shouldRender = refreshMask;
  return {
    set(meshes: readonly AbstractMesh[], lights: readonly AbstractMesh[] = []) {
      const nextLights = new Set(
        batchMask && caps.textureFloat && lights.length <= caps.maxTextureSize
          ? lights
          : [],
      );
      const next = [...new Set([...meshes, ...nextLights])];
      // A parked deck can become visible again without changing any source.
      // Keep its buffers and observers while the root is temporarily hidden.
      if (
        batchMask &&
        next.length === sources.length &&
        next.every(
          (m, i) => m === sources[i] && nextLights.has(m) === emitters.has(m),
        )
      ) {
        update();
        return;
      }
      emitters = nextLights;
      releaseGeometryCallbacks();
      for (const source of sources)
        layer.removeIncludedOnlyMesh(source as Mesh);
      sources = next;
      for (const source of sources) layer.addIncludedOnlyMesh(source as Mesh);
      stateList.length = next.length;
      stateList.fill(undefined);
      bankStates.length = 0;
      bankIndexByNode.clear();
      matChecks.length = 0;
      matCheckMap.clear();
      transformList.length = 0;
      transformSet.clear();
      const keep =
        batchMask && !dirty && proxies.length > 0 && !patchedRanges.size;
      dirty = true;
      update(true, keep);
      // Asleep: changes of the geometry are not followed until the next rebuild.
      if (dirty) built.clear();
    },
    update: () => update(true),
    get proxies() {
      return proxies as readonly Mesh[];
    },
    /** While on, `proxies` keep every triangle in its place, however far the camera is. */
    holdExact(on: boolean) {
      thinner?.hold(on);
    },
    get retained() {
      return retained as readonly AbstractMesh[];
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.onBeforeRenderObservable.remove(observer);
      if (texture._shouldRender === refreshMask) {
        texture._shouldRender = previousShouldRender;
        texture.refreshRate = previousRate;
      }
      clear();
      batched.clear();
      rigidGroups.length = 0;
      built.clear();
      for (const source of sources)
        layer.removeIncludedOnlyMesh(source as Mesh);
      for (const material of materials.values()) material.dispose();
      releaseGeometryCallbacks();
      if (layer.mainTexture.renderList === ownedList)
        layer.mainTexture.renderList = oldList;
      if (layer.mainTexture.getCustomRenderList === customRenderList)
        layer.mainTexture.getCustomRenderList = oldCustom;
    },
  };
}

/** Triangle indices use the same faceId convention as Babylon picking. */
export function glowPlacementAtTriangle(
  mesh: Mesh,
  faceId: number,
): string | undefined {
  if (
    !Number.isInteger(faceId) ||
    faceId < 0 ||
    mesh.metadata?.role !== "proxy"
  )
    return;
  const ranges = mesh.metadata.trianglePlacements as
    GlowPlacementRange[] | undefined;
  return ranges?.find(
    (range) => faceId >= range.start && faceId < range.start + range.count,
  )?.placementId;
}
