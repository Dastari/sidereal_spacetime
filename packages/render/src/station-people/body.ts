/**
 * Somebody on a station whose body moves (#877). It is drawn like the still one
 * it stands in for: the same points in the same paint, joined to one or two
 * skinned meshes and the face, so that waking somebody up adds no draws.
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { VoxelCrewAction } from "@sidereal/content/crew-voxel-bundle";
import { createCrewTalk } from "../crew/crew-talk";
import type { createVoxelCrewVisual } from "../crew/voxel-crew";
import type { VoxelCrewMotion } from "../crew/voxel-crew-clips";
import type { VoxelCrewUse } from "../crew/crew-use";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { dress, type Finishes, painted } from "../station-shops/bake";
import {
  livingBodyKey,
  outfitCacheFor,
  packFloat32,
  packIndices,
  type LivingBodyCacheEntry,
  type SkinnedPartCache,
} from "./outfit-cache";
import type { RawPartInput } from "./body-merge-core";
import { peopleWorkerFor } from "./people-worker-client";
import {
  AT_COUNTER_M,
  createHands,
  jobHands,
  type Job,
  type Side,
} from "./hands";
import type { Act } from "./mind";
import { makeProp, PROPS } from "./props";

/** The crew body looks to -Z, a customer stands at +Z. */
const HOME = Math.PI;
/** Height of the eyes that one looks at, metres. */
const EYES = 1.28;

export interface Fitted {
  crew: Awaited<ReturnType<typeof createVoxelCrewVisual>>;
  body: readonly Mesh[];
  leave(): void;
  /** Disposes temporary outfit meshes, materials, textures and observers once merged. */
  dropOutfit?(): void;
}
export interface Post {
  counter?: { topM: number; gapM: number };
  /** What they sit on, all day. */
  seat?: VoxelCrewUse;
}

function packSkinned(data: VertexData): SkinnedPartCache {
  const vertexCount = data.positions!.length / 3;
  return {
    positions: packFloat32(data.positions!),
    normals: packFloat32(data.normals!),
    colors: packFloat32(data.colors!),
    matricesIndices: packFloat32(data.matricesIndices!),
    matricesWeights: packFloat32(data.matricesWeights!),
    indices: packIndices(data.indices!, vertexCount),
  };
}

function applySkinned(mesh: Mesh, part: SkinnedPartCache) {
  const data = new VertexData();
  data.positions = part.positions;
  data.normals = part.normals;
  data.colors = part.colors;
  data.matricesIndices = part.matricesIndices;
  data.matricesWeights = part.matricesWeights;
  data.indices = part.indices;
  data.applyToMesh(mesh);
}

function materialSignature(mesh: Mesh): string {
  const pbr = mesh.material instanceof PBRMaterial ? mesh.material : undefined;
  if (!pbr) return "none";
  const e = pbr.emissiveColor;
  const a = pbr.albedoColor;
  return `${pbr.emissiveIntensity.toFixed(4)}:${e.r.toFixed(4)},${e.g.toFixed(4)},${e.b.toFixed(4)}:${a.r.toFixed(4)},${a.g.toFixed(4)},${a.b.toFixed(4)}`;
}

export function extractMaterialPaint(
  mesh: Mesh,
  hasVertexColors: boolean,
): {
  kind: "lit" | "glow";
  tint: readonly [number, number, number];
  glows: boolean;
} {
  const pbr = mesh.material instanceof PBRMaterial ? mesh.material : undefined;
  const shine = pbr
    ? pbr.emissiveColor.scale(pbr.emissiveIntensity)
    : undefined;
  const glows = !!shine && Math.max(shine.r, shine.g, shine.b) > 0.2;
  if (glows && shine) {
    return { kind: "glow", tint: [shine.r, shine.g, shine.b], glows: true };
  }
  const albedo = pbr?.albedoColor;
  if (albedo) {
    return { kind: "lit", tint: [albedo.r, albedo.g, albedo.b], glows: false };
  }
  return {
    kind: "lit",
    tint: hasVertexColors ? [1, 1, 1] : [0.4, 0.4, 0.4],
    glows: false,
  };
}

