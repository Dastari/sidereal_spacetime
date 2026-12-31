import type { Scene } from "@babylonjs/core/scene";
import { Node } from "@babylonjs/core/node";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { ActionManager } from "@babylonjs/core/Actions/actionManager";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { isStaticMaterialUse } from "./static-material-freeze";

export type MaterialUseScan = {
  readonly meshes: readonly AbstractMesh[];
  readonly visible: readonly boolean[];
  readonly eligible: readonly boolean[];
  readonly length: number;
};

/** Pictures after which a hidden owner of instances is visited again although none of them is shown. Its shader
 * is then ready when they come back. The owners take turns, so that no picture has to visit many. */
const HIDDEN_OWNER_EVERY = 32;

/** Coarse spatial cell width (metres) for frozen static meshes. Each cell holds
 * the exact union AABB of its member meshes, so large meshes stay 100% exact. */
const CELL_SIZE_M = 16;

/** Frustum plane margin matching Babylon's dotCoordinate >= 0 with float guard. */
const FRUSTUM_EPS = -1e-4;

type StaticMeshEntry = {
  mesh: AbstractMesh;
  cell: SpatialCell;
  indexInCell: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
};

type SpatialCell = {
  key: number;
  indexInActive: number;
  entries: StaticMeshEntry[];
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  boundsDirty: boolean;
};

type MeshInstanceStorage = {
  useMonoDataStorageRenderPass?: boolean;
  dataStorageRenderPass?: { visibleInstances: unknown };
  renderPasses?: Record<number, { visibleInstances: unknown } | undefined>;
  engine?: { currentRenderPassId: number };
};

interface SceneTracker {
  hasInheritVisibility: boolean;
  onNodeEnabledOrParent(node: Node): void;
  onNodeVisible(node: Node): void;
  onInheritVisibility(node: Node, value: boolean): void;
  onMeshVisibility(mesh: AbstractMesh): void;
  onMeshLayerMask(mesh: AbstractMesh): void;
  onMeshFreezeChanged(node: TransformNode): void;
  onMeshBoundsChanged(mesh: AbstractMesh): void;
  onMeshThinInstancesChanged(mesh: Mesh): void;
  onMeshInstancesChanged(source: Mesh, added?: InstancedMesh): void;
}

const sceneTrackers = new WeakMap<Scene, SceneTracker>();
const receiverRevisions = new WeakMap<readonly AbstractMesh[], () => number>();

/** Monotonic revision of a maintained `drawMeshCandidates.receivers()` array,
 * or `undefined` if `list` is not a maintained receiver array. */
export function receiversRevisionOf(
  list: readonly AbstractMesh[],
): number | undefined {
  return receiverRevisions.get(list)?.();
}

let activeHookRefs = 0;
let restorePrototypeHooks: (() => void) | undefined;

type NodeInternals = Node & {
  _scene?: Scene;
  _children?: Node[] | null;
  _internalAbstractMeshDataInfo?: unknown;
  _syncParentEnabledState(): void;
};

/** Babylon keeps it to itself: something about the place of this mesh was changed. */
const isDirty = (mesh: AbstractMesh) =>
  (mesh as unknown as { _isDirty: boolean })._isDirty;

