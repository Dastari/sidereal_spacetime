/**
 * Run after __ready in the Babylon benchmark's audit mode, or after
 * __prefabReady in game.html?prefab=fed.m.wayfarer&interior=1&visitor=0
 *   const study = await import("/cluster-study.ts")
 *   study.lightCensus(window.__scene ?? window.__prefabScene)
 *   study.partitionSamples(window.__prefabScene)
 * Repeat after walking. Counts are resident keys. Bindings are summed over
 * programs, so one buffer can contribute more than once. WebGL2 has linked
 * programs and no separate render pipeline cache.
 */
import { Ray } from "@babylonjs/core/Culling/ray.core";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { PointLight } from "@babylonjs/core/Lights/pointLight";
import { ClusteredLightContainer } from "@babylonjs/core/Lights/Clustered/clusteredLightContainer.pure";
import { LightConstants } from "@babylonjs/core/Lights/lightConstants";

// Babylon 9.40 WebGPUCacheRenderPipeline._setShaderStage writes Effect.uniqueId
// here. Preserve all other pipeline state including layouts of vertex streams.
const SHADER_STAGE = 11;
const localSlot = /^#define (?:POINTLIGHT|SPOTLIGHT|CLUSTLIGHT)(\d+)$/gm;

export function countLayouts(
  effects: readonly { id: number; key: string; blocks: string[] }[],
  pipelines?: readonly number[][],
) {
  const families = new Map<number, string>();
  let slots = 0,
    peak = 0;
  for (const { id, key, blocks } of effects) {
    const indices = new Set(Array.from(key.matchAll(localSlot), (m) => m[1]));
    if (!indices.size) continue;
    const bound = blocks.filter((name) =>
      indices.has(/^Light(\d+)$/.exec(name)?.[1] ?? ""),
    ).length;
    slots += bound;
    peak = Math.max(peak, bound);
    // Drop only defines belonging to local slots. Keep shadow, projection,
    // plugin, material and protected light defines even at the same ordinal.
    const family = key
      .split("\n")
      .filter((line) => {
        if (
          /^#define (?:LIGHTCOUNT|CLUSTLIGHT_BATCH|CLUSTLIGHT_SLICES) \d+$/.test(
            line,
          )
        )
          return false;
        const slot =
          /^#define (?:LIGHT|POINTLIGHT|SPOTLIGHT|CLUSTLIGHT|LIGHT_FALLOFF_(?:PHYSICAL|STANDARD|GLTF))(\d+)$/.exec(
            line,
          );
        return !slot || !indices.has(slot[1]);
      })
      .join("\n");
    families.set(id, family);
  }
  const states = pipelines?.flatMap((path) => {
    const family = families.get(path[SHADER_STAGE]);
    if (family === undefined) return [];
    return [
      JSON.stringify([
        path.slice(0, SHADER_STAGE),
        family,
        path.slice(SHADER_STAGE + 1),
      ]),
    ];
  });
  return {
    localPrograms: families.size,
    extraPrograms: families.size - new Set(families.values()).size,
    localBindings: slots,
    peakBindings: peak,
    localPipelines: states?.length ?? null,
    extraPipelines: states ? states.length - new Set(states).size : null,
  };
}

export function lightCensus(scene: Scene) {
  const engine = scene.getEngine() as unknown as {
    isWebGPU: boolean;
    _gl: WebGL2RenderingContext;
    _compiledEffects: Record<string, Effect>;
    _cacheRenderPipeline?: { constructor: { GetPipelines(): number[][] } };
  };
  const lamps = scene.lights.filter(
    (light) =>
      light.isEnabled() &&
      (light.getTypeID() === LightConstants.LIGHTTYPEID_POINTLIGHT ||
        light.getTypeID() === LightConstants.LIGHTTYPEID_SPOTLIGHT),
  );
  const effects = Object.values(engine._compiledEffects)
    .filter((effect) => effect.isReady())
    .map((effect) => {
      const pc = effect.getPipelineContext() as unknown as {
        program: WebGLProgram;
        shaderProcessingContext: { availableBuffers: Record<string, unknown> };
      };
      if (!effect.key.match(localSlot))
        return { id: effect.uniqueId, key: effect.key, blocks: [] };
      const gl = engine._gl;
      const blocks = engine.isWebGPU
        ? Object.keys(pc.shaderProcessingContext.availableBuffers)
        : Array.from(
            {
              length: gl.getProgramParameter(
                pc.program,
                gl.ACTIVE_UNIFORM_BLOCKS,
              ),
            },
            (_, i) => gl.getActiveUniformBlockName(pc.program, i) ?? "",
          );
      return { id: effect.uniqueId, key: effect.key, blocks };
    });
  const paths = engine._cacheRenderPipeline?.constructor.GetPipelines();
  return {
    enabledLocalLights: lamps.length,
    supportedUnchanged: lamps.filter((light) =>
      ClusteredLightContainer.IsLightSupported(light),
    ).length,
    effects: effects.length,
    pipelines: paths?.length ?? null,
    ...countLayouts(effects, paths),
  };
}

