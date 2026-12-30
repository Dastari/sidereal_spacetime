import { Camera } from "@babylonjs/core/Cameras/camera";
import { Matrix } from "@babylonjs/core/Maths/math.vector";

export type ProjectionTargetSize =
  | { getRenderWidth(): number; getRenderHeight(): number }
  | { readonly width: number; readonly height: number };

interface CachedProjection {
  matrix: Matrix;
  width: number;
  height: number;
  fov: number;
  fovMode: number;
  minZ: number;
  maxZ: number;
  projectionPlaneTilt: number;
  viewportW: number;
  viewportH: number;
  rightHanded: boolean;
  halfZ: boolean;
  reverseDepth: boolean;
}

interface CameraInternals {
  _doNotComputeProjectionMatrix: boolean;
  _refreshFrustumPlanes: boolean;
}

const projections = new WeakMap<Camera, CachedProjection>();

/**
 * Freeze a perspective camera's projection matrix to match a render target's
 * own dimensions instead of the screen's aspect ratio.
 *
 * Babylon's ObjectRenderer.initRender calls camera.getProjectionMatrix(true)
 * before binding a RenderTargetTexture, so an unfrozen perspective camera
 * computes its projection with the main canvas's aspect ratio. Rebuilds and
 * refreshes frustum planes whenever size, lens, range, viewport, or engine
 * depth conventions change.
 */
export function syncTargetProjection(
  camera: Camera,
  target: ProjectionTargetSize,
): Matrix {
  const width = Math.max(
    1,
    "getRenderWidth" in target ? target.getRenderWidth() : target.width,
  );
  const height = Math.max(
    1,
    "getRenderHeight" in target ? target.getRenderHeight() : target.height,
  );
  if (camera.minZ <= 0) camera.minZ = 0.1;
  const maxZ = camera.ignoreCameraMaxZ ? 0 : camera.maxZ;
  const scene = camera.getScene();
  const engine = camera.getEngine();
  const rightHanded = scene.useRightHandedSystem;
  const halfZ = engine.isNDCHalfZRange;
  const reverseDepth = engine.useReverseDepthBuffer;
  const viewportW = camera.viewport.width;
  const viewportH = camera.viewport.height;
  const internal = camera as unknown as CameraInternals;
  let state = projections.get(camera);

  if (
    state &&
    internal._doNotComputeProjectionMatrix &&
    camera.getProjectionMatrix() === state.matrix &&
    state.width === width &&
    state.height === height &&
    state.fov === camera.fov &&
    state.fovMode === camera.fovMode &&
    state.minZ === camera.minZ &&
    state.maxZ === maxZ &&
    state.projectionPlaneTilt === camera.projectionPlaneTilt &&
    state.viewportW === viewportW &&
    state.viewportH === viewportH &&
    state.rightHanded === rightHanded &&
    state.halfZ === halfZ &&
    state.reverseDepth === reverseDepth
  ) {
    return state.matrix;
  }

  if (!state) {
    state = {
      matrix: new Matrix(),
      width,
      height,
      fov: camera.fov,
      fovMode: camera.fovMode,
      minZ: camera.minZ,
      maxZ,
      projectionPlaneTilt: camera.projectionPlaneTilt,
      viewportW,
      viewportH,
      rightHanded,
      halfZ,
      reverseDepth,
    };
    projections.set(camera, state);
  } else {
    state.width = width;
    state.height = height;
    state.fov = camera.fov;
    state.fovMode = camera.fovMode;
    state.minZ = camera.minZ;
    state.maxZ = maxZ;
    state.projectionPlaneTilt = camera.projectionPlaneTilt;
    state.viewportW = viewportW;
    state.viewportH = viewportH;
    state.rightHanded = rightHanded;
    state.halfZ = halfZ;
    state.reverseDepth = reverseDepth;
  }

  const viewportScale =
    viewportW > 0 && viewportH > 0 ? viewportW / viewportH : 1;
  const aspect = (width / height) * viewportScale;
  const znear = reverseDepth ? maxZ : camera.minZ;
  const zfar = reverseDepth ? camera.minZ : maxZ;
  const verticalFixed = camera.fovMode === Camera.FOVMODE_VERTICAL_FIXED;

  if (rightHanded) {
    Matrix.PerspectiveFovRHToRef(
      camera.fov,
      aspect,
      znear,
      zfar,
      state.matrix,
      verticalFixed,
      halfZ,
      camera.projectionPlaneTilt,
      reverseDepth,
    );
  } else {
    Matrix.PerspectiveFovLHToRef(
      camera.fov,
      aspect,
      znear,
      zfar,
      state.matrix,
      verticalFixed,
      halfZ,
      camera.projectionPlaneTilt,
      reverseDepth,
    );
  }

  camera.freezeProjectionMatrix(state.matrix);
  internal._refreshFrustumPlanes = true;
  camera.onProjectionMatrixChangedObservable.notifyObservers(camera);
  return state.matrix;
}