function installPrototypeHooks() {
  if (++activeHookRefs > 1) return;

  const nodeProto = Node.prototype as unknown as NodeInternals;
  const origSyncParentEnabledState = nodeProto._syncParentEnabledState;
  nodeProto._syncParentEnabledState = function (this: NodeInternals) {
    origSyncParentEnabledState.call(this);
    if (this._internalAbstractMeshDataInfo) {
      const scene = this._scene;
      if (scene) sceneTrackers.get(scene)?.onNodeEnabledOrParent(this);
    }
  };

  const isVisibleDesc = Object.getOwnPropertyDescriptor(
    Node.prototype,
    "isVisible",
  );
  if (isVisibleDesc?.set && isVisibleDesc.get) {
    const origGet = isVisibleDesc.get;
    const origSet = isVisibleDesc.set;
    Object.defineProperty(Node.prototype, "isVisible", {
      configurable: true,
      enumerable: isVisibleDesc.enumerable,
      get: origGet,
      set(this: NodeInternals, value: boolean) {
        const prev = origGet.call(this);
        origSet.call(this, value);
        if (prev !== value) {
          const scene = this._scene;
          if (scene) sceneTrackers.get(scene)?.onNodeVisible(this);
        }
      },
    });
  }

  const inheritVisDesc = Object.getOwnPropertyDescriptor(
    Node.prototype,
    "inheritVisibility",
  );
  if (inheritVisDesc?.set && inheritVisDesc.get) {
    const origGet = inheritVisDesc.get;
    const origSet = inheritVisDesc.set;
    Object.defineProperty(Node.prototype, "inheritVisibility", {
      configurable: true,
      enumerable: inheritVisDesc.enumerable,
      get: origGet,
      set(this: NodeInternals, value: boolean) {
        const prev = origGet.call(this);
        origSet.call(this, value);
        if (prev !== value) {
          const scene = this._scene;
          if (scene) sceneTrackers.get(scene)?.onInheritVisibility(this, value);
        }
      },
    });
  }

  const visibilityDesc = Object.getOwnPropertyDescriptor(
    AbstractMesh.prototype,
    "visibility",
  );
  if (visibilityDesc?.set && visibilityDesc.get) {
    const origGet = visibilityDesc.get;
    const origSet = visibilityDesc.set;
    Object.defineProperty(AbstractMesh.prototype, "visibility", {
      configurable: true,
      enumerable: visibilityDesc.enumerable,
      get: origGet,
      set(this: AbstractMesh & NodeInternals, value: number) {
        const prevPos = origGet.call(this) > 0;
        origSet.call(this, value);
        if (prevPos !== value > 0) {
          const scene = this._scene;
          if (scene) sceneTrackers.get(scene)?.onMeshVisibility(this);
        }
      },
    });
  }

  const layerMaskDesc = Object.getOwnPropertyDescriptor(
    AbstractMesh.prototype,
    "layerMask",
  );
  if (layerMaskDesc?.set && layerMaskDesc.get) {
    const origGet = layerMaskDesc.get;
    const origSet = layerMaskDesc.set;
    Object.defineProperty(AbstractMesh.prototype, "layerMask", {
      configurable: true,
      enumerable: layerMaskDesc.enumerable,
      get: origGet,
      set(this: AbstractMesh & NodeInternals, value: number) {
        const prev = origGet.call(this);
        origSet.call(this, value);
        if (prev !== value) {
          const scene = this._scene;
          if (scene) sceneTrackers.get(scene)?.onMeshLayerMask(this);
        }
      },
    });
  }

  const origFreeze = TransformNode.prototype.freezeWorldMatrix;
  TransformNode.prototype.freezeWorldMatrix = function (
    this: TransformNode & NodeInternals,
    newWorldMatrix?: Parameters<TransformNode["freezeWorldMatrix"]>[0],
    decompose?: boolean,
  ) {
    const res = origFreeze.call(this, newWorldMatrix, decompose);
    if (this._internalAbstractMeshDataInfo) {
      const scene = this._scene;
      if (scene) sceneTrackers.get(scene)?.onMeshFreezeChanged(this);
    }
    return res;
  };

  const origUnfreeze = TransformNode.prototype.unfreezeWorldMatrix;
  TransformNode.prototype.unfreezeWorldMatrix = function (
    this: TransformNode & NodeInternals,
  ) {
    const res = origUnfreeze.call(this);
    if (this._internalAbstractMeshDataInfo) {
      const scene = this._scene;
      if (scene) sceneTrackers.get(scene)?.onMeshFreezeChanged(this);
    }
    return res;
  };

  const origSetBoundingInfo = AbstractMesh.prototype.setBoundingInfo;
  AbstractMesh.prototype.setBoundingInfo = function (
    this: AbstractMesh & NodeInternals,
    boundingInfo,
  ) {
    const res = origSetBoundingInfo.call(this, boundingInfo);
    if (this.isWorldMatrixFrozen) {
      const scene = this._scene;
      if (scene) sceneTrackers.get(scene)?.onMeshBoundsChanged(this);
    }
    return res;
  };

  // Mesh has its own refreshBoundingInfo; AbstractMesh only declares it.
  const origRefreshBoundingInfo = Mesh.prototype.refreshBoundingInfo;
  Mesh.prototype.refreshBoundingInfo = function (this: Mesh, ...args) {
    const res = origRefreshBoundingInfo.apply(this, args);
    if (this.isWorldMatrixFrozen)
      sceneTrackers.get(this.getScene())?.onMeshBoundsChanged(this);
    return res;
  };
  const origBuildBoundingInfo = AbstractMesh.prototype.buildBoundingInfo;
  AbstractMesh.prototype.buildBoundingInfo = function (...args) {
    const res = origBuildBoundingInfo.apply(this, args);
    if (this.isWorldMatrixFrozen)
      sceneTrackers.get(this.getScene())?.onMeshBoundsChanged(this);
    return res;
  };

  const origAddInstance = Mesh.prototype.addInstance;
  Mesh.prototype.addInstance = function (
    this: Mesh & NodeInternals,
    instance: InstancedMesh,
  ) {
    const wasEmpty = this.instances.length === 0;
    origAddInstance.call(this, instance);
    if (wasEmpty || this.visibility <= 0) {
      const scene = this._scene;
      if (scene)
        sceneTrackers.get(scene)?.onMeshInstancesChanged(this, instance);
    }
  };

  const origRemoveInstance = Mesh.prototype.removeInstance;
  Mesh.prototype.removeInstance = function (
    this: Mesh & NodeInternals,
    instance: InstancedMesh,
  ) {
    origRemoveInstance.call(this, instance);
    if (this.instances.length === 0) {
      const scene = this._scene;
      if (scene) sceneTrackers.get(scene)?.onMeshInstancesChanged(this);
    }
  };

  const origThinSetBuffer = Mesh.prototype.thinInstanceSetBuffer;
  if (origThinSetBuffer) {
    Mesh.prototype.thinInstanceSetBuffer = function (
      this: Mesh & NodeInternals,
      kind,
      buffer,
      stride,
      staticBuffer,
    ) {
      const had = this.hasThinInstances;
      origThinSetBuffer.call(this, kind, buffer, stride, staticBuffer);
      if (this.hasThinInstances !== had) {
        const scene = this._scene;
        if (scene) sceneTrackers.get(scene)?.onMeshThinInstancesChanged(this);
      }
    };
  }

  const origThinAdd = Mesh.prototype.thinInstanceAdd;
  if (origThinAdd) {
    Mesh.prototype.thinInstanceAdd = function (
      this: Mesh & NodeInternals,
      matrix,
      refresh,
    ) {
      const had = this.hasThinInstances;
      const res = origThinAdd.call(this, matrix, refresh);
      if (this.hasThinInstances !== had) {
        const scene = this._scene;
        if (scene) sceneTrackers.get(scene)?.onMeshThinInstancesChanged(this);
      }
      return res;
    };
  }

  const thinCountDesc = Object.getOwnPropertyDescriptor(
    Mesh.prototype,
    "thinInstanceCount",
  );
  if (thinCountDesc?.set) {
    const origSet = thinCountDesc.set;
    Object.defineProperty(Mesh.prototype, "thinInstanceCount", {
      configurable: true,
      enumerable: thinCountDesc.enumerable,
      get: thinCountDesc.get,
      set(this: Mesh & NodeInternals, value: number) {
        const had = this.hasThinInstances;
        origSet.call(this, value);
        if (this.hasThinInstances !== had) {
          const scene = this._scene;
          if (scene) sceneTrackers.get(scene)?.onMeshThinInstancesChanged(this);
        }
      },
    });
  }

  const forcedCountDesc = Object.getOwnPropertyDescriptor(
    Mesh.prototype,
    "forcedInstanceCount",
  );
  if (forcedCountDesc?.set) {
    const origSet = forcedCountDesc.set;
    Object.defineProperty(Mesh.prototype, "forcedInstanceCount", {
      configurable: true,
      enumerable: forcedCountDesc.enumerable,
      get: forcedCountDesc.get,
      set(this: Mesh & NodeInternals, value: number) {
        const had = this.hasThinInstances;
        origSet.call(this, value);
        if (this.hasThinInstances !== had) {
          const scene = this._scene;
          if (scene) sceneTrackers.get(scene)?.onMeshThinInstancesChanged(this);
        }
      },
    });
  }

  restorePrototypeHooks = () => {
    nodeProto._syncParentEnabledState = origSyncParentEnabledState;
    if (isVisibleDesc)
      Object.defineProperty(Node.prototype, "isVisible", isVisibleDesc);
    if (inheritVisDesc)
      Object.defineProperty(
        Node.prototype,
        "inheritVisibility",
        inheritVisDesc,
      );
    if (visibilityDesc)
      Object.defineProperty(
        AbstractMesh.prototype,
        "visibility",
        visibilityDesc,
      );
    if (layerMaskDesc)
      Object.defineProperty(AbstractMesh.prototype, "layerMask", layerMaskDesc);
    TransformNode.prototype.freezeWorldMatrix = origFreeze;
    TransformNode.prototype.unfreezeWorldMatrix = origUnfreeze;
    AbstractMesh.prototype.setBoundingInfo = origSetBoundingInfo;
    Mesh.prototype.refreshBoundingInfo = origRefreshBoundingInfo;
    AbstractMesh.prototype.buildBoundingInfo = origBuildBoundingInfo;
    Mesh.prototype.addInstance = origAddInstance;
    Mesh.prototype.removeInstance = origRemoveInstance;
    if (origThinSetBuffer)
      Mesh.prototype.thinInstanceSetBuffer = origThinSetBuffer;
    if (origThinAdd) Mesh.prototype.thinInstanceAdd = origThinAdd;
    if (thinCountDesc)
      Object.defineProperty(Mesh.prototype, "thinInstanceCount", thinCountDesc);
    if (forcedCountDesc)
      Object.defineProperty(
        Mesh.prototype,
        "forcedInstanceCount",
        forcedCountDesc,
      );
    restorePrototypeHooks = undefined;
  };
}