type Placement = {
  role: string;
  object: string;
  indexStart: number;
  indexCount: number;
};
type Face = { name: string; a: Vector3; b: Vector3; c: Vector3 };

/** Counterexamples only. A clear ray to a sampled floor does not prove the
 * whole room safe. Use one authored ship, at rest, with the deck open. */
export function partitionSamples(scene: Scene) {
  const walls: Face[] = [];
  const floors: {
    name: string;
    point: Vector3;
    mesh: Scene["meshes"][number];
  }[] = [];
  for (const mesh of scene.meshes) {
    const study = mesh.metadata?.authoredStudy;
    if (!study?.receiverRegion?.startsWith("own/") || !mesh.isEnabled())
      continue;
    const indices = mesh.getIndices(),
      positions = mesh.getVerticesData("position"),
      normals = mesh.getVerticesData("normal");
    if (!indices || !positions || !normals) continue;
    const world = mesh.getWorldMatrix();
    const vertex = (i: number) =>
      Vector3.TransformCoordinates(
        Vector3.FromArray(positions, indices[i] * 3),
        world,
      );
    for (const r of study.placementRanges as Placement[]) {
      if (r.role !== "partition" && r.role !== "floor") continue;
      for (let i = r.indexStart; i < r.indexStart + r.indexCount; i += 3) {
        const a = vertex(i),
          b = vertex(i + 1),
          c = vertex(i + 2);
        if (r.role === "partition") walls.push({ name: r.object, a, b, c });
        else if (
          Vector3.TransformNormal(
            Vector3.FromArray(normals, indices[i] * 3),
            world,
          ).y > 0.9 &&
          Math.abs(a.y - b.y) + Math.abs(a.y - c.y) < 1e-4 &&
          Vector3.Cross(b.subtract(a), c.subtract(a)).length() > 0.01
        )
          floors.push({
            name: r.object,
            point: a
              .add(b)
              .add(c)
              .scale(1 / 3),
            mesh,
          });
      }
    }
  }
  const hits = [];
  for (const source of scene.lights) {
    if (!source.isEnabled()) continue;
    const lamps =
      source.getTypeID() === LightConstants.LIGHTTYPEID_CLUSTERED_CONTAINER
        ? (source as ClusteredLightContainer).lights
        : [source];
    for (const lamp of lamps) {
      if (
        lamp.getTypeID() !== LightConstants.LIGHTTYPEID_POINTLIGHT ||
        !lamp.isEnabled() ||
        lamp.shadowEnabled ||
        lamp.intensity <= 0
      )
        continue;
      const origin = (lamp as PointLight).getAbsolutePosition();
      const seen = new Set<string>();
      for (const { name, mesh, point } of floors) {
        if (point.y >= origin.y) continue;
        const delta = point.subtract(origin),
          length = delta.length();
        if (length >= lamp.range || !source.canAffectMesh(mesh)) continue;
        const ray = new Ray(origin, delta.scale(1 / length), length);
        for (const wall of walls) {
          if (seen.has(wall.name)) continue;
          const hit = ray.intersectsTriangle(wall.a, wall.b, wall.c);
          // Exclude contacts at the mounting point or receiver itself.
          if (
            !hit ||
            hit.distance < length * 0.1 ||
            hit.distance > length * 0.9
          )
            continue;
          seen.add(wall.name);
          const limit = (
            mesh.material as { maxSimultaneousLights?: number } | null
          )?.maxSimultaneousLights;
          hits.push({
            lamp: lamp.name,
            wall: wall.name,
            floor: name,
            metres: length,
            inPrefix: mesh.lightSources.slice(0, limit).includes(source),
          });
        }
      }
    }
  }
  return {
    floorSamples: floors.length,
    partitionTriangles: walls.length,
    hits,
  };
}
