import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";

type SortCompare = (a: SubMesh, b: SubMesh) => number;
type Keyed = SubMesh & {
  _keyAt?: number;
  _keyShader?: number;
  _keyPaint?: number;
  _keySky?: boolean;
};
type RenderingManagerInternal = {
  _customOpaqueSortCompareFn?: (SortCompare | null | undefined)[];
  _customAlphaTestSortCompareFn?: (SortCompare | null | undefined)[];
  _customTransparentSortCompareFn?: (SortCompare | null | undefined)[];
};

/** URL switch (?sortOpaque=0) to compare opaque state sorting off vs on. */
export function sortOpaqueEnabled(
  search: string | undefined = globalThis.location?.search,
): boolean {
  return !search || new URLSearchParams(search).get("sortOpaque") !== "0";
}

/** Sort opaque draws by shader effect, material, light list and geometry so
 * equal GPU pipeline/material/light bindings run consecutively. When a caller
 * (e.g. sky-order.ts) supplies an opaque comparator for non-depth-writing
 * meshes such as the sky dome, delegate those pairs to it so sky ordering stays
 * intact. */
export function compareOpaqueSubMeshesByState(
  a: SubMesh,
  b: SubMesh,
  userCompare?: SortCompare | null,
): number {
  const aMat = a.getMaterial();
  const bMat = b.getMaterial();
  if (userCompare && (aMat?.disableDepthWrite || bMat?.disableDepthWrite)) {
    return userCompare(a, b);
  }
  const aEff = a.effect?.uniqueId ?? -1;
  const bEff = b.effect?.uniqueId ?? -1;
  if (aEff !== bEff) return aEff - bEff;
  const aMatId = aMat?.uniqueId ?? -1;
  const bMatId = bMat?.uniqueId ?? -1;
  if (aMatId !== bMatId) return aMatId - bMatId;
  const aLights = a.getMesh().lightSources;
  const bLights = b.getMesh().lightSources;
  const n = Math.min(aLights.length, bLights.length, 8);
  for (let i = 0; i < n; i++) {
    const diff = aLights[i].uniqueId - bLights[i].uniqueId;
    if (diff !== 0) return diff;
  }
  if (aLights.length !== bLights.length) return aLights.length - bLights.length;
  const aGeo =
    (
      a.getRenderingMesh() as unknown as {
        _geometry?: { uniqueId?: number } | null;
      }
    )._geometry?.uniqueId ?? -1;
  const bGeo =
    (
      b.getRenderingMesh() as unknown as {
        _geometry?: { uniqueId?: number } | null;
      }
    )._geometry?.uniqueId ?? -1;
  return aGeo - bGeo;
}

/** Install state-grouped opaque draw sorting on rendering group 0 while
 * composing cleanly with scene.setRenderingOrder callers such as sky-order. */
export function installOpaqueDrawOrder(
  scene: Scene,
  search: string | undefined = globalThis.location?.search,
) {
  if (!sortOpaqueEnabled(search)) return { dispose() {} };
  const rm = (
    scene as unknown as { _renderingManager?: RenderingManagerInternal }
  )._renderingManager;
  let userOpaque: SortCompare | null =
    rm?._customOpaqueSortCompareFn?.[0] ?? null;
  let userAlpha: SortCompare | null =
    rm?._customAlphaTestSortCompareFn?.[0] ?? null;
  let userTrans: SortCompare | null =
    rm?._customTransparentSortCompareFn?.[0] ?? null;
  let disposed = false;

  // Shader and paint decide nearly every one of the hundreds of comparisons of a picture: each part looks its own
  // up once.
  const look = (part: Keyed, picture: number) => {
    const paint = part.getMaterial();
    part._keyAt = picture;
    part._keyShader = part.effect?.uniqueId ?? -1;
    part._keyPaint = paint?.uniqueId ?? -1;
    part._keySky = !!paint?.disableDepthWrite;
  };
  const compare = (a: Keyed, b: Keyed) => {
    const picture = scene.getRenderId();
    if (a._keyAt !== picture) look(a, picture);
    if (b._keyAt !== picture) look(b, picture);
    if (!userOpaque || !(a._keySky || b._keySky)) {
      if (a._keyShader !== b._keyShader) return a._keyShader! - b._keyShader!;
      if (a._keyPaint !== b._keyPaint) return a._keyPaint! - b._keyPaint!;
    }
    return compareOpaqueSubMeshesByState(a, b, userOpaque);
  };

  const origSetRenderingOrder = scene.setRenderingOrder;
  const wrappedSetRenderingOrder: Scene["setRenderingOrder"] = function (
    this: Scene,
    renderingGroupId,
    opaqueSortCompareFn = null,
    alphaTestSortCompareFn = null,
    transparentSortCompareFn = null,
  ) {
    if (renderingGroupId === 0 && !disposed) {
      userOpaque = opaqueSortCompareFn ?? null;
      userAlpha = alphaTestSortCompareFn ?? null;
      userTrans = transparentSortCompareFn ?? null;
      origSetRenderingOrder.call(this, 0, compare, userAlpha, userTrans);
      return;
    }
    origSetRenderingOrder.call(
      this,
      renderingGroupId,
      opaqueSortCompareFn,
      alphaTestSortCompareFn,
      transparentSortCompareFn,
    );
  };

  scene.setRenderingOrder = wrappedSetRenderingOrder;
  origSetRenderingOrder.call(scene, 0, compare, userAlpha, userTrans);

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      if (scene.setRenderingOrder === wrappedSetRenderingOrder) {
        if (Object.hasOwn(scene, "setRenderingOrder")) {
          delete (scene as { setRenderingOrder?: unknown }).setRenderingOrder;
        }
        if (scene.setRenderingOrder !== origSetRenderingOrder) {
          scene.setRenderingOrder = origSetRenderingOrder;
        }
      }
      if (!scene.isDisposed) {
        origSetRenderingOrder.call(scene, 0, userOpaque, userAlpha, userTrans);
      }
    },
  };
}