function releasePrototypeHooks() {
  if (activeHookRefs <= 0) return;
  if (--activeHookRefs === 0) restorePrototypeHooks?.();
}

function swapRemove<T>(list: T[], idxMap: Map<T, number>, item: T): boolean {
  const idx = idxMap.get(item);
  if (idx === undefined) return false;
  const lastIdx = list.length - 1;
  if (idx !== lastIdx) {
    const tail = list[lastIdx]!;
    list[idx] = tail;
    idxMap.set(tail, idx);
  }
  list.length = lastIdx;
  idxMap.delete(item);
  return true;
}

function swapAdd<T>(list: T[], idxMap: Map<T, number>, item: T): boolean {
  if (idxMap.has(item)) return false;
  idxMap.set(item, list.length);
  list.push(item);
  return true;
}

function packCellKey(cx: number, cz: number): number {
  return (cx + 0x400000) * 0x800000 + (cz + 0x400000);
}

/** Cheap admission before Babylon's readiness, world/bounds and LOD work.
 * Membership stays live via synchronous scene/node hooks: hidden banks return
 * on their first visible frame without scanning all scene meshes every frame.
 * Frozen static meshes are grouped by spatial cell and frustum-tested per cell.
 * Explicit shadow/glow/transmission lists and the scene graph are untouched. */
