import { Node } from "@babylonjs/core/node";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

// Pinned Babylon 9.25 adapter: the base method invalidates only this node.
// TransformNode's override recursively dirties children, including frozen ones.
const invalidateNode = Node.prototype.markAsDirty;
const stockOf = (constructor: { prototype: TransformNode }) => ({
  compute: constructor.prototype.computeWorldMatrix,
  world: constructor.prototype.getWorldMatrix,
  dirty: constructor.prototype.markAsDirty,
  synchronized: constructor.prototype.isSynchronized,
  localSynchronized: constructor.prototype._isSynchronized,
  parentSynchronized: constructor.prototype.isSynchronizedWithParent,
  // These protected hooks can redirect ancestry or change other transforms.
  parent: (constructor.prototype as unknown as TransformHooks)
    ._getEffectiveParent,
  after: (constructor.prototype as unknown as TransformHooks)
    ._afterComputeWorldMatrix,
  cache: (constructor.prototype as unknown as TransformHooks)._updateCache,
  synced: (constructor.prototype as unknown as TransformHooks)
    ._markSyncedWithParent,
  scaling: (constructor.prototype as unknown as TransformHooks)
    ._updateNonUniformScalingState,
});
const stock = new Map<unknown, ReturnType<typeof stockOf>>(
  [TransformNode, Mesh, InstancedMesh].map((c) => [c, stockOf(c)]),
);
type TransformHooks = {
  _getEffectiveParent: unknown;
  _afterComputeWorldMatrix: unknown;
  _updateCache: unknown;
  _markSyncedWithParent: unknown;
  _updateNonUniformScalingState: unknown;
};

function supported(
  node: Node,
  mode: "rigid" | "live" | "caster" | "cargo" = "rigid",
): node is TransformNode {
  const methods = stock.get(node.constructor);
  if (!methods || !(node instanceof TransformNode)) return false;
  const hooks = node as unknown as TransformHooks;
  if (
    node.computeWorldMatrix !== methods.compute ||
    node.getWorldMatrix !== methods.world ||
    node.markAsDirty !== methods.dirty ||
    node.isSynchronized !== methods.synchronized ||
    node._isSynchronized !== methods.localSynchronized ||
    node.isSynchronizedWithParent !== methods.parentSynchronized ||
    hooks._getEffectiveParent !== methods.parent ||
    hooks._afterComputeWorldMatrix !== methods.after ||
    hooks._updateCache !== methods.cache ||
    hooks._markSyncedWithParent !== methods.synced ||
    hooks._updateNonUniformScalingState !== methods.scaling ||
    (mode !== "live" && node.isWorldMatrixFrozen) ||
    node.billboardMode !== 0 ||
    node.infiniteDistance ||
    node.onAfterWorldMatrixUpdateObservable.hasObservers()
  )
    return false;
  if (node instanceof Mesh || node instanceof InstancedMesh) {
    if (
      node._masterMesh ||
      (mode !== "live" &&
        ((mode === "rigid" && node.skeleton) ||
          node.morphTargetManager ||
          node.bakedVertexAnimationManager)) ||
      (node instanceof Mesh && node.hasThinInstances && mode !== "cargo") ||
      node.doNotSyncBoundingInfo
    )
      return false;
  }
  if (
    node instanceof InstancedMesh &&
    (node.sourceMesh.constructor !== Mesh ||
      node.sourceMesh.billboardMode !== 0 ||
      node.sourceMesh.getLODLevels().length > 0)
  )
    return false;
  return true;
}

// Babylon's same-render shortcut precedes its synchronization check.
// Invalidate only the stale node, after its parent has been brought current.
// computeWorldMatrix still handles the node's own dirty bit (e.g. reparent).
function refreshNode(node: TransformNode, scales?: WeakMap<Node, number>) {
  if (
    !scales ||
    scales.get(node) !== node.scalingDeterminant ||
    !node.isSynchronized()
  )
    invalidateNode.call(node);
  node.computeWorldMatrix();
  scales?.set(node, node.scalingDeterminant);
}

const rigScales = new WeakMap<Node, number>();
function refreshRig(node: Node): boolean {
  if (!supported(node, "caster") || (node.parent && !refreshRig(node.parent)))
    return false;
  refreshNode(node, rigScales);
  return true;
}

/** A joint may have changed since the last read in this very pose. Forcing
 * the whole chain would invalidate all the other bodies on the same deck. */
export function rigWorld(node: TransformNode) {
  return refreshRig(node)
    ? node.worldMatrixFromCache
    : node.computeWorldMatrix(true);
}

