import type { Scene } from "@babylonjs/core/scene";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import { redactEffectName } from "./effect-errors";

/** One render target, or the screen, over a capture. Times are per frame it was drawn in. */
export interface PassReport {
  pass: string;
  width?: number;
  height?: number;
  samples?: number;
  /** Frames in which it was drawn. */
  frames: number;
  /** Times it was bound in such a frame, for example once per blur step. */
  binds?: number;
  /** Not known for the screen: what the frame draws beyond the other targets. */
  draws?: number;
  /** Script time between binding and leaving the target. */
  cpuMs?: number;
  gpuMs?: number;
}

type Target = Pick<
  RenderTargetWrapper,
  "width" | "height" | "samples" | "label"
> & { gpuTimeInFrame?: unknown };
interface Entry {
  target?: Target;
  frames: Set<number>;
  binds: number;
  draws: number;
  cpuMs: number;
  gpuNs: number;
  gpuFrames: Set<number>;
}
/** What Babylon's WebGPU engine calls with the time of a finished pass. */
const gpuCounter = (entry: Entry) => ({
  _addDuration(frame: number, ns: number) {
    entry.gpuNs += ns;
    entry.gpuFrames.add(frame);
  },
});
const round = (v: number, n = 1000) => Math.round(v * n) / n;

/**
 * Counts draws and script time per render target, and the time on the graphics
 * card where the engine measures it (WebGPU with time stamps). Only while a
 * capture runs: it stands in front of two methods of this engine and leaves no
 * trace after `stop`.
 */
export function watchRenderPasses(scene: Scene) {
  const engine = scene.getEngine() as unknown as {
    frameId: number;
    _drawCalls?: { current: number };
    bindFramebuffer(target: Target, ...rest: unknown[]): void;
    unBindFramebuffer(target: Target, ...rest: unknown[]): void;
    gpuTimeInFrameForMainPass?: unknown;
  };
  const entries = new Map<Target | undefined, Entry>();
  const of = (target?: Target) => {
    let entry = entries.get(target);
    if (!entry) {
      entry = {
        target,
        frames: new Set(),
        binds: 0,
        draws: 0,
        cpuMs: 0,
        gpuNs: 0,
        gpuFrames: new Set(),
      };
      entries.set(target, entry);
      if (target) target.gpuTimeInFrame = gpuCounter(entry);
    }
    return entry;
  };
  const screen = of();
  const mainCounter = engine.gpuTimeInFrameForMainPass;
  engine.gpuTimeInFrameForMainPass = gpuCounter(screen);
  let open: { entry: Entry; at: number; draws: number } | undefined;
  const draws = () => engine._drawCalls?.current ?? 0;
  const close = () => {
    if (!open) return;
    open.entry.cpuMs += performance.now() - open.at;
    open.entry.draws += Math.max(0, draws() - open.draws);
    open = undefined;
  };
  const { bindFramebuffer: bind, unBindFramebuffer: unbind } = engine;
  // Own properties that hide the methods; removing them brings the methods back.
  const owned = {
    bind: Object.hasOwn(engine, "bindFramebuffer"),
    unbind: Object.hasOwn(engine, "unBindFramebuffer"),
  };
  engine.bindFramebuffer = (target, ...rest) => {
    close();
    const entry = of(target);
    entry.frames.add(engine.frameId);
    entry.binds++;
    bind.call(engine, target, ...rest);
    open = { entry, at: performance.now(), draws: draws() };
  };
  engine.unBindFramebuffer = (target, ...rest) => {
    unbind.call(engine, target, ...rest);
    close();
  };
  return {
    stop(): PassReport[] {
      close();
      if (owned.bind) engine.bindFramebuffer = bind;
      else delete (engine as Partial<typeof engine>).bindFramebuffer;
      if (owned.unbind) engine.unBindFramebuffer = unbind;
      else delete (engine as Partial<typeof engine>).unBindFramebuffer;
      engine.gpuTimeInFrameForMainPass = mainCounter;
      for (const target of entries.keys())
        if (target) target.gpuTimeInFrame = undefined;
      return [...entries.values()]
        .filter((e) => e.frames.size || e.gpuFrames.size)
        .map((e) => {
          const frames = e.frames.size || e.gpuFrames.size;
          return {
            pass: e.target
              ? redactEffectName(e.target.label ?? "target")
              : "screen",
            ...(e.target && {
              width: e.target.width,
              height: e.target.height,
              samples: e.target.samples,
              binds: round(e.binds / frames, 10),
              draws: round(e.draws / frames, 10),
              cpuMs: round(e.cpuMs / frames),
            }),
            frames,
            ...(e.gpuFrames.size && {
              gpuMs: round(e.gpuNs / 1e6 / e.gpuFrames.size),
            }),
          };
        })
        .sort(
          (a, b) =>
            (b.gpuMs ?? 0) - (a.gpuMs ?? 0) ||
            (b.cpuMs ?? 0) - (a.cpuMs ?? 0) ||
            (b.draws ?? 0) - (a.draws ?? 0),
        )
        .slice(0, 60);
    },
  };
}