export function createDrawMeshCandidates(
  scene: Scene,
  enabled: () => boolean = () => true,
) {
  const previous = scene.getActiveMeshCandidates;
  const result = { data: [] as AbstractMesh[], length: 0 };
  const emitters = new Set<unknown>();
  const materialUses: AbstractMesh[] = [],
    materialVisible: boolean[] = [],
    materialEligible: boolean[] = [];
  const materialScan = {
    meshes: materialUses,
    visible: materialVisible,
    eligible: materialEligible,
    length: 0,
  };

  // Babylon hands the state of a parent down when it is switched or changed, so this one look also
  // leaves out all children of a hidden bank. During InstancedMesh construction, super() calls
  // scene.addMesh before _sourceMesh is assigned, so guard sourceMesh access.
  const visibilityOf = (mesh: AbstractMesh, sourceOverride?: Mesh) =>
    mesh.isAnInstance
      ? ((sourceOverride ?? (mesh as InstancedMesh).sourceMesh)?.visibility ??
        1)
      : mesh.visibility;
  const drawable = (mesh: AbstractMesh, sourceOverride?: Mesh) =>
    mesh.isEnabled() &&
    mesh.isVisible &&
    visibilityOf(mesh, sourceOverride) > 0 &&
    !mesh.isDisposed();
  /** No camera draws a mesh without a layer. It is an original whose batch stands in for it, or a shape for
   * the glow or a shadow, and those passes bring their own materials. */
  const drawn = (mesh: AbstractMesh) => mesh.layerMask !== 0 && drawable(mesh);

  // Live maintained sets for O(drawn) per-frame admission instead of O(scene.meshes).
  const tracked = new Set<AbstractMesh>();
  const drawableList: AbstractMesh[] = [];
  const drawableIdx = new Map<AbstractMesh, number>();
  const drawnDynamicList: AbstractMesh[] = [];
  const drawnDynamicIdx = new Map<AbstractMesh, number>();
  const hiddenList: AbstractMesh[] = [];
  const hiddenIdx = new Map<AbstractMesh, number>();
  // Hidden meshes that own regular or thin instances (for staggered warmup).
  const hiddenOwnerList: AbstractMesh[] = [];
  const hiddenOwnerIdx = new Map<AbstractMesh, number>();
  const seenWarmupOwners = new Set<AbstractMesh>();

  // Spatial cells for frozen static drawn meshes.
  const cells = new Map<number, SpatialCell>();
  const activeCells: SpatialCell[] = [];
  const staticEntries = new Map<AbstractMesh, StaticMeshEntry>();

  let rev = 1;
  let disposed = false;
  let turn = 0;

  /** The mesh at each place in a custom upstream list when it was last looked at closely. */
  const metAt: AbstractMesh[] = [];
  /** Meshes that are prepared even when hidden, nearly all for their instances. */
  const owners = new Map<AbstractMesh, number>();
  const activeResetOwners: AbstractMesh[] = [];
  const activeResetSet = new Set<AbstractMesh>();
  // Cached mesh bucket state: 0=untracked, 1=hidden, 2=hiddenOwner, 3=drawnDynamic, 4=drawnStatic
  const meshBucket = new Map<AbstractMesh, number>();

  const prepare = (owner: AbstractMesh) => {
    const prev = owners.get(owner);
    if (prev === turn) return;
    owners.set(owner, turn);
    if (owner.hasInstances && !activeResetSet.has(owner)) {
      activeResetSet.add(owner);
      activeResetOwners.push(owner);
    }
    result.data[result.length++] = owner;
  };

  const removeStaticEntry = (mesh: AbstractMesh) => {
    const entry = staticEntries.get(mesh);
    if (!entry) return;
    staticEntries.delete(mesh);
    const cell = entry.cell;
    const entries = cell.entries;
    const idx = entry.indexInCell;
    const lastIdx = entries.length - 1;
    if (idx !== lastIdx) {
      const tail = entries[lastIdx]!;
      entries[idx] = tail;
      tail.indexInCell = idx;
    }
    entries.length = lastIdx;
    if (lastIdx === 0) {
      const ci = cell.indexInActive;
      const lastCellIdx = activeCells.length - 1;
      if (ci !== lastCellIdx) {
        const tailCell = activeCells[lastCellIdx]!;
        activeCells[ci] = tailCell;
        tailCell.indexInActive = ci;
      }
      activeCells.length = lastCellIdx;
      cell.indexInActive = -1;
      cells.delete(cell.key);
    } else {
      cell.boundsDirty = true;
    }
  };

  const canCellCull = (mesh: AbstractMesh): boolean =>
    mesh.isWorldMatrixFrozen &&
    !isDirty(mesh) &&
    !mesh.alwaysSelectAsActiveMesh &&
    !mesh.infiniteDistance &&
    mesh.billboardMode === 0 &&
    !mesh.skeleton &&
    !mesh.morphTargetManager &&
    !mesh.bakedVertexAnimationManager &&
    !mesh.isAnInstance &&
    !mesh.hasInstances &&
    !mesh.hasThinInstances &&
    !mesh.doNotSyncBoundingInfo &&
    (mesh.cullingStrategy === 0 || mesh.cullingStrategy === 2) &&
    mesh.getTotalVertices() > 0 &&
    mesh.hasBoundingInfo;

  const placeStaticEntry = (mesh: AbstractMesh): boolean => {
    if (!canCellCull(mesh)) {
      removeStaticEntry(mesh);
      return false;
    }
    const bb = mesh.getBoundingInfo().boundingBox;
    const min = bb.minimumWorld;
    const max = bb.maximumWorld;
    const minX = min.x,
      minY = min.y,
      minZ = min.z;
    const maxX = max.x,
      maxY = max.y,
      maxZ = max.z;
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(minZ) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxY) ||
      !Number.isFinite(maxZ)
    ) {
      removeStaticEntry(mesh);
      return false;
    }
    const cx = Math.floor(((minX + maxX) * 0.5) / CELL_SIZE_M);
    const cz = Math.floor(((minZ + maxZ) * 0.5) / CELL_SIZE_M);
    const key = packCellKey(cx, cz);

    const existing = staticEntries.get(mesh);
    if (existing) {
      if (
        existing.cell.key === key &&
        existing.minX === minX &&
        existing.minY === minY &&
        existing.minZ === minZ &&
        existing.maxX === maxX &&
        existing.maxY === maxY &&
        existing.maxZ === maxZ
      ) {
        return true;
      }
      removeStaticEntry(mesh);
    }

    let cell = cells.get(key);
    if (!cell) {
      cell = {
        key,
        indexInActive: activeCells.length,
        entries: [],
        minX,
        minY,
        minZ,
        maxX,
        maxY,
        maxZ,
        boundsDirty: false,
      };
      cells.set(key, cell);
      activeCells.push(cell);
    } else if (!cell.boundsDirty) {
      if (minX < cell.minX) cell.minX = minX;
      if (minY < cell.minY) cell.minY = minY;
      if (minZ < cell.minZ) cell.minZ = minZ;
      if (maxX > cell.maxX) cell.maxX = maxX;
      if (maxY > cell.maxY) cell.maxY = maxY;
      if (maxZ > cell.maxZ) cell.maxZ = maxZ;
    }
    const entry: StaticMeshEntry = {
      mesh,
      cell,
      indexInCell: cell.entries.length,
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
    };
    cell.entries.push(entry);
    staticEntries.set(mesh, entry);
    return true;
  };

  const syncMesh = (
    mesh: AbstractMesh,
    bumpRevOnSameDrawable = false,
    sourceOverride?: Mesh,
    forceStaticRecheck = false,
  ) => {
    if (!tracked.has(mesh)) return;
    const isDrawable = drawable(mesh, sourceOverride);
    const wasDrawable = drawableIdx.has(mesh);
    if (isDrawable) {
      if (!wasDrawable) {
        swapAdd(drawableList, drawableIdx, mesh);
        rev++;
      } else if (bumpRevOnSameDrawable) {
        rev++;
      }
    } else if (wasDrawable) {
      swapRemove(drawableList, drawableIdx, mesh);
      rev++;
    }

    const prevBucket = meshBucket.get(mesh) ?? 0;
    const isDrawn = isDrawable && mesh.layerMask !== 0;
    if (isDrawn) {
      if (
        prevBucket === 3 &&
        !forceStaticRecheck &&
        !mesh.isWorldMatrixFrozen
      ) {
        return;
      }
      if (prevBucket === 4 && !forceStaticRecheck) {
        return;
      }
      if (prevBucket === 1 || prevBucket === 2) {
        swapRemove(hiddenList, hiddenIdx, mesh);
        if (prevBucket === 2) swapRemove(hiddenOwnerList, hiddenOwnerIdx, mesh);
      }
      if (placeStaticEntry(mesh)) {
        if (prevBucket === 3)
          swapRemove(drawnDynamicList, drawnDynamicIdx, mesh);
        meshBucket.set(mesh, 4);
      } else {
        if (prevBucket !== 3) swapAdd(drawnDynamicList, drawnDynamicIdx, mesh);
        meshBucket.set(mesh, 3);
      }
    } else {
      const isOwner = mesh.hasInstances || mesh.hasThinInstances;
      const nextBucket = isOwner ? 2 : 1;
      if (prevBucket === nextBucket) return;
      if (prevBucket === 4) removeStaticEntry(mesh);
      else if (prevBucket === 3)
        swapRemove(drawnDynamicList, drawnDynamicIdx, mesh);
      if (prevBucket !== 1 && prevBucket !== 2)
        swapAdd(hiddenList, hiddenIdx, mesh);
      if (isOwner) swapAdd(hiddenOwnerList, hiddenOwnerIdx, mesh);
      else if (prevBucket === 2)
        swapRemove(hiddenOwnerList, hiddenOwnerIdx, mesh);
      meshBucket.set(mesh, nextBucket);
    }
  };

  const addTrackedMesh = (mesh: AbstractMesh) => {
    if (tracked.has(mesh)) return;
    tracked.add(mesh);
    if (mesh.inheritVisibility) tracker.hasInheritVisibility = true;
    syncMesh(mesh);
    // An InstancedMesh makes its sourceMesh an instance owner synchronously.
    if (mesh.isAnInstance) {
      const source = (mesh as InstancedMesh).sourceMesh;
      if (source && tracked.has(source)) {
        // Source mesh now has instances -> cannot be cell-culled and joins hiddenOwnerList if hidden.
        syncMesh(source);
      }
    }
  };

  const removeTrackedMesh = (mesh: AbstractMesh) => {
    if (!tracked.delete(mesh)) return;
    if (swapRemove(drawableList, drawableIdx, mesh)) rev++;
    const bucket = meshBucket.get(mesh) ?? 0;
    meshBucket.delete(mesh);
    if (bucket === 4) removeStaticEntry(mesh);
    else if (bucket === 3) swapRemove(drawnDynamicList, drawnDynamicIdx, mesh);
    else if (bucket === 1 || bucket === 2) {
      swapRemove(hiddenList, hiddenIdx, mesh);
      if (bucket === 2) swapRemove(hiddenOwnerList, hiddenOwnerIdx, mesh);
    }
    seenWarmupOwners.delete(mesh);
    owners.delete(mesh);
    activeResetSet.delete(mesh);
  };

  const resyncFromSceneMeshes = () => {
    const meshes = scene.meshes;
    const live = new Set<AbstractMesh>();
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i]!;
      live.add(mesh);
      if (!tracked.has(mesh)) addTrackedMesh(mesh);
    }
    for (const mesh of [...tracked]) {
      if (!live.has(mesh)) removeTrackedMesh(mesh);
    }
  };

  const ensureSynced = () => {
    if (scene.meshes.length !== tracked.size) resyncFromSceneMeshes();
  };

  const syncVisibleSubtree = (node: NodeInternals) => {
    if (tracked.has(node as unknown as AbstractMesh))
      syncMesh(node as unknown as AbstractMesh);
    if (!tracker.hasInheritVisibility) return;
    const children = node._children;
    if (!children) return;
    for (let i = 0; i < children.length; i++)
      syncVisibleSubtree(children[i] as NodeInternals);
  };

  const tracker: SceneTracker = {
    hasInheritVisibility: false,
    onNodeEnabledOrParent(node: Node) {
      if (tracked.has(node as AbstractMesh)) syncMesh(node as AbstractMesh);
    },
    onNodeVisible(node: Node) {
      syncVisibleSubtree(node as NodeInternals);
    },
    onInheritVisibility(node: Node, value: boolean) {
      if (value) tracker.hasInheritVisibility = true;
      syncVisibleSubtree(node as NodeInternals);
    },
    onMeshVisibility(mesh: AbstractMesh) {
      if (tracked.has(mesh)) syncMesh(mesh);
      const instances = (mesh as Mesh).instances;
      if (instances?.length) {
        for (let i = 0; i < instances.length; i++) {
          const inst = instances[i]!;
          if (tracked.has(inst)) syncMesh(inst);
        }
      }
    },
    onMeshLayerMask(mesh: AbstractMesh) {
      if (tracked.has(mesh)) syncMesh(mesh, true);
    },
    onMeshFreezeChanged(node: TransformNode) {
      if (tracked.has(node as AbstractMesh))
        syncMesh(node as AbstractMesh, false, undefined, true);
    },
    onMeshBoundsChanged(mesh: AbstractMesh) {
      if (tracked.has(mesh) && staticEntries.has(mesh)) {
        if (!placeStaticEntry(mesh)) {
          swapAdd(drawnDynamicList, drawnDynamicIdx, mesh);
          meshBucket.set(mesh, 3);
        }
      }
    },
    onMeshThinInstancesChanged(mesh: Mesh) {
      if (tracked.has(mesh)) syncMesh(mesh, false, undefined, true);
    },
    onMeshInstancesChanged(source: Mesh, added?: InstancedMesh) {
      if (tracked.has(source)) syncMesh(source, false, undefined, true);
      if (added && tracked.has(added)) syncMesh(added, false, source);
    },
  };

  sceneTrackers.set(scene, tracker);
  installPrototypeHooks();

  // Synchronously observe scene.addMesh (onNewMeshAddedObservable is deferred via SetImmediate).
  const origAddMesh = scene.addMesh;
  scene.addMesh = function (newMesh: AbstractMesh, recursive?: boolean) {
    origAddMesh.call(this, newMesh, recursive);
    if (!disposed) addTrackedMesh(newMesh);
  };
  const removedObserver = scene.onMeshRemovedObservable.add((mesh) => {
    if (!disposed) removeTrackedMesh(mesh);
  });

  // Seed existing scene meshes.
  for (let i = 0; i < scene.meshes.length; i++) {
    addTrackedMesh(scene.meshes[i]!);
  }

  receiverRevisions.set(drawableList, () => {
    ensureSynced();
    return rev;
  });

  const recomputeCellBounds = (cell: SpatialCell) => {
    const entries = cell.entries;
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity;
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      if (e.minX < minX) minX = e.minX;
      if (e.minY < minY) minY = e.minY;
      if (e.minZ < minZ) minZ = e.minZ;
      if (e.maxX > maxX) maxX = e.maxX;
      if (e.maxY > maxY) maxY = e.maxY;
      if (e.maxZ > maxZ) maxZ = e.maxZ;
    }
    cell.minX = minX;
    cell.minY = minY;
    cell.minZ = minZ;
    cell.maxX = maxX;
    cell.maxY = maxY;
    cell.maxZ = maxZ;
    cell.boundsDirty = false;
  };

  const cleanupOwners = () => {
    // Else the glow or a shadow would still find the instances of the last picture that showed them.
    // Only visit regular instance owners prepared recently; once reset they leave the active reset list.
    let write = 0;
    for (let i = 0; i < activeResetOwners.length; i++) {
      const owner = activeResetOwners[i]!;
      if (owner.isDisposed()) {
        owners.delete(owner);
        activeResetSet.delete(owner);
        continue;
      }
      if (owners.get(owner) === turn) {
        activeResetOwners[write++] = owner;
        continue;
      }
      owner._preActivate();
      activeResetSet.delete(owner);
    }
    activeResetOwners.length = write;
  };

  const candidates: Scene["getActiveMeshCandidates"] = function () {
    const upstream = previous.call(scene);
    // A custom selector can have observable side effects even for hidden uses.
    if (disposed || !enabled() || typeof scene.customLODSelector === "function")
      return upstream;
    if (emitters.size > 0) emitters.clear();
    const systems = scene.particleSystems;
    for (let i = 0; i < systems.length; i++) {
      const system = systems[i]!;
      if (system.isStarted()) emitters.add(system.emitter);
    }
    result.length = 0;
    turn++;

    // Fallback when an upstream provider wrapped before us returns a custom subset.
    if (
      upstream.data !== scene.meshes ||
      upstream.length !== scene.meshes.length
    ) {
      for (let i = 0; i < upstream.length; i++) {
        const mesh = upstream.data[i]!;
        if (drawn(mesh)) {
          if (mesh.isAnInstance) prepare((mesh as InstancedMesh).sourceMesh);
          if (mesh.hasInstances || owners.has(mesh)) prepare(mesh);
          else result.data[result.length++] = mesh;
          continue;
        }
        if (
          (emitters.size > 0 && emitters.has(mesh)) ||
          mesh.actionManager?.hasSpecificTriggers2(12, 13)
        )
          prepare(mesh);
        else if (metAt[i] !== mesh || (i + turn) % HIDDEN_OWNER_EVERY === 0) {
          metAt[i] = mesh;
          if (mesh.hasInstances || mesh.hasThinInstances) prepare(mesh);
        }
      }
      metAt.length = upstream.length;
      result.data.length = result.length;
      cleanupOwners();
      return result;
    }

    ensureSynced();
    // Babylon computes a frozen mesh anew once it is dirty (new parent, new position vector).
    // It leaves its cell before the lists are read, or it would miss this picture.
    for (const mesh of staticEntries.keys())
      if (isDirty(mesh) || mesh.alwaysSelectAsActiveMesh)
        syncMesh(mesh, false, undefined, true);

    // 1. Dynamic / instanced / un-celled drawn meshes.
    for (let i = 0; i < drawnDynamicList.length; i++) {
      const mesh = drawnDynamicList[i]!;
      if (mesh.isAnInstance) prepare((mesh as InstancedMesh).sourceMesh);
      if (mesh.hasInstances || owners.has(mesh)) prepare(mesh);
      else result.data[result.length++] = mesh;
    }

    // 2. Frozen static drawn meshes grouped by spatial cell.
    const planes = scene.frustumPlanes;
    const canFrustumCull =
      !scene.skipFrustumClipping &&
      !!scene.activeCamera &&
      !!planes &&
      planes.length >= 6;
    if (canFrustumCull) {
      const p0 = planes[0]!,
        p1 = planes[1]!,
        p2 = planes[2]!,
        p3 = planes[3]!,
        p4 = planes[4]!,
        p5 = planes[5]!;
      const p0x = p0.normal.x,
        p0y = p0.normal.y,
        p0z = p0.normal.z,
        p0d = p0.d;
      const p1x = p1.normal.x,
        p1y = p1.normal.y,
        p1z = p1.normal.z,
        p1d = p1.d;
      const p2x = p2.normal.x,
        p2y = p2.normal.y,
        p2z = p2.normal.z,
        p2d = p2.d;
      const p3x = p3.normal.x,
        p3y = p3.normal.y,
        p3z = p3.normal.z,
        p3d = p3.d;
      const p4x = p4.normal.x,
        p4y = p4.normal.y,
        p4z = p4.normal.z,
        p4d = p4.d;
      const p5x = p5.normal.x,
        p5y = p5.normal.y,
        p5z = p5.normal.z,
        p5d = p5.d;
      const out = result.data;
      let len = result.length;

      for (let ci = 0; ci < activeCells.length; ci++) {
        const cell = activeCells[ci]!;
        if (cell.boundsDirty) recomputeCellBounds(cell);
        const minX = cell.minX,
          minY = cell.minY,
          minZ = cell.minZ;
        const maxX = cell.maxX,
          maxY = cell.maxY,
          maxZ = cell.maxZ;
        // Outside test against all 6 planes using positive vertex.
        if (
          p0x * (p0x >= 0 ? maxX : minX) +
            p0y * (p0y >= 0 ? maxY : minY) +
            p0z * (p0z >= 0 ? maxZ : minZ) +
            p0d <
            FRUSTUM_EPS ||
          p1x * (p1x >= 0 ? maxX : minX) +
            p1y * (p1y >= 0 ? maxY : minY) +
            p1z * (p1z >= 0 ? maxZ : minZ) +
            p1d <
            FRUSTUM_EPS ||
          p2x * (p2x >= 0 ? maxX : minX) +
            p2y * (p2y >= 0 ? maxY : minY) +
            p2z * (p2z >= 0 ? maxZ : minZ) +
            p2d <
            FRUSTUM_EPS ||
          p3x * (p3x >= 0 ? maxX : minX) +
            p3y * (p3y >= 0 ? maxY : minY) +
            p3z * (p3z >= 0 ? maxZ : minZ) +
            p3d <
            FRUSTUM_EPS ||
          p4x * (p4x >= 0 ? maxX : minX) +
            p4y * (p4y >= 0 ? maxY : minY) +
            p4z * (p4z >= 0 ? maxZ : minZ) +
            p4d <
            FRUSTUM_EPS ||
          p5x * (p5x >= 0 ? maxX : minX) +
            p5y * (p5y >= 0 ? maxY : minY) +
            p5z * (p5z >= 0 ? maxZ : minZ) +
            p5d <
            FRUSTUM_EPS
        ) {
          continue;
        }
        const entries = cell.entries;
        // Completely-inside test using negative vertex: skips per-mesh checks.
        if (
          entries.length === 1 ||
          (p0x * (p0x >= 0 ? minX : maxX) +
            p0y * (p0y >= 0 ? minY : maxY) +
            p0z * (p0z >= 0 ? minZ : maxZ) +
            p0d >=
            0 &&
            p1x * (p1x >= 0 ? minX : maxX) +
              p1y * (p1y >= 0 ? minY : maxY) +
              p1z * (p1z >= 0 ? minZ : maxZ) +
              p1d >=
              0 &&
            p2x * (p2x >= 0 ? minX : maxX) +
              p2y * (p2y >= 0 ? minY : maxY) +
              p2z * (p2z >= 0 ? minZ : maxZ) +
              p2d >=
              0 &&
            p3x * (p3x >= 0 ? minX : maxX) +
              p3y * (p3y >= 0 ? minY : maxY) +
              p3z * (p3z >= 0 ? minZ : maxZ) +
              p3d >=
              0 &&
            p4x * (p4x >= 0 ? minX : maxX) +
              p4y * (p4y >= 0 ? minY : maxY) +
              p4z * (p4z >= 0 ? minZ : maxZ) +
              p4d >=
              0 &&
            p5x * (p5x >= 0 ? minX : maxX) +
              p5y * (p5y >= 0 ? minY : maxY) +
              p5z * (p5z >= 0 ? minZ : maxZ) +
              p5d >=
              0)
        ) {
          for (let j = 0; j < entries.length; j++)
            out[len++] = entries[j]!.mesh;
          continue;
        }
        // Cell straddles a plane: test each mesh's cached world AABB.
        for (let j = 0; j < entries.length; j++) {
          const e = entries[j]!;
          if (
            p0x * (p0x >= 0 ? e.maxX : e.minX) +
              p0y * (p0y >= 0 ? e.maxY : e.minY) +
              p0z * (p0z >= 0 ? e.maxZ : e.minZ) +
              p0d <
              FRUSTUM_EPS ||
            p1x * (p1x >= 0 ? e.maxX : e.minX) +
              p1y * (p1y >= 0 ? e.maxY : e.minY) +
              p1z * (p1z >= 0 ? e.maxZ : e.minZ) +
              p1d <
              FRUSTUM_EPS ||
            p2x * (p2x >= 0 ? e.maxX : e.minX) +
              p2y * (p2y >= 0 ? e.maxY : e.minY) +
              p2z * (p2z >= 0 ? e.maxZ : e.minZ) +
              p2d <
              FRUSTUM_EPS ||
            p3x * (p3x >= 0 ? e.maxX : e.minX) +
              p3y * (p3y >= 0 ? e.maxY : e.minY) +
              p3z * (p3z >= 0 ? e.maxZ : e.minZ) +
              p3d <
              FRUSTUM_EPS ||
            p4x * (p4x >= 0 ? e.maxX : e.minX) +
              p4y * (p4y >= 0 ? e.maxY : e.minY) +
              p4z * (p4z >= 0 ? e.maxZ : e.minZ) +
              p4d <
              FRUSTUM_EPS ||
            p5x * (p5x >= 0 ? e.maxX : e.minX) +
              p5y * (p5y >= 0 ? e.maxY : e.minY) +
              p5z * (p5z >= 0 ? e.maxZ : e.minZ) +
              p5d <
              FRUSTUM_EPS
          ) {
            continue;
          }
          out[len++] = e.mesh;
        }
      }
      result.length = len;
    } else {
      const out = result.data;
      let len = result.length;
      for (let ci = 0; ci < activeCells.length; ci++) {
        const entries = activeCells[ci]!.entries;
        for (let j = 0; j < entries.length; j++) out[len++] = entries[j]!.mesh;
      }
      result.length = len;
    }

    // 3. Hidden particle emitters.
    if (emitters.size > 0) {
      for (const emitter of emitters) {
        if (hiddenIdx.has(emitter as AbstractMesh))
          prepare(emitter as AbstractMesh);
      }
    }

    // 4. Hidden meshes with intersection action triggers (12/13).
    if (
      scene.actionManagers.length > 0 &&
      (ActionManager.Triggers[12] || ActionManager.Triggers[13])
    ) {
      for (let i = 0; i < hiddenList.length; i++) {
        const mesh = hiddenList[i]!;
        if (mesh.actionManager?.hasSpecificTriggers2(12, 13)) prepare(mesh);
      }
    }

    // 5. Hidden instance / thin-instance owners: first visit immediately, then staggered every 32 frames.
    for (let i = 0; i < hiddenOwnerList.length; i++) {
      const mesh = hiddenOwnerList[i]!;
      if (
        !seenWarmupOwners.has(mesh) ||
        (i + turn) % HIDDEN_OWNER_EVERY === 0
      ) {
        seenWarmupOwners.add(mesh);
        if (mesh.hasInstances || mesh.hasThinInstances) prepare(mesh);
      }
    }

    result.data.length = result.length;
    cleanupOwners();
    return result;
  };
  scene.getActiveMeshCandidates = candidates;

  return {
    receivers() {
      if (disposed || !enabled()) return scene.meshes;
      ensureSynced();
      return drawableList;
    },
    receiversRevision() {
      ensureSynced();
      return rev;
    },
    materialUses() {
      if (disposed || !enabled()) return scene.meshes;
      ensureSynced();
      let len = 0;
      for (let i = 0; i < drawnDynamicList.length; i++)
        materialUses[len++] = drawnDynamicList[i]!;
      for (let ci = 0; ci < activeCells.length; ci++) {
        const entries = activeCells[ci]!.entries;
        for (let j = 0; j < entries.length; j++)
          materialUses[len++] = entries[j]!.mesh;
      }
      for (let i = 0; i < hiddenList.length; i++) {
        const mesh = hiddenList[i]!;
        if (!isStaticMaterialUse(mesh)) materialUses[len++] = mesh;
      }
      materialUses.length = len;
      return materialUses;
    },
    /** `hidden`: also the hidden uses that keep a shared material live. */
    materialUseScan(hidden = true): MaterialUseScan | undefined {
      if (disposed || !enabled()) return undefined;
      ensureSynced();
      let len = 0;
      for (let i = 0; i < drawnDynamicList.length; i++) {
        const mesh = drawnDynamicList[i]!;
        materialUses[len] = mesh;
        materialVisible[len] = true;
        materialEligible[len] = isStaticMaterialUse(mesh);
        len++;
      }
      for (let ci = 0; ci < activeCells.length; ci++) {
        const entries = activeCells[ci]!.entries;
        for (let j = 0; j < entries.length; j++) {
          const mesh = entries[j]!.mesh;
          materialUses[len] = mesh;
          materialVisible[len] = true;
          materialEligible[len] = isStaticMaterialUse(mesh);
          len++;
        }
      }
      if (hidden) {
        for (let i = 0; i < hiddenList.length; i++) {
          const mesh = hiddenList[i]!;
          const elig = isStaticMaterialUse(mesh);
          if (!elig) {
            materialUses[len] = mesh;
            materialVisible[len] = false;
            materialEligible[len] = false;
            len++;
          }
        }
      }
      materialUses.length = len;
      materialVisible.length = len;
      materialEligible.length = len;
      materialScan.length = len;
      return materialScan;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (scene.getActiveMeshCandidates === candidates)
        scene.getActiveMeshCandidates = previous;
      scene.addMesh = origAddMesh;
      scene.onMeshRemovedObservable.remove(removedObserver);
      if (sceneTrackers.get(scene) === tracker) sceneTrackers.delete(scene);
      releasePrototypeHooks();
      receiverRevisions.delete(drawableList);
      result.data.length = result.length = 0;
      emitters.clear();
      owners.clear();
      activeResetSet.clear();
      activeResetOwners.length = 0;
      meshBucket.clear();
      tracked.clear();
      drawableList.length = 0;
      drawableIdx.clear();
      drawnDynamicList.length = 0;
      drawnDynamicIdx.clear();
      hiddenList.length = 0;
      hiddenIdx.clear();
      hiddenOwnerList.length = 0;
      hiddenOwnerIdx.clear();
      seenWarmupOwners.clear();
      cells.clear();
      activeCells.length = 0;
      staticEntries.clear();
      metAt.length =
        materialUses.length =
        materialVisible.length =
        materialEligible.length =
        materialScan.length =
          0;
    },
  };
}