/** Reusable synchronous preparation phase that avoids allocating Sets/Arrays per picture. */
export function createReusableOwnedTransformRefresh(
  casterScales?: WeakMap<Node, number>,
  steadyShip = false,
) {
  const visited = new Set<Node>();
  const chain: TransformNode[] = [];
  const run = (mesh: Node) => {
    if (mesh.isDisposed()) return;
    // Crate placements can change independently of the ship. Keep Babylon's
    // bounds refresh on the batch, but let its stock parents stay current.
    const cargo =
      steadyShip &&
      mesh instanceof Mesh &&
      mesh.hasThinInstances &&
      !mesh.skeleton &&
      mesh.refreshBoundingInfo === Mesh.prototype.refreshBoundingInfo &&
      Array.isArray(mesh.metadata?.shipCargoIds) &&
      mesh.thinInstanceRefreshBoundingInfo ===
        Mesh.prototype.thinInstanceRefreshBoundingInfo &&
      mesh.getBoundingInfo === Mesh.prototype.getBoundingInfo &&
      mesh._updateBoundingInfo === Mesh.prototype._updateBoundingInfo &&
      mesh._updateSubMeshesBoundingInfo ===
        Mesh.prototype._updateSubMeshesBoundingInfo;
    const leaf = cargo ? "cargo" : "caster";
    chain.length = 0;
    let safe = true;
    for (
      let node: Node | null = mesh;
      node && !visited.has(node);
      node = node.parent
    ) {
      if (!supported(node, casterScales && node === mesh ? leaf : "rigid")) {
        safe = false;
        break;
      }
      chain.push(node);
    }
    if (!safe) {
      mesh.computeWorldMatrix(true);
      // A custom callback can change a previously visited ancestor or sibling.
      visited.clear();
      return;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const node = chain[i];
      refreshNode(node, cargo && node === mesh ? undefined : casterScales);
      visited.add(node);
    }
  };
  return {
    run,
    reset() {
      if (visited.size > 0) visited.clear();
    },
  };
}

/** One synchronous preparation phase. Without a scale history, force the
 * first refresh of each node. Custom callbacks clear the memo. */
export function createOwnedTransformRefresh(
  casterScales?: WeakMap<Node, number>,
  steadyShip = false,
) {
  return createReusableOwnedTransformRefresh(casterScales, steadyShip).run;
}

/** Refresh the complete shadow-fit list, including disabled banks. */
export function refreshShadowCasterTransforms(
  casters: readonly AbstractMesh[],
) {
  const refresh = createOwnedTransformRefresh();
  for (const mesh of casters) refresh(mesh);
}

type OwnedBank = { root: TransformNode; revision: number; disposed: boolean };
const ownedBanks = new WeakMap<AbstractMesh, OwnedBank>();
/** Goes up when the shape or the place of a part of its bank changes. 0: it has no bank. */
export const shadowBankRevision = (mesh: AbstractMesh) =>
  ownedBanks.get(mesh)?.revision ?? 0;
const boundMethods = new Map<
  unknown,
  Record<"get" | "update" | "sub", unknown>
>(
  [Mesh, InstancedMesh].map((c) => [
    c,
    {
      get: c.prototype.getBoundingInfo,
      update: c.prototype._updateBoundingInfo,
      sub: c.prototype._updateSubMeshesBoundingInfo,
    },
  ]),
);

/** Producer contract: these meshes have fixed local transforms/ancestry under
 * root. The producer must invalidate BEFORE changing those values or replacing
 * bounds; supported geometry API updates automatically invalidate. No metadata
 * or arbitrary scene mesh is inferred to satisfy this ownership contract. */