function buildLivingFromParts(
  scene: Scene,
  stage: TransformNode,
  fitted: Fitted,
  finishes: Finishes,
  drawnFaceMeshes: Mesh[],
  mergeable: readonly { mesh: Mesh; sig: string }[],
  merged: LivingBodyCacheEntry,
  options?: { hidden?: boolean },
) {
  const { crew, body, leave } = fitted;
  const drawn: Mesh[] = [...drawnFaceMeshes];
  for (const { mesh } of mergeable) {
    if (
      !mesh.isDisposed() &&
      mesh.getTotalVertices() > 0 &&
      mesh.getTotalIndices() > 0 &&
      mesh.isVerticesDataPresent("matricesIndices")
    )
      mesh.layerMask = 0;
  }
  for (const kind of ["lit", "glow"] as const) {
    const part = merged[kind];
    if (!part) continue;
    const mesh = new Mesh(`station-person:${kind}`, scene);
    applySkinned(mesh, part);
    mesh.material = finishes[kind];
    mesh.skeleton = crew.skeleton ?? null;
    mesh.parent = crew.model;
    mesh.alwaysSelectAsActiveMesh = true;
    drawn.push(mesh);
  }
  if (fitted.dropOutfit && (merged.lit || merged.glow)) {
    fitted.dropOutfit();
    const kept = new Set<unknown>(drawn);
    for (const mesh of crew.root.getChildMeshes(false)) {
      if (!kept.has(mesh) && !mesh.isDisposed()) {
        mesh.layerMask = 0;
        mesh.setEnabled(false);
      }
    }
  }
  for (const mesh of drawn) {
    mesh.setEnabled(true);
    mesh.layerMask = options?.hidden ? 0 : 0x0fffffff;
    dress(mesh);
  }
  return attachLivingControls(
    scene,
    stage,
    { crew, body, leave },
    finishes,
    drawn,
  );
}

/**
 * Asynchronous `livingBody`: checks the shared skinned-body cache first, then
 * offloads painting, normal/winding verification and part merging to
 * `people-worker.ts` using transferable typed arrays.
 */
export async function livingBodyAsync(
  scene: Scene,
  stage: TransformNode,
  fitted: Fitted,
  finishes: Finishes,
  options?: {
    hidden?: boolean;
    cacheKey?: string;
    isCancelled?: () => boolean;
  },
): Promise<LivingBody | undefined> {
  const { body } = fitted;
  const drawnFaces: Mesh[] = [];
  const mergeable: { mesh: Mesh; sig: string }[] = [];
  for (const mesh of body) {
    if (mesh.material instanceof PBRMaterial && mesh.material.albedoTexture) {
      mesh.material.metallic = 0;
      mesh.material.roughness = 0.8;
      mesh.material.backFaceCulling = false;
      drawnFaces.push(mesh);
      continue;
    }
    mergeable.push({
      mesh,
      sig: `${mesh.name}|${mesh.getTotalVertices()}|${mesh.getTotalIndices()}|${materialSignature(mesh)}`,
    });
  }
  mergeable.sort((a, b) => (a.sig < b.sig ? -1 : a.sig > b.sig ? 1 : 0));

  const cache = options?.cacheKey ? outfitCacheFor(scene) : undefined;
  const cacheKey =
    cache && options?.cacheKey && mergeable.length
      ? livingBodyKey([options.cacheKey, ...mergeable.map((m) => m.sig)])
      : undefined;
  const cached = cacheKey ? cache?.getLiving(cacheKey) : undefined;
  if (cached) {
    return buildLivingFromParts(
      scene,
      stage,
      fitted,
      finishes,
      drawnFaces,
      mergeable,
      cached,
      options,
    );
  }

  const rawParts: RawPartInput[] = [];
  for (const { mesh } of mergeable) {
    const data = VertexData.ExtractFromMesh(mesh, false, false);
    if (
      !data.positions ||
      !data.indices ||
      !data.matricesIndices ||
      !data.matricesWeights
    )
      continue;
    const vCount = data.positions.length / 3;
    const paint = extractMaterialPaint(mesh, !!data.colors);
    rawParts.push({
      ...paint,
      positions: packFloat32(data.positions),
      normals: data.normals ? packFloat32(data.normals) : null,
      colors: data.colors ? packFloat32(data.colors) : null,
      indices: packIndices(data.indices, vCount),
      matricesIndices: packFloat32(data.matricesIndices),
      matricesWeights: packFloat32(data.matricesWeights),
    });
  }

  const worker = peopleWorkerFor(scene);
  let merged: LivingBodyCacheEntry | undefined;
  if (rawParts.length) {
    if (worker?.usesWorker) {
      merged = await worker.mergeLiving(rawParts);
      if (scene.isDisposed || stage.isDisposed() || options?.isCancelled?.())
        return undefined;
    }
    if (!merged) {
      // Fallback to synchronous `livingBody` if worker is unavailable or failed.
      return livingBody(scene, stage, fitted, finishes, options);
    }
    if (cacheKey && (merged.lit || merged.glow)) {
      cache?.setLiving(cacheKey, merged);
    }
  } else {
    merged = {};
  }
  return buildLivingFromParts(
    scene,
    stage,
    fitted,
    finishes,
    drawnFaces,
    mergeable,
    merged,
    options,
  );
}

