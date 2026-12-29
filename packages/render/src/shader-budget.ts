import type { Scene } from "@babylonjs/core/scene";

/** Milliseconds of one picture for everything that builds shaders ahead. */
const SHARE_MS = 2;
// The first look outside comes before spare effects, but still waits for
// quiet. Combat takes precedence during a fight, and a crossing never waits.
const rank = { background: 0, combat: 1, outside: 2, next: 3 };
export type ShaderPriority = keyof typeof rank;
type ShaderBudget = ReturnType<typeof createBudget>;
const budgets = new WeakMap<Scene, ShaderBudget>();

function createBudget(scene: Scene) {
  const engine = scene.getEngine();
  let compiled = -1,
    frame = -1,
    coverTicks = 0,
    spent = 0,
    first = 0,
    waiting = 0,
    held = false,
    fighting = false,
    covered: boolean | undefined,
    lit = false;
  const currentTick = () => scene.getFrameId() + coverTicks;
  const rankOf = (priority: ShaderPriority) =>
    fighting && priority === "combat" ? rank.next + 1 : rank[priority];
  const observer = engine.onBeforeShaderCompilationObservable.add(() => {
    compiled = currentTick();
  });
  scene.onDisposeObservable.addOnce(() =>
    engine.onBeforeShaderCompilationObservable.remove(observer),
  );
  return {
    /** A new shader was built in this picture, by whoever. */
    built: () => compiled === currentTick(),
    /** Advance the budget epoch by one tick while draws are held under the loading cover
     * (so scene.getFrameId() stays 0 without locking due() until the cover opens). */
    stepCoverTick() {
      coverTicks++;
    },
    /** Nothing more in this picture. */
    due(priority: ShaderPriority = "next") {
      const mine = rankOf(priority);
      if (held && mine < rank.next) return true;
      const now = currentTick();
      if (frame !== now) {
        // A late caller blocked by this picture's work gets first use of
        // the next one. A revoked request expires after just one picture.
        first = now === frame + 1 ? waiting : 0;
        waiting = 0;
        frame = now;
        spent = 0;
      }
      if (compiled === now || spent >= SHARE_MS || mine < first) {
        waiting = Math.max(waiting, mine);
        return true;
      }
      first = 0;
      return false;
    },
    /** Whether a loading screen stands before the scene. What is only for later waits until it is gone. Nothing: this
     * page has no loading screen. */
    get covered() {
      return covered;
    },
    cover(on: boolean) {
      covered = on;
      lit = false;
    },
    /** Behind the loading screen a ship is dark until it can be shown: only while its place is looked over does each of
     * its meshes have the lamps that it will be drawn with. A shader asked for at another moment is for nothing. */
    get dark() {
      return covered === true && !lit;
    },
    light(on: boolean) {
      lit = on;
    },
    /** `on`: the view just changed, and only what shows next is built. In a fight its own shaders
     * go before all others (view-calm.ts). */
    hold(on: boolean, inFight: boolean) {
      held = on;
      fighting = inFight;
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
