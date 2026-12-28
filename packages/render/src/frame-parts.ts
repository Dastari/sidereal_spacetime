import type { Observable } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { redactEffectName } from "./effect-errors";

/** One part of the work of a frame. Times are script time for each recorded frame. */
export interface FramePart {
  part: string;
  /** Without the parts inside it, so the list adds up. */
  ms: number;
  /** With them; left out when it is the same. */
  withInnerMs?: number;
  /** The longest of one frame. */
  maxMs: number;
  calls: number;
}
interface Entry {
  own: number;
  total: number;
  calls: number;
  now: number;
  max: number;
}
const round = (v: number) => Math.round(v * 1000) / 1000;
/** Smaller parts say nothing: they are joined in one line. */
const LEAST_MS = 0.02;

/** What a listener is, without a name of its own: the start of its code, which can be looked up in the release. */
const codeOf = (callback: unknown) =>
  String(callback)
    .replace(/^(?:async )?(?:function)?\s*\(?[\w$,\s{}.=]*\)?\s*(?:=>)?\s*/, "")
    .replace(/\s+/g, " ")
    .slice(0, 72);

type Timed = { callback: (...args: never[]) => void };

/**
 * Names what a frame spends its script time on: the steps of the engine and every listener that runs with
 * each frame. Only while a recording runs. It stands in front of a few methods and callbacks of this scene
 * and puts all of them back at `stop`.
 */
export function watchFrameParts(scene: Scene, now = () => performance.now()) {
  const parts = new Map<string, Entry>(),
    restore: (() => void)[] = [];
  let inner = 0,
    frames = 0;
  const timed = <A extends unknown[], R>(
    name: string,
    call: (this: unknown, ...args: A) => R,
  ) =>
    /** Keeps `this` of the caller. */
    function (this: unknown, ...args: A): R {
      let entry = parts.get(name);
      if (!entry)
        parts.set(
          name,
          (entry = { own: 0, total: 0, calls: 0, now: 0, max: 0 }),
        );
      const outside = inner,
        start = now();
      inner = 0;
      try {
        return call.apply(this, args);
      } finally {
        const spent = now() - start;
        entry.own += spent - inner;
        entry.now += spent - inner;
        entry.total += spent;
        entry.calls++;
        inner = outside + spent;
      }
    };
  const method = (host: object, key: string, name: string) => {
    const it = host as Record<string, unknown>,
      own = Object.hasOwn(it, key),
      before = it[key];
    if (typeof before !== "function") return;
    const mine = timed(name, before as (...args: unknown[]) => unknown);
    it[key] = mine;
    restore.push(() => {
      // Somebody else may have put another one in front since.
      if (it[key] !== mine) return;
      if (own) it[key] = before;
      else delete it[key];
    });
  };
  const listeners = <T>(name: string, observable?: Observable<T>) => {
    if (!observable) return;
    const wrapped = new Map<unknown, { observer: Timed; before: unknown }>();
    for (const each of observable.observers) {
      const observer = each as unknown as Timed,
        before = observer.callback,
        mine = timed(`${name}: ${codeOf(before)}`, before);
      observer.callback = mine;
      wrapped.set(mine, { observer, before });
    }
    const back = (only?: unknown) => {
      for (const [mine, { observer, before }] of wrapped)
        if (observer.callback === mine && (!only || only === before))
          observer.callback = before as Timed["callback"];
    };
    // Who takes a listener away by its function must still find it.
    const { removeCallback } = observable;
    observable.removeCallback = (callback, scope) => {
      back(callback);
      return removeCallback.call(observable, callback, scope);
    };
    restore.push(() => {
      back();
      delete (observable as Partial<typeof observable>).removeCallback;
    });
  };
  const engine = scene.getEngine();
  method(scene, "render", "the scene: what no other line names");
  method(scene, "animate", "animations");
  method(scene, "_evaluateActiveMeshes", "what is in view");
  method(scene, "finalizeSceneUbo", "camera values");
  method(scene, "_renderForCamera", "around the passes");
  method(scene.renderingManager, "render", "draws of the main pass");
  for (const texture of scene.textures)
    if (texture.isRenderTarget)
      method(texture, "render", `target: ${redactEffectName(texture.name)}`);
  method(engine, "beginFrame", "engine: begin");
  method(engine, "endFrame", "engine: end, sent to the card");
  method(engine, "flushFramebuffer", "engine: sent to the card");
  listeners("before", scene.onBeforeRenderObservable);
  listeners("before camera", scene.onBeforeCameraRenderObservable);
  listeners("before view", scene.onBeforeActiveMeshesEvaluationObservable);
  listeners("after view", scene.onAfterActiveMeshesEvaluationObservable);
  listeners("before targets", scene.onBeforeRenderTargetsRenderObservable);
  listeners("after targets", scene.onAfterRenderTargetsRenderObservable);
  listeners("before draws", scene.onBeforeDrawPhaseObservable);
  listeners("after draws", scene.onAfterDrawPhaseObservable);
  listeners("after camera", scene.onAfterCameraRenderObservable);
  listeners("after", scene.onAfterRenderObservable);
  listeners("begin", engine.onBeginFrameObservable);
  listeners("end", engine.onEndFrameObservable);
  return {
    /** One frame is done. */
    frame() {
      frames++;
      for (const entry of parts.values()) {
        entry.max = Math.max(entry.max, entry.now);
        entry.now = 0;
      }
    },
    stop(): FramePart[] {
      for (const back of restore.reverse()) back();
      if (!frames) return [];
      const all = [...parts].map(([part, e]) => ({
        part,
        ms: round(e.own / frames),
        ...(e.total - e.own > 0.001 * frames && {
          withInnerMs: round(e.total / frames),
        }),
        maxMs: round(e.max),
        calls: Math.round((e.calls / frames) * 10) / 10,
      }));
      const small = all.filter(({ ms }) => ms < LEAST_MS),
        large = all.filter((e) => !small.includes(e));
      large.sort((a, b) => b.ms - a.ms);
      if (small.length)
        large.push({
          part: `${small.length} smaller parts`,
          ms: round(small.reduce((sum, { ms }) => sum + ms, 0)),
          maxMs: Math.max(...small.map(({ maxMs }) => maxMs)),
          calls: round(small.reduce((sum, { calls }) => sum + calls, 0)),
        });
      return large;
    },
  };
}

/** The same small sum every time, in milliseconds: the best of seven. It tells a busy or slow computer from a
 * slow game: twice the time here means that every other time in the record counts half. */
export function measureComputer(now = () => performance.now()) {
  const values = new Float64Array(4096);
  let best = Infinity,
    sum = 0;
  const all: number[] = [];
  for (let run = 0; run < 7; run++) {
    const start = now();
    const seen = new Map<number, number>();
    for (let i = 0; i < 60000; i++) {
      const k = (i * 2654435761) & 4095;
      sum = values[k] = Math.sqrt(values[k]! + i) + (sum & 7);
      if (!(i & 15)) seen.set(k, sum);
    }
    const spent = now() - start;
    all.push(spent);
    best = Math.min(best, spent);
  }
  all.sort((a, b) => a - b);
  return { bestMs: round(best), middleMs: round(all[3]!) };
}