export function registerOwnedShadowCasterBank(
  root: TransformNode,
  meshes: readonly Mesh[],
) {
  if (!meshes.length || meshes.some((m) => m.parent !== root || !supported(m)))
    throw new Error(
      "Owned shadow bank requires stock rigid children of its root",
    );
  const bank: OwnedBank = { root, revision: 0, disposed: false };
  const restores: (() => void)[] = [];
  const members = new Set(meshes);
  const invalidate = () => {
    if (!bank.disposed) bank.revision++;
  };
  const release = () => {
    if (bank.disposed) return;
    bank.disposed = true;
    root.onDisposeObservable.remove(rootDisposed);
    for (const restore of restores) restore();
    for (const mesh of members)
      if (ownedBanks.get(mesh) === bank) ownedBanks.delete(mesh);
    members.clear();
  };
  const rootDisposed = root.onDisposeObservable.addOnce(release);
  for (const mesh of meshes) {
    if (ownedBanks.has(mesh)) {
      release();
      throw new Error("Shadow bank already registered");
    }
    ownedBanks.set(mesh, bank);
    const disposed = mesh.onDisposeObservable.addOnce(() => {
      if (ownedBanks.get(mesh) === bank) ownedBanks.delete(mesh);
      members.delete(mesh);
      invalidate();
      if (!members.size) release();
    });
    restores.push(() => mesh.onDisposeObservable.remove(disposed));
  }
  for (const geometry of new Set(
    meshes.map((m) => m.geometry).filter((g) => !!g),
  )) {
    const previous = geometry.onGeometryUpdated;
    const callback: typeof previous = (...args) => {
      invalidate();
      previous?.(...args);
    };
    geometry.onGeometryUpdated = callback;
    restores.push(() => {
      if (geometry.onGeometryUpdated === callback)
        geometry.onGeometryUpdated = previous;
    });
  }
  return { invalidate, dispose: release };
}

function isCasterVisible(mesh: AbstractMesh): boolean {
  return (
    !mesh.isDisposed() &&
    mesh.isEnabled() &&
    mesh.isVisible &&
    mesh.visibility > 0
  );
}

function isDeformingCaster(mesh: AbstractMesh): boolean {
  return Boolean(
    mesh.skeleton ||
    mesh.morphTargetManager ||
    mesh.bakedVertexAnimationManager ||
    (mesh instanceof Mesh && mesh.hasThinInstances),
  );
}

/** One shadow owner. Root matrix comparison is per producer-owned bank, never
 * a full per-leaf fingerprint. Unowned actors keep forced preparation. Unknown
 * callback paths restore the original ordered phase and discard bank history. */