/** What the visible meshes of this moment ask of the engine. Counts only, no names. */
export function readVisibleWork(scene: Scene) {
  const active = scene.getActiveMeshes();
  const materials = new Map<string, Set<number>>();
  const effects = new Set<unknown>(),
    geometries = new Set<unknown>();
  let subMeshes = 0,
    movable = 0,
    unfrozenMaterials = 0,
    lit = 0,
    lightLinks = 0,
    instances = 0,
    receivers = 0;
  const seen = new Set<unknown>(),
    /** Whose paints are worked out anew in every picture. */
    unfrozenByRole: Record<string, number> = {};
  for (let i = 0; i < active.length; i++) {
    const mesh = active.data[i]!;
    subMeshes += mesh.subMeshes?.length ?? 0;
    if (!mesh.isWorldMatrixFrozen) movable++;
    if (mesh.receiveShadows) receivers++;
    if (mesh.lightSources.length) {
      lit++;
      lightLinks += mesh.lightSources.length;
    }
    const { geometry, instances: copies } = mesh as typeof mesh & {
      geometry?: unknown;
      instances?: unknown[];
    };
    instances += copies?.length ?? 0;
    geometries.add(geometry ?? mesh);
    for (const sub of mesh.subMeshes ?? []) {
      if (sub.effect) effects.add(sub.effect);
      const material = sub.getMaterial();
      if (!material || seen.has(material)) continue;
      seen.add(material);
      if (!material.isFrozen) {
        unfrozenMaterials++;
        const role = String(mesh.metadata?.role ?? "none");
        unfrozenByRole[role] = (unfrozenByRole[role] ?? 0) + 1;
      }
      const kind = material.getClassName();
      let ids = materials.get(kind);
      if (!ids) materials.set(kind, (ids = new Set()));
      ids.add(material.uniqueId);
    }
  }
  const last = (
    scene.getEngine() as { countersLastFrame?: Record<string, number> }
  ).countersLastFrame;
  return {
    meshes: active.length,
    subMeshes,
    instances,
    geometries: geometries.size,
    shaderPrograms: effects.size,
    materials: Object.fromEntries(
      [...materials].map(([kind, ids]) => [kind, ids.size]),
    ),
    unfrozenMaterials,
    unfrozenByRole,
    meshesNotFrozen: movable,
    meshesReceivingShadows: receivers,
    lightsPerLitMesh: lit ? round(lightLinks / lit, 10) : 0,
    allMeshes: scene.meshes.length,
    allMeshesNotFrozen: scene.meshes.filter(
      (m) => m.isEnabled() && !m.isWorldMatrixFrozen,
    ).length,
    beforeRenderObservers: scene.onBeforeRenderObservable.observers.length,
    ...(last && {
      programChanges: last.numEnableEffects,
      drawWrapperChanges: last.numEnableDrawWrapper,
    }),
  };
}
export type VisibleWork = ReturnType<typeof readVisibleWork>;
