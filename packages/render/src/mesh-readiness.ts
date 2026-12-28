import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { Pause } from "./steps";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";

/** The draw cohort beneath a hidden staging root. Respect disabled child groups
 * and invisible source meshes, but ignore the staging root's own disabled flag. */
export function renderRootMeshes(
  root: TransformNode,
  includeDisabled = false,
): AbstractMesh[] {
  return root.getChildMeshes().filter((mesh) => {
    if (includeDisabled) return mesh.getTotalVertices() > 0;
    if (!mesh.isVisible || mesh.visibility <= 0 || !mesh.getTotalVertices())
      return false;
    for (let node = mesh; node !== root;) {
      if (!node.isEnabled(false)) return false;
      const parent = node.parent;
      if (!parent || parent === root) break;
      node = parent as AbstractMesh;
    }
    return true;
  });
}

/** Checks real material/texture/instance variants and starts pending shaders.
 * Unlike forceCompilationAsync, it owns no SDK timer that outlives revocation. */
export function renderRootReady(root: TransformNode, includeDisabled = false) {
  if (root.isDisposed() || root.getScene().isDisposed) return false;
  let ready = true;
  for (const mesh of renderRootMeshes(root, includeDisabled))
    if (!mesh.isReady(true)) ready = false;
  return ready;
}

/** Startup warming also runs before the render loop exists. Dispose cancels the
 * owned poll immediately; descriptor changes cancel it on the next check. */
export function waitForRenderRoot(
  root: TransformNode,
  current: () => boolean,
  includeDisabled = false,
) {
  const scene = root.getScene();
  return new Promise<boolean>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const finish = (ready: boolean, error?: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      scene.onDisposeObservable.remove(sceneObserver);
      root.onDisposeObservable.remove(rootObserver);
      if (error !== undefined) reject(error);
      else resolve(ready);
    };
    const sceneObserver = scene.onDisposeObservable.add(() => finish(false));
    const rootObserver = root.onDisposeObservable.add(() => finish(false));
    const check = () => {
      if (root.isDisposed() || scene.isDisposed || !current())
        return finish(false);
      try {
        if (renderRootReady(root, includeDisabled)) return finish(true);
        timer = setTimeout(check, 16);
      } catch (error) {
        finish(false, error);
      }
    };
    check();
  });
}

/** The pause between two frames, for `buildShadersAhead`. */
export const framePassed = (scene: Scene) =>
  new Promise<void>((done) =>
    scene.onAfterRenderObservable.addOnce(() => done()),
  );

/** Parallel compilation (KHR_parallel_shader_compile when present) belongs
 * to Babylon. Let a cache hit through immediately but give a new program the
 * rest of this frame, even when a different root started it. */
const budgets = new WeakMap<Scene, ReturnType<typeof createBudget>>();
function createBudget(scene: Scene) {
  const engine = scene.getEngine();
  let compiled = -1,
    frame = -1,
    spent = 0,
    drawn = -1;
  let target: RenderTargetWrapper | undefined;
  const observer = engine.onBeforeShaderCompilationObservable.add(() => {
    compiled = scene.getFrameId();
  });
  scene.onDisposeObservable.addOnce(() => {
    engine.onBeforeShaderCompilationObservable.remove(observer);
    target?.dispose();
  });
  const due = () => {
    const now = scene.getFrameId();
    if (frame !== now) {
      frame = now;
      spent = 0;
    }
    return compiled === now || spent >= 2;
  };
  return {
    due,
    // Count work, not the wait between two callers (e.g. a planet upload
    // early in the picture, followed by a hidden station after render).
    charge(started: number) {
      spent += performance.now() - started;
    },
    draw(mesh: AbstractMesh) {
      // A tiny WebGL draw pays first-use driver cost. WebGPU uses its existing
      // pipeline prewarmer. Ordinary instances need a visible batch, so leave
      // those with the real instance compilation above.
      if (
        engine.isWebGPU ||
        engine._currentRenderTarget ||
        (engine.getClassName() !== "ThinEngine" &&
          engine.getClassName() !== "Engine") ||
        !(mesh instanceof Mesh) ||
        mesh.instances.length ||
        mesh.isEnabled() ||
        mesh.subMeshes.length !== 1 ||
        drawn === frame ||
        due()
      )
        return;
      drawn = frame;
      target ??= engine.createRenderTargetTexture(2, {
        generateMipMaps: false,
      });
      engine.bindFramebuffer(target, undefined, 2, 2, true);
      try {
        mesh.directRender();
        return true;
      } finally {
        engine.restoreDefaultFramebuffer();
        scene.resetCachedMaterial();
      }
    },
  };
}
export function shaderFrameBusy(scene: Scene) {
  return budgets.get(scene)?.due() ?? false;
}

const isReady = (mesh: AbstractMesh, copied: boolean) =>
  copied && mesh instanceof Mesh
    ? mesh.isReady(true, true)
    : mesh.isReady(true);

/** Drain one cohort, yielding on either CPU time or a shader miss. Always
 * recheck the lease on resumption, including after descriptor revocation. */
export async function buildShadersAhead(
  meshes: readonly AbstractMesh[],
  pause: Pause,
  current: () => boolean,
  copied = false,
  warmDraw = false,
) {
  let waiting = meshes.filter((mesh) => mesh.getTotalVertices() > 0);
  const scene = waiting[0]?.getScene();
  if (!scene || scene.isDisposed) return;
  let budget = budgets.get(scene);
  if (!budget) budgets.set(scene, (budget = createBudget(scene)));
  let sampled = false;
  for (let turn = 0; turn < 200 && waiting.length; turn++) {
    await pause();
    const left: AbstractMesh[] = [];
    for (const mesh of waiting) {
      while (current() && !scene.isDisposed && budget.due()) {
        const at = scene.getFrameId();
        await pause();
        // Loading screens can pump a custom scheduler before scene.render runs.
        if (at === scene.getFrameId()) break;
      }
      if (!current() || scene.isDisposed) return;
      if (mesh.isDisposed()) continue;
      const started = performance.now();
      if (!isReady(mesh, copied)) left.push(mesh);
      else if (warmDraw && !sampled) sampled = budget.draw(mesh) === true;
      budget.charge(started);
    }
    waiting = left;
  }
}