export function createShadowCasterTransformCache() {
  const steadyShip =
    new URLSearchParams(globalThis.location?.search).get("steadyShip") !== "0";
  let history = new WeakMap<
    OwnedBank,
    {
      values: Float64Array;
      revision: number;
      token: object;
      determinant: number;
    }
  >();
  const prepared = new WeakMap<AbstractMesh, object>();
  const determinants = new WeakMap<Node, number>();
  let hasSnapshot = false;
  let lastIds: number[] = [];
  let lastVisible: boolean[] = [];
  let lastBankSnapshots = new WeakMap<
    OwnedBank,
    { revision: number; values: Float64Array }
  >();
  let lastUnownedMatrices = new WeakMap<AbstractMesh, Float64Array>();
  /** Actor parts nobody sees, for example a folded pack. Their pose follows
   * the crew in every frame, but they draw nothing into the shadow map. */
  const hidden: AbstractMesh[] = [];
  /** Every caster and all nodes above it, each once. Kept while the list and
   * the parents are the same; walked again after any change. */
  const nodes: Node[] = [];
  const parents: (Node | null)[] = [];
  const listed: AbstractMesh[] = [];
  const seenNodes = new Set<Node>();
  const banks = new Set<OwnedBank>();
  const dirtyBanks = new Set<OwnedBank>();
  const steadyRefresh = createReusableOwnedTransformRefresh(
    determinants,
    steadyShip,
  );
  const rootRefresh = createReusableOwnedTransformRefresh(determinants, false);
  const plainRefresh = createReusableOwnedTransformRefresh();
  const refreshAllCasters = (casters: readonly AbstractMesh[]) => {
    plainRefresh.reset();
    for (let i = 0; i < casters.length; i++) plainRefresh.run(casters[i]);
  };
  function nodesAbove(casters: readonly AbstractMesh[]): readonly Node[] {
    let same = listed.length === casters.length;
    for (let i = 0; same && i < listed.length; i++)
      same = listed[i] === casters[i];
    for (let i = 0; same && i < nodes.length; i++)
      same = nodes[i].parent === parents[i] && !nodes[i].isDisposed();
    if (same) return nodes;
    nodes.length = parents.length = 0;
    listed.length = casters.length;
    seenNodes.clear();
    for (let i = 0; i < casters.length; i++) {
      listed[i] = casters[i];
      if (casters[i].isDisposed()) continue;
      for (
        let node: Node | null = casters[i];
        node && !seenNodes.has(node);
        node = node.parent
      ) {
        seenNodes.add(node);
        nodes.push(node);
        parents.push(node.parent);
      }
    }
    seenNodes.clear();
    return nodes;
  }
  function recordDirty(
    casters: readonly AbstractMesh[],
    banks: ReadonlySet<OwnedBank>,
    forceDirty = false,
  ): { dirty: boolean } {
    let dirty = forceDirty || !hasSnapshot;
    hasSnapshot = true;
    const count = casters.length;
    if (lastIds.length !== count) {
      dirty = true;
      lastIds.length = count;
      lastVisible.length = count;
    }
    for (let i = 0; i < count; i++) {
      const mesh = casters[i];
      if (lastIds[i] !== mesh.uniqueId) {
        dirty = true;
        lastIds[i] = mesh.uniqueId;
      }
      const visible = isCasterVisible(mesh);
      if (lastVisible[i] !== visible) {
        dirty = true;
        lastVisible[i] = visible;
      }
      if (visible && isDeformingCaster(mesh)) dirty = true;
      const bank = ownedBanks.get(mesh);
      // A hidden caster draws nothing. Its return is a change of visibility.
      if (visible && (!bank || bank.disposed)) {
        const matrix = mesh.worldMatrixFromCache.m;
        let prev = lastUnownedMatrices.get(mesh);
        if (!prev) {
          dirty = true;
          prev = Float64Array.from(matrix);
          lastUnownedMatrices.set(mesh, prev);
        } else {
          for (let j = 0; j < 16; j++) {
            if (!Object.is(matrix[j], prev[j])) {
              dirty = true;
              prev[j] = matrix[j];
            }
          }
        }
      }
    }
    for (const bank of banks) {
      const matrix = bank.root.worldMatrixFromCache.m;
      let prev = lastBankSnapshots.get(bank);
      if (!prev) {
        dirty = true;
        prev = { revision: bank.revision, values: Float64Array.from(matrix) };
        lastBankSnapshots.set(bank, prev);
      } else {
        if (prev.revision !== bank.revision) {
          dirty = true;
          prev.revision = bank.revision;
        }
        for (let j = 0; j < 16; j++) {
          if (!Object.is(matrix[j], prev.values[j])) {
            dirty = true;
            prev.values[j] = matrix[j];
          }
        }
      }
    }
    return { dirty };
  }
  return {
    update(casters: readonly AbstractMesh[]): { dirty: boolean } {
      hidden.length = 0;
      banks.clear();
      for (let i = 0; i < casters.length; i++) {
        const mesh = casters[i];
        const bank = ownedBanks.get(mesh);
        if (bank && !bank.disposed && !mesh.isDisposed()) banks.add(bank);
      }
      if (!banks.size) {
        steadyRefresh.reset();
        for (let i = 0; i < casters.length; i++) {
          const mesh = casters[i];
          if (!isCasterVisible(mesh)) hidden.push(mesh);
          else steadyRefresh.run(mesh);
        }
        return recordDirty(casters, banks);
      }
      // Moving/content-changing banks use the original phase immediately.
      // Inspect only a few owned roots here; avoid leaf qualification overhead
      // on frames where nothing could be skipped.
      let moving = false;
      rootRefresh.reset();
      for (const bank of banks) {
        let written = false;
        for (let node: Node | null = bank.root; node; node = node.parent) {
          if (!supported(node, "live")) {
            history = new WeakMap();
            refreshAllCasters(casters);
            return recordDirty(casters, banks, true);
          }
          const raw = node as unknown as {
            _isDirty: boolean;
            _position: { _isDirty: boolean };
            _rotation: { _isDirty: boolean };
            _scaling: { _isDirty: boolean };
            _rotationQuaternion?: { _isDirty: boolean };
            scalingDeterminant: number;
          };
          written ||=
            raw._isDirty ||
            raw._position._isDirty ||
            raw._rotation._isDirty ||
            raw._scaling._isDirty ||
            !!raw._rotationQuaternion?._isDirty;
          moving ||= determinants.get(node) !== raw.scalingDeterminant;
        }
        // The view places the ship again in every frame, mostly at the same
        // place. Only the matrix tells whether that moved anything.
        if (written && !moving) rootRefresh.run(bank.root);
        const previous = history.get(bank),
          matrix = bank.root.worldMatrixFromCache.m;
        moving ||= !previous || previous.revision !== bank.revision;
        if (previous)
          for (let i = 0; i < 16; i++)
            moving ||= !Object.is(matrix[i], previous.values[i]);
      }
      if (moving) {
        refreshAllCasters(casters);
        for (const bank of banks) {
          const matrix = bank.root.worldMatrixFromCache.m;
          const prev = history.get(bank);
          if (prev) {
            for (let i = 0; i < 16; i++) prev.values[i] = matrix[i];
            prev.revision = bank.revision;
            prev.determinant = bank.root.scalingDeterminant;
            prev.token = {};
          } else {
            history.set(bank, {
              values: Float64Array.from(matrix),
              revision: bank.revision,
              determinant: bank.root.scalingDeterminant,
              token: {},
            });
          }
          for (
            let node: TransformNode | null = bank.root;
            node;
            node = node.parent as TransformNode | null
          )
            determinants.set(node, node.scalingDeterminant);
        }
        return recordDirty(casters, banks);
      }
      // Check the existing stock callback boundary, including live crew, before
      // skipping any cohort. No new getter/fingerprint traversal is introduced.
      for (const node of nodesAbove(casters)) {
        const bounds = boundMethods.get(node.constructor);
        if (
          !supported(node, "live") ||
          (bounds &&
            ((node as AbstractMesh).getBoundingInfo !== bounds.get ||
              (node as AbstractMesh)._updateBoundingInfo !== bounds.update ||
              (node as AbstractMesh)._updateSubMeshesBoundingInfo !==
                bounds.sub))
        ) {
          history = new WeakMap();
          refreshAllCasters(casters);
          return recordDirty(casters, banks, true);
        }
      }
      // Reuse the checked scales here too. Forcing the shared ship frame
      // for each live caster dirties the bank we just established was still.
      rootRefresh.reset();
      dirtyBanks.clear();
      for (const bank of banks) {
        let previous = history.get(bank);
        let stale = !previous || previous.revision !== bank.revision;
        for (
          let node: TransformNode | null = bank.root;
          node;
          node = node.parent as TransformNode | null
        ) {
          stale ||=
            !node.isSynchronized() ||
            determinants.get(node) !== node.scalingDeterminant;
        }
        if (stale) rootRefresh.run(bank.root);
        for (
          let node: TransformNode | null = bank.root;
          node;
          node = node.parent as TransformNode | null
        )
          determinants.set(node, node.scalingDeterminant);
        const matrix = bank.root.worldMatrixFromCache.m;
        let changed = !previous || previous.revision !== bank.revision;
        if (previous)
          for (let i = 0; i < 16; i++)
            changed ||= !Object.is(matrix[i], previous.values[i]);
        if (changed) dirtyBanks.add(bank);
        if (!previous) {
          previous = {
            values: new Float64Array(16),
            revision: bank.revision,
            token: {},
            determinant: bank.root.scalingDeterminant,
          };
          history.set(bank, previous);
        }
        if (changed) previous.token = {};
        for (let i = 0; i < 16; i++) previous.values[i] = matrix[i];
        previous.revision = bank.revision;
        previous.determinant = bank.root.scalingDeterminant;
      }
      if (dirtyBanks.size === banks.size) {
        refreshAllCasters(casters);
        for (let i = 0; i < casters.length; i++) {
          const mesh = casters[i];
          const bank = ownedBanks.get(mesh);
          const token = bank && history.get(bank)?.token;
          if (token) prepared.set(mesh, token);
        }
        return recordDirty(casters, banks);
      }
      for (let i = 0; i < casters.length; i++) {
        const mesh = casters[i];
        const bank = ownedBanks.get(mesh);
        const token = bank && history.get(bank)?.token;
        if ((!bank || bank.disposed) && !isCasterVisible(mesh)) {
          hidden.push(mesh);
          continue;
        }
        if (
          !bank ||
          bank.disposed ||
          dirtyBanks.has(bank) ||
          prepared.get(mesh) !== token
        ) {
          rootRefresh.run(mesh);
          if (token) prepared.set(mesh, token);
        }
      }
      return recordDirty(casters, banks);
    },
    /** Before the shadow is fitted again: it still covers the hidden casters,
     * so showing them later cannot change its precision. */
    refreshHidden() {
      if (!hidden.length) return;
      // Hidden skinned parts still contribute their bounds to the light fit.
      // Refresh moved parts even when their outfit is drawn as one mesh.
      steadyRefresh.reset();
      for (let i = 0; i < hidden.length; i++) steadyRefresh.run(hidden[i]);
      hidden.length = 0;
    },
    dispose() {
      hidden.length = nodes.length = parents.length = listed.length = 0;
      banks.clear();
      dirtyBanks.clear();
      seenNodes.clear();
      steadyRefresh.reset();
      rootRefresh.reset();
      plainRefresh.reset();
      history = new WeakMap();
      hasSnapshot = false;
      lastIds = [];
      lastVisible = [];
      lastBankSnapshots = new WeakMap();
      lastUnownedMatrices = new WeakMap();
    },
  };
}
