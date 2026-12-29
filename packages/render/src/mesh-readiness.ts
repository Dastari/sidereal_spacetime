import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { shaderBudget, type ShaderPriority } from "./shader-budget";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { Pause } from "./steps";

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
 * Unlike forceCompilationAsync, it owns no SDK timer that outlives revocation.
 * `inPlay`: for something that comes in the middle of the game. One new shader in a picture. */
export function renderRootReady(
  root: TransformNode,
  includeDisabled = false,
  inPlay = false,
) {
  if (root.isDisposed() || root.getScene().isDisposed) return false;
  const budget = inPlay ? shaderBudget(root.getScene()) : undefined;
  if (budget?.built()) return false;
  let ready = true;
  for (const mesh of renderRootMeshes(root, includeDisabled)) {
    if (!mesh.isReady(true)) ready = false;
    if (budget?.built()) return false;
  }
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

const frameWaiters = new WeakMap<Scene, (() => void)[]>();
/** The pause between two frames, for `buildShadersAhead`. One lasting listener per scene avoids
 * Babylon's deferred-unregister `setTimeout` churn on every frame. */
export function framePassed(scene: Scene): Promise<void> {
  if (scene.isDisposed) return new Promise(() => {});
  let list = frameWaiters.get(scene);
  if (!list) {
    list = [];
    frameWaiters.set(scene, list);
    const after = scene.onAfterRenderObservable.add(() => {
      const pending = list!.splice(0);
      for (let i = 0; i < pending.length; i++) pending[i]!();
    });
    scene.onDisposeObservable.addOnce(() => {
      scene.onAfterRenderObservable.remove(after);
      list!.length = 0;
      frameWaiters.delete(scene);
    });
  }
  return new Promise<void>((done) => {
    list!.push(done);
  });
}

/** Resolve pending `framePassed` waiters without notifying unrelated `onAfterRenderObservable`
 * subscribers (used during held WebGPU loading ticks before the first real draw). */
export function notifyFramePassed(scene: Scene): void {
  shaderBudget(scene).stepCoverTick();
  const list = frameWaiters.get(scene);
  if (!list?.length) return;
  const pending = list.splice(0);
  for (let i = 0; i < pending.length; i++) pending[i]!();
}

/** Force PushMaterial readiness checks to re-evaluate a mesh's current light list and material
 * state even within the same `scene.getRenderId()`, restoring `checkReadyOnEveryCall` afterwards. */
export function restoreMeshEffect(mesh: AbstractMesh): boolean {
  if (mesh.isDisposed() || mesh.getTotalVertices() <= 0) return true;
  const saved: Array<{ material: Material; everyCall: boolean }> = [];
  const seen = new Set<Material>();
  const track = (material: Material | null | undefined) => {
    if (!material || seen.has(material)) return;
    seen.add(material);
    saved.push({ material, everyCall: material.checkReadyOnEveryCall });
    material.checkReadyOnEveryCall = true;
  };
  track(mesh.material);
  if (mesh.subMeshes) {
    for (let i = 0; i < mesh.subMeshes.length; i++) {
      track(mesh.subMeshes[i]?.getMaterial());
    }
  }
  try {
    return mesh.isReady(true);
  } finally {
    for (let i = 0; i < saved.length; i++) {
      saved[i]!.material.checkReadyOnEveryCall = saved[i]!.everyCall;
    }
  }
}

const draws = new WeakMap<
  Scene,
  { frame: number; target: RenderTargetWrapper }
>();
function warm(scene: Scene, mesh: AbstractMesh) {
  const engine = scene.getEngine(),
    frame = scene.getFrameId();
  let slot = draws.get(scene);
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
    slot?.frame === frame ||
    shaderBudget(scene).due()
  )
    return;
  if (!slot) {
    const target = engine.createRenderTargetTexture(2, {
      generateMipMaps: false,
    });
    scene.onDisposeObservable.addOnce(() => target.dispose());
    draws.set(scene, (slot = { frame, target }));
  }
  slot.frame = frame;
  const { target } = slot;
  engine.bindFramebuffer(target, undefined, 2, 2, true);
  try {
    mesh.directRender();
    return true;
  } finally {
    engine.restoreDefaultFramebuffer();
    scene.resetCachedMaterial();
  }
}

function isReady(mesh: AbstractMesh, copied: boolean | "thin") {
  if (!copied || !(mesh instanceof Mesh)) return mesh.isReady(true);
  if (copied !== "thin" || mesh.hasThinInstances)
    return mesh.isReady(true, true);
  // An idle drive has zero vapour instances. Babylon keys THIN_INSTANCES
  // on the count as well as the instance buffers. Restore it before drawing.
  const previous = mesh.forcedInstanceCount;
  try {
    mesh.forcedInstanceCount = 1;
    return mesh.isReady(true, true);
  } finally {
    mesh.forcedInstanceCount = previous;
  }
}
/** Builds the shaders of meshes that will be shown, one new shader in a picture for the whole scene. The
 * lights must be on them already; the light budget of new materials counts them after this task. A slow graphics card gets a second at most.
 * `copied`: they will be shown as copies, which have a shader of their own, and there is no copy yet.
 * `priority`: "next" only for what the very next view cannot do without: it does not wait after a change of
 * view (view-calm.ts). As a function it is asked again before each mesh. */
export async function buildShadersAhead(
  meshes: readonly AbstractMesh[],
  pause: Pause,
  current: () => boolean,
  copied: boolean | "thin" = false,
  warmDraw = false,
  priority: ShaderPriority | (() => ShaderPriority) = "next",
  onReady?: (mesh: AbstractMesh) => void,
) {
  const rank = typeof priority === "function" ? priority : () => priority;
  let waiting = meshes.filter((mesh) => mesh.getTotalVertices() > 0);
  const scene = waiting[0]?.getScene();
  if (!scene || scene.isDisposed) return;
  const budget = shaderBudget(scene);
  let sampled = false;
  for (let turn = 0; turn < 200 && waiting.length; turn++) {
    await pause();
    const left: AbstractMesh[] = [];
    for (const mesh of waiting) {
      while (current() && !scene.isDisposed && budget.due(rank())) {
        const at = scene.getFrameId();
        await pause();
        // Under the loading cover the pause may end before the next picture.
        if (at === scene.getFrameId()) break;
      }
      if (!current() || scene.isDisposed) return;
      if (mesh.isDisposed()) continue;
      const started = performance.now();
      if (!isReady(mesh, copied)) left.push(mesh);
      else {
        if (warmDraw && !sampled) sampled = warm(scene, mesh) === true;
        onReady?.(mesh);
      }
      budget.charge(started);
    }
    waiting = left;
  }
}