export function livingBody(
  scene: Scene,
  stage: TransformNode,
  { crew, body, leave, dropOutfit }: Fitted,
  finishes: Finishes,
  options?: { hidden?: boolean; cacheKey?: string },
) {
  const drawn: Mesh[] = [];
  const mergeable: { mesh: Mesh; sig: string }[] = [];
  for (const mesh of body) {
    if (mesh.material instanceof PBRMaterial && mesh.material.albedoTexture) {
      // The same finish as the picture on the still face.
      mesh.material.metallic = 0;
      mesh.material.roughness = 0.8;
      mesh.material.backFaceCulling = false;
      drawn.push(mesh);
      continue;
    }
    mergeable.push({
      mesh,
      sig: `${mesh.name}|${mesh.getTotalVertices()}|${mesh.getTotalIndices()}|${materialSignature(mesh)}`,
    });
  }
  mergeable.sort((a, b) => (a.sig < b.sig ? -1 : a.sig > b.sig ? 1 : 0));

  const cache = options?.cacheKey ? outfitCacheFor(scene) : undefined;
  const cacheKey =
    cache && options?.cacheKey && mergeable.length
      ? livingBodyKey([options.cacheKey, ...mergeable.map((m) => m.sig)])
      : undefined;
  const cached = cacheKey ? cache?.getLiving(cacheKey) : undefined;

  if (cached) {
    for (const { mesh } of mergeable) {
      if (
        mesh.getTotalVertices() > 0 &&
        mesh.getTotalIndices() > 0 &&
        mesh.isVerticesDataPresent("matricesIndices")
      )
        mesh.layerMask = 0;
    }
    for (const kind of ["lit", "glow"] as const) {
      const part = cached[kind];
      if (!part) continue;
      const mesh = new Mesh(`station-person:${kind}`, scene);
      applySkinned(mesh, part);
      mesh.material = finishes[kind];
      mesh.skeleton = crew.skeleton ?? null;
      mesh.parent = crew.model;
      mesh.alwaysSelectAsActiveMesh = true;
      drawn.push(mesh);
    }
  } else {
    const groups = { lit: [] as VertexData[], glow: [] as VertexData[] };
    for (const { mesh } of mergeable) {
      const data = VertexData.ExtractFromMesh(mesh, true, true);
      if (!data.positions || !data.indices || !data.matricesIndices) continue;
      // Every part of a body is bound to the same rig in the same pose, so the
      // points can stay where they are.
      const { kind, part } = painted(mesh, data, Matrix.Identity());
      part.matricesIndices = data.matricesIndices;
      part.matricesWeights = data.matricesWeights;
      groups[kind].push(part);
      mesh.layerMask = 0;
    }
    const entry: { lit?: SkinnedPartCache; glow?: SkinnedPartCache } = {};
    for (const kind of ["lit", "glow"] as const) {
      const [first, ...rest] = groups[kind];
      if (!first) continue;
      const merged = rest.length ? first.merge(rest, true) : first;
      const mesh = new Mesh(`station-person:${kind}`, scene);
      if (cacheKey) {
        const packed = packSkinned(merged);
        entry[kind] = packed;
        applySkinned(mesh, packed);
      } else {
        merged.applyToMesh(mesh);
      }
      mesh.material = finishes[kind];
      mesh.skeleton = crew.skeleton ?? null;
      mesh.parent = crew.model;
      // A raised arm must not leave the picture before the rest of the body.
      mesh.alwaysSelectAsActiveMesh = true;
      drawn.push(mesh);
    }
    if (cacheKey && (entry.lit || entry.glow)) {
      cache?.setLiving(cacheKey, entry as LivingBodyCacheEntry);
    }
  }
  if (dropOutfit && drawn.some((m) => m.name.startsWith("station-person:"))) {
    dropOutfit();
    const kept = new Set<unknown>(drawn);
    for (const mesh of crew.root.getChildMeshes(false)) {
      if (!kept.has(mesh) && !mesh.isDisposed()) {
        mesh.layerMask = 0;
        mesh.setEnabled(false);
      }
    }
  }
  for (const mesh of drawn) {
    mesh.setEnabled(true);
    mesh.layerMask = options?.hidden ? 0 : 0x0fffffff;
    dress(mesh);
  }
  return attachLivingControls(
    scene,
    stage,
    { crew, body, leave },
    finishes,
    drawn,
  );
}

