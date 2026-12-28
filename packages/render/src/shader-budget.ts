import type { Scene } from "@babylonjs/core/scene";

/** Milliseconds of one picture for everything that builds shaders ahead. */
const SHARE_MS = 2;
type ShaderBudget = ReturnType<typeof createBudget>;
const budgets = new WeakMap<Scene, ShaderBudget>();

function createBudget(scene: Scene) {
  const engine = scene.getEngine();
  let compiled = -1,
    frame = -1,
    spent = 0;
  const observer = engine.onBeforeShaderCompilationObservable.add(() => {
    compiled = scene.getFrameId();
  });
  scene.onDisposeObservable.addOnce(() =>
    engine.onBeforeShaderCompilationObservable.remove(observer),
  );
  return {
    /** A new shader was built in this picture, by whoever. */
    built: () => compiled === scene.getFrameId(),
    /** Nothing more in this picture. */
    due() {
      const now = scene.getFrameId();
      if (frame !== now) {
        frame = now;
        spent = 0;
      }
      return compiled === now || spent >= SHARE_MS;
    },
    /** Counts work, not the wait between two callers. */
    charge(started: number) {
      spent += performance.now() - started;
    },
  };
}

/** One limit for the whole scene: at most one new shader in a picture, and a few milliseconds of looking.
 * Whoever builds shaders before something shows asks it, so that several lists never add up to a stop. */
export function shaderBudget(scene: Scene): ShaderBudget {
  let budget = budgets.get(scene);
  if (!budget) budgets.set(scene, (budget = createBudget(scene)));
  return budget;
}
export const shaderFrameBusy = (scene: Scene) => shaderBudget(scene).due();
