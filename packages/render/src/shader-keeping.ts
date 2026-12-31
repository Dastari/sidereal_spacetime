import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { createDefineCache, pbrWGSLDefines } from "./shader-defines";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
  prepareDrawsAhead,
} from "./webgpu-pipeline-prewarm";

type Use = "scene" | "jump" | "soon";
const later = new WeakMap<Scene, Map<() => readonly AbstractMesh[], Use>>();
/** Small things that show for the first time in the middle of the game: a flame, a wake. Some seconds after
 * the first picture their shaders are built; the meshes may be hidden. Returns what takes them off again.
 * `soon`: a player who walks off at once meets it in the first seconds, such as the first sign and the first
 * robot of a station. It does not wait for the quiet. Keep those few: there is one shader in a picture. */
export function buildWhenQuiet(
  scene: Scene,
  meshes: () => readonly AbstractMesh[],
  use: Use = "scene",
) {
  const all = later.get(scene) ?? new Map();
  later.set(scene, all.set(meshes, use));
  return () => void all.delete(meshes);
}
export const quietMeshes = (scene: Scene) =>
  [...(later.get(scene)?.keys() ?? [])].flatMap((meshes) => meshes());

/** So often it looks for new ones. */
const LOOK_MS = 1000;
/** Call in each picture. What came after the first look, such as the signs of a station that is built later,
 * gets its shaders as well. `quiet`: the first seconds after loading are over. Other smoothing or contact
 * shading needs other pipelines for everything: then all is asked for once more, under the same budget. */
export function createQuietBuild(scene: Scene) {
  let asked = new WeakSet<AbstractMesh>(),
    promoted = new WeakSet<AbstractMesh>(),
    next = 0,
    near = false,
    /** All were asked for, for this target. */
    whole = false,
    target: number | undefined;
  const targetNow = () => getWebGPUPipelinePrewarm(scene)?.targetRevision();
  return (nowMs: number, jumpAhead = false, quiet = true) => {
    const arriving = jumpAhead && !near;
    near = jumpAhead;
    const since = targetNow(),
      again = whole && since !== target;
    if (nowMs < next && !arriving && !again) return;
    next = nowMs + LOOK_MS;
    if (since !== target) {
      asked = new WeakSet();
      promoted = new WeakSet();
      whole = false;
    }
    target = since;
    whole ||= quiet;
    const soon: AbstractMesh[] = [],
      others: AbstractMesh[] = [],
      ask = (mesh: AbstractMesh, list: AbstractMesh[]) => {
        if (asked.has(mesh)) return;
        asked.add(mesh);
        list.push(mesh);
      };
    // The rooms and ships that were prepared behind the loading screen or on
    // the way. What is in the picture now is built with it.
    const known = again && getWebGPUPipelinePrewarm(scene)?.known();
    if (known) {
      const { data, length } = scene.getActiveMeshes();
      for (let i = 0; i < length; i++) asked.add(data[i]!);
    }
    for (const [meshes, use] of later.get(scene) ?? []) {
      if (!quiet && use !== "soon") continue;
      for (const mesh of meshes()) {
        if (mesh.isDisposed()) continue;
        // A jump may become imminent after the quiet group was scheduled.
        // Promote its individual effects without waiting on unrelated shaders.
        if (jumpAhead && use === "jump" && !promoted.has(mesh)) {
          promoted.add(mesh);
          enqueueWebGPUPipelinePrewarm(scene, mesh, "jump");
        }
        ask(mesh, use === "soon" ? soon : others);
      }
    }
    if (known) {
      for (const mesh of known.first) ask(mesh, soon);
      for (const mesh of known.rest) ask(mesh, others);
    }
    const current = () => !scene.isDisposed && targetNow() === since,
      [tag, rank] = again
        ? (["first-view", "next"] as const)
        : (["scene", "background"] as const);
    if (soon.length) void prepareDrawsAhead(scene, soon, current, tag, "next");
    if (others.length)
      void prepareDrawsAhead(scene, others, current, "scene", rank);
  };
}

/** A hidden triangle that needs the same shader as meshes that are not there yet. `sizes`: how many numbers
 * their corners have of each kind. */
export function shaderSample(
  scene: Scene,
  name: string,
  material: Material,
  sizes: Readonly<Record<string, number>>,
) {
  const mesh = new Mesh(name, scene);
  for (const [kind, size] of Object.entries(sizes))
    mesh.setVerticesData(kind, new Float32Array(3 * size), false, size);
  mesh.setIndices([0, 1, 2]);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

/** Shaders nobody uses at the moment that stay built. */
const UNUSED_KEPT = 64;
const installed = new WeakSet<AbstractEngine>();

/**
 * Babylon throws a shader away with the last material that uses it. The gate at the other end of a jump,
 * the planets of the next system or the next landing then build the same one again, and the picture stops
 * for it. Here each shader has one user more, until many others were needed after it (#1637).
 * Settings that change nothing are left out, so that no shader is built twice.
 */
export function keepShaders(engine: AbstractEngine, most = UNUSED_KEPT) {
  if (installed.has(engine)) return;
  installed.add(engine);
  /** The one asked for last is at the end. */
  const kept = new Set<Effect>();
  const definesThatMatter = createDefineCache();
  const pbr = engine.isWebGPU && createDefineCache(pbrWGSLDefines);
  const unusedOf = (effect: Effect) => effect._refCount <= 1;
  const create = engine.createEffect.bind(engine);
  engine.createEffect = (...args: Parameters<typeof create>) => {
    const options = args[1] as {
      attributes?: unknown;
      defines?: string;
      shaderLanguage?: ShaderLanguage;
    };
    if (options?.attributes && options.defines)
      args[1] = {
        ...options,
        defines:
          pbr &&
          args[0] === "pbr" &&
          options.shaderLanguage === ShaderLanguage.WGSL
            ? pbr(options.defines)
            : definesThatMatter(options.defines),
      } as (typeof args)[1];
    const effect = create(...args);
    // Asked for again by everything that is prepared. Only a new one can make them too many.
    if (kept.delete(effect)) {
      kept.add(effect);
      return effect;
    }
    effect._refCount++;
    kept.add(effect);
    let unused = 0;
    for (const other of kept)
      if (other.isDisposed) kept.delete(other);
      else if (unusedOf(other)) unused++;
    for (const other of kept) {
      if (unused <= most) break;
      if (!unusedOf(other)) continue;
      kept.delete(other);
      other.dispose();
      unused--;
    }
    return effect;
  };
  engine.onDisposeObservable.addOnce(() => kept.clear());
}
