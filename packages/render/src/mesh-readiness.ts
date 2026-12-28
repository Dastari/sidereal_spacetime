import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { steps, type Pause } from "./steps";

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

/** A mesh that takes longer than this many milliseconds has built a shader. */
const BUILT_MS = 2;
/** Checks real material/texture/instance variants and starts pending shaders.
 * Unlike forceCompilationAsync, it owns no SDK timer that outlives revocation.
 * `ms`: for something that comes in the middle of the game. When building took that long, the rest is left for
 * the next picture. */
export function renderRootReady(
  root: TransformNode,
  includeDisabled = false,
  ms = Infinity,
) {
  if (root.isDisposed() || root.getScene().isDisposed) return false;
  let ready = true,
    built = 0;
  for (const mesh of renderRootMeshes(root, includeDisabled)) {
    const begun = performance.now(),
      done = mesh.isReady(true),
      took = performance.now() - begun;
    if (!done) ready = false;
    // What is ready costs a little each time, and always comes to an end.
    if (took > BUILT_MS || !done) built += took;
    if (built > ms) return false;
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

/** The pause between two frames, for `buildShadersAhead`. */
export const framePassed = (scene: Scene) =>
  new Promise<void>((done) =>
    scene.onAfterRenderObservable.addOnce(() => done()),
  );

const isReady = (mesh: AbstractMesh, copied: boolean) =>
  copied && mesh instanceof Mesh
    ? mesh.isReady(true, true)
    : mesh.isReady(true);
/** Builds the shaders of meshes that will be shown, a step for each frame. The
 * lights must be on them already; the light budget of new materials counts them after this task. A slow graphics card gets a second at most.
 * `copied`: they will be shown as copies, which have a shader of their own, and there is no copy yet. */
export async function buildShadersAhead(
  meshes: readonly AbstractMesh[],
  pause: Pause,
  current: () => boolean,
  copied = false,
) {
  const step = steps(pause);
  let waiting = meshes.filter((mesh) => mesh.getTotalVertices() > 0);
  await step.rest();
  for (let turn = 0; turn < 200 && waiting.length; turn++) {
    const left: AbstractMesh[] = [];
    for (const mesh of waiting) {
      if (step.due()) await step.rest();
      if (!current() || mesh.getScene().isDisposed) return;
      if (!mesh.isDisposed() && !isReady(mesh, copied)) left.push(mesh);
    }
    waiting = left;
    await step.rest();
  }
}