function attachLivingControls(
  scene: Scene,
  stage: TransformNode,
  { crew, body, leave }: Fitted,
  finishes: Finishes,
  drawn: Mesh[],
) {
  const prewarm = getWebGPUPipelinePrewarm(scene);
  const props = new Map<string, Mesh>();
  const readyProps = new Set<string>();
  const jobGate = new Map<Job, { waited: number; startedMs: number }>();
  /** What a hand holds at a job, made when it is first needed. */
  function prop(job: Job, side: Side) {
    const key = job + side;
    let mesh = props.get(key);
    if (!mesh) {
      mesh = makeProp(`station-person:${job}`, PROPS[job]![side]!, scene);
      mesh.material = finishes.lit;
      mesh.parent = crew.joints.get("prop." + side)!;
      mesh.setEnabled(false);
      dress(mesh);
      props.set(key, mesh);
    }
    return mesh;
  }
  /** The things of this job in the hands, and no others. */
  function holdProps(job: Job) {
    const active: { key: string; mesh: Mesh }[] = [];
    const activeKeys = new Set<string>();
    for (const side of ["R", "L"] as const) {
      const held =
        !!PROPS[job]?.[side] && hands.part(side) > 0.55 ? job + side : "";
      if (held) {
        activeKeys.add(held);
        active.push({ key: held, mesh: prop(job, side) });
      }
    }
    for (const [key, mesh] of props) {
      if (!activeKeys.has(key)) mesh.setEnabled(false);
    }
    if (!active.length) return;
    if (prewarm?.supported) {
      const unready = active.filter(({ key }) => !readyProps.has(key));
      if (unready.length) {
        let gate = jobGate.get(job);
        if (!gate) {
          gate = { waited: 0, startedMs: performance.now() };
          jobGate.set(job, gate);
        }
        const ready = prewarm.ensureMeshReady(
          unready.map(({ mesh }) => mesh),
          "scene",
        );
        if (
          !ready &&
          gate.waited < 20 &&
          performance.now() - gate.startedMs < 500
        ) {
          gate.waited++;
          if (active.every(({ mesh }) => !mesh.isEnabled())) return;
          for (const { key, mesh } of active)
            mesh.setEnabled(readyProps.has(key));
          return;
        }
        for (const { key } of unready) readyProps.add(key);
        jobGate.delete(job);
      }
    }
    for (const { mesh } of active) mesh.setEnabled(true);
  }

  const hands = createHands(crew.root, {
    R: crew.joints.get("prop.R")!,
    L: crew.joints.get("prop.L")!,
  });
  crew.setJobGuide(hands.guide);
  const talk = createCrewTalk(crew.face);
  const look = new Vector3(),
    motion: VoxelCrewMotion = { moving: false, seated: false, attentive: true };
  crew.root.rotation.y = HOME;
  let gestures = 0,
    settling = 2;

  return {
    node: stage,
    crew,
    talk,
    meshes: drawn as readonly Mesh[],
    show() {
      for (const mesh of drawn)
        if (!mesh.isDisposed()) mesh.layerMask |= 0x0fffffff;
    },
    /** Parks this moving body out of the scene graph with animations and props asleep. */
    park() {
      if (scene.isDisposed || stage.isDisposed()) return;
      talk.stop();
      crew.face.setLook(0);
      crew.face.setExpression(null);
      for (const mesh of props.values())
        if (!mesh.isDisposed()) mesh.setEnabled(false);
      crew.root.position.setAll(0);
      crew.root.rotation.set(0, HOME, 0);
      stage.parent = null;
      stage.setEnabled(false);
      crew.root.setEnabled(false);
      settling = 2;
      gestures = 0;
    },
    /** Restores a parked moving body for reuse at a new post or revisit. */
    reset() {
      if (scene.isDisposed || stage.isDisposed()) return;
      settling = 2;
      gestures = 0;
      talk.stop();
      crew.face.setLook(0);
      crew.face.setExpression(null);
      crew.root.position.setAll(0);
      crew.root.rotation.set(0, HOME, 0);
      stage.setEnabled(true);
      crew.root.setEnabled(true);
      for (const mesh of drawn)
        if (!mesh.isDisposed()) mesh.layerMask = 0x0fffffff;
    },
    /** Optional hook attached by `createShopKeepers` to return this body to the reuse stock. */
    recycle: undefined as (() => void) | undefined,
    /** Above the head, in the world. */
    crown: (to: Vector3) =>
      to
        .copyFrom(crew.joints.get("head")!.getAbsolutePosition())
        .addInPlaceFromFloats(0, 0.62, 0),
    chin: (to: Vector3) =>
      to.copyFrom(crew.joints.get("head")!.getAbsolutePosition()),
    /** `on`: where on the floor, for a body whose node stays at the station's origin. */
    step(
      dt: number,
      act: Readonly<Act>,
      post: Post,
      on?: { x: number; y: number; facing: number; walks: boolean },
    ) {
      const { root } = crew,
        cos = Math.cos(on?.facing ?? 0),
        sin = Math.sin(on?.facing ?? 0),
        rightOf = (p: { ahead: number; right: number }) =>
          (on?.x ?? 0) - sin * p.ahead + cos * p.right,
        aheadOf = (p: { ahead: number; right: number }) =>
          (on?.y ?? 0) + cos * p.ahead + sin * p.right;
      const x = -rightOf(act),
        z = aheadOf(act),
        yaw = HOME + (on?.facing ?? 0) + act.yaw;
      if (!root.position.equalsToFloats(x, 0, z)) root.position.set(x, 0, z);
      if (root.rotation.y !== yaw) root.rotation.y = yaw;
      motion.moving = !!on?.walks;
      if (act.look) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          -rightOf(act.look),
          act.look.up ?? EYES,
          aheadOf(act.look),
          stage.computeWorldMatrix(!stage.isSynchronized()),
          look,
        );
        motion.lookPoint = look;
      } else motion.lookPoint = undefined;
      hands.step(
        dt,
        jobHands(
          act.job,
          act.jobS,
          post.counter && {
            topM: post.counter.topM,
            aheadM: Math.max(
              AT_COUNTER_M - 0.03,
              post.counter.gapM - act.ahead,
            ),
          },
          post.seat?.kind === "bench" ? post.seat : undefined,
        ),
        act.gesture?.hands,
      );
      holdProps(act.job);
      if (act.gesture && act.gesture.count !== gestures) {
        gestures = act.gesture.count;
        crew.play(act.gesture.clip as VoxelCrewAction);
      }
      crew.face.setLook(act.eyes);
      talk.setMood(act.mood);
      talk.step(dt);
      motion.nod = talk.nod;
      motion.use = post.seat;
      // The legs still know which way it stood in the fitting room, and would
      // bring the whole body round from there. Without motion they forget it.
      motion.reducedMotion = settling > 0;
      if (settling) settling--;
      crew.update(motion);
    },
    dispose() {
      if (scene.isDisposed) return;
      for (const mesh of drawn) if (!body.includes(mesh)) mesh.dispose();
      for (const mesh of props.values()) mesh.dispose();
      leave();
      stage.dispose();
    },
  };
}
export type LivingBody = ReturnType<typeof livingBody>;
