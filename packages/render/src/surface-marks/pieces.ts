/**
 * (#3024) What is drawn for the marks: small pieces cut out of the walls, floors and hulls that were hit (`cut.ts`), in
 * the same material but with the marks in its program, a hair in front of the place they were cut from. So a mark is lit,
 * cut down, faded and hidden like its wall, and everything without a mark is drawn exactly as if there were none.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { SURFACE_MATERIALS } from "@sidereal/content/surface-materials";
import { bouncesLike } from "../prefab-ship/orbital-bounce";
import { shaderBudget } from "../shader-budget";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import {
  createTriGrid,
  cutUnder,
  type Disc,
  type Strip,
  type TriGrid,
} from "./cut";
import { MARKED, VARIANTS, type MarkedMaterial } from "./looks";
import type { PaneNow } from "./panes";
import { takesMarks, type Asked } from "./plugin";

const OWN_SET_BY_ROW = Int16Array.from(SURFACE_MATERIALS, ({ id }) =>
  MARKED.indexOf(id as MarkedMaterial),
);

const baseDefinesCache = new WeakMap<Effect, string>();
const LIGHT_DEFINE_LINE =
  /^#define (?:LIGHT\d+|(?:HEMI|POINT|DIR|SPOT|AREA|CLUST)LIGHT\d+|LIGHT_FALLOFF_\w+|SHADOW\w*|MAXLIGHTCOUNT\b|LIGHTCOUNT\b|SPECULARTERM\b|INSTANCES\b|THIN_INSTANCES\b|INSTANCESCOLOR\b|PREPASS_VELOCITY\w*)/;

function baseDefinesNoLights(effect: Effect): string {
  let cached = baseDefinesCache.get(effect);
  if (cached !== undefined) return cached;
  const raw = effect.defines ?? "";
  cached = raw
    .split("\n")
    .filter((line) => line && !LIGHT_DEFINE_LINE.test(line))
    .join("\n");
  baseDefinesCache.set(effect, cached);
  return cached;
}

/** Maximum time (ms) spent cutting mark pieces in one frame: spreads bursts smoothly. */
const CUT_BUDGET_MS = 1.0;

/** A mark in the metres of its ship or station: x, up, -y. */
export interface PlacedMark {
  id: string;
  node: TransformNode;
  at: readonly [number, number, number];
  normal: readonly [number, number, number];
  radiusM: number;
  reachM: number;
  /** Variant index (0..VARIANTS-1) so per-triangle surfaceKey materials request the matching atlas layer. */
  variant?: number;
}
export interface MarkedPiecesOptions {
  /** Fast spatial lookup of meshes near a hit (room/batch lists), avoiding full-scene scans. */
  candidatesOf?: (
    node: TransformNode,
    at: readonly [number, number, number],
    reachM: number,
  ) => readonly AbstractMesh[];
  /** Current deep-parallax flag (part of the variant cache key). */
  isDeep?: () => boolean;
  /** Requests GPU atlas layers discovered on SurfacePlugin hit triangles (`vSurfKeys.x`). */
  onNeedLayers?: (layers: readonly number[]) => void;
}
interface Piece {
  /** None when nothing of it lies under a mark after all. */
  mesh?: Mesh;
  of: AbstractMesh;
  /** Which marks it was cut for, and out of which triangles. */
  key: string;
  markIds: Set<string>;
  indices: unknown;
  /** Variant key for shader/pipeline readiness tracking. */
  vKey: string;
  /** Last seen thin-instance count on `of`. */
  thinCount: number;
  /** True while waiting on async shader/pipeline compilation (kept disabled until ready). */
  waitingReady: boolean;
}
const isInstance = (mesh: AbstractMesh): mesh is InstancedMesh =>
  mesh.isAnInstance;
/** The one that has the triangles. */
const shape = (mesh: AbstractMesh): Mesh =>
  isInstance(mesh) ? mesh.sourceMesh : (mesh as Mesh);

const floatBufferCache = new WeakMap<
  Geometry,
  Map<string, Float32Array | null>
>();

/** Zero-copy Float32Array view of a geometry vertex buffer when tightly packed; cached otherwise. */
function readFloatData(mesh: Mesh, kind: string): ArrayLike<number> | null {
  const { geometry } = mesh;
  if (!geometry) return null;
  const vb = geometry.getVertexBuffer(kind);
  if (!vb) return null;
  const raw = vb.getData();
  if (
    raw instanceof Float32Array &&
    vb.type === VertexBuffer.FLOAT &&
    vb.byteOffset === 0 &&
    vb.byteStride === vb.getSize() * 4
  ) {
    return raw;
  }
  let map = floatBufferCache.get(geometry);
  if (!map) floatBufferCache.set(geometry, (map = new Map()));
  if (map.has(kind)) return map.get(kind)!;
  const copied = mesh.getVerticesData(kind);
  const floats = copied
    ? copied instanceof Float32Array
      ? copied
      : Float32Array.from(copied)
    : null;
  map.set(kind, floats);
  return floats;
}

/** Reads `surfaceKey` vertex buffer as raw Uint8Array (byteStride 4) when tightly packed, or float fallback. */
function readSurfaceKeyRows(
  mesh: Mesh,
): { bytes?: Uint8Array; floats?: ArrayLike<number> } | null {
  const { geometry } = mesh;
  if (!geometry) return null;
  const vb = geometry.getVertexBuffer("surfaceKey");
  if (!vb) return null;
  const raw = vb.getData();
  if (
    raw instanceof Uint8Array &&
    vb.type === VertexBuffer.UNSIGNED_BYTE &&
    vb.byteOffset === 0 &&
    vb.byteStride === 4
  ) {
    return { bytes: raw };
  }
  const floats = readFloatData(mesh, "surfaceKey");
  return floats ? { floats } : null;
}

/** Corners from the buffers of a mesh, each a mixture of three of its own. */
function pieceOf(
  mesh: Mesh,
  strips: readonly Strip[],
  indices: ArrayLike<number>,
) {
  const { geometry } = mesh,
    corners = strips.reduce((n, s) => n + s.corners.length, 0),
    order: number[] = [];
  let first = 0;
  for (const { corners } of strips) {
    for (let i = 1; i + 1 < corners.length; i++)
      order.push(first, first + i, first + i + 1);
    first += corners.length;
  }
  const kinds = geometry!
    .getVerticesDataKinds()
    .slice()
    .sort()
    .flatMap((kind) => {
      const from = geometry!.getVertexBuffer(kind)!;
      if (from.getIsInstanced()) return [];
      const data = readFloatData(mesh, kind);
      if (!data) return [];
      const size = from.getSize(),
        out = new Float32Array(corners * size);
      let at = 0;
      for (const { triangle, corners } of strips)
        for (const share of corners)
          for (let k = 0; k < size; k++)
            out[at++] =
              share[0] * data[indices[triangle * 3]! * size + k]! +
              share[1] * data[indices[triangle * 3 + 1]! * size + k]! +
              share[2] * data[indices[triangle * 3 + 2]! * size + k]!;
      return [{ kind, size, out }];
    });
  return { kinds, order };
}

const turned = new Vector3(),
  moved = new Vector3(),
  back = new Matrix(),
  whole = new Matrix(),
  thin = new Matrix(),
  one = new Matrix(),
  identityBuf = Float32Array.from(Matrix.IdentityReadOnly.m);

export function createMarkedPieces(
  scene: Scene,
  asked: WeakMap<SubMesh, Asked>,
  options: MarkedPiecesOptions = {},
) {
  const pieces = new Map<string, Piece>(),
    /** Reverse index: mark id -> piece keys that include this mark. */
    byMarkId = new Map<string, Set<string>>(),
    /** Glass that leaves out its broken panes. */
    open = new Set<Mesh>(),
    /** Variant keys whose shader + WebGPU pipeline are ready (never built synchronously on hit). */
    rehearsedMarks = new Set<string>(),
    rehearsedHoles = new Set<string>(),
    /** Spatial triangle grids cached per geometry indices array. */
    triGrids = new WeakMap<object, TriGrid | undefined>(),
    /** Meshes queued for cutting in `step()` (coalesces multiple hits in one frame). */
    pendingCut = new Set<AbstractMesh>(),
    /** Glass meshes queued for hole-cutout checks. */
    pendingHoles = new Set<AbstractMesh>(),
    /** Glass meshes waiting on async `{ holes: true }` pipeline warm before enabling `SURFACE_PANES`. */
    pendingHoleWarm = new Map<
      Mesh,
      { probe: Mesh; hKey: string; useInstances: boolean; frames: number }
    >(),
    /** Real mark pieces waiting on async shader/pipeline readiness (kept disabled until ready). */
    pendingPieceReady = new Set<Piece>();

  let marks: readonly PlacedMark[] = [],
    marksById = new Map<string, PlacedMark>(),
    panes: readonly { pane: PaneNow; node: TransformNode }[] = [],
    rehearsal: {
      piece: Mesh;
      key: string;
      kind: "marks" | "holes";
      useInstances: boolean;
      frames: number;
    }[] = [],
    rehearsingMarks = new Set<string>(),
    rehearsingHoles = new Set<string>(),
    rehearseDone = false,
    rehearseDirty = true,
    lastSceneMeshCount = -1,
    lastTargetRev = -1,
    baseCompiled = 0,
    lastBaseCompiled = -1,
    inRehearsalPump = false,
    changed = false,
    disposed = false;

  // Lazy dark pad PointLights (intensity = 0, detached from scene.lights) so every mark piece
  // uses ONE fixed light count (cap) instead of spawning separate shaders for LIGHTCOUNT 1..8.
  const padLights: PointLight[] = [],
    tmpLights: Light[] = [];
  const ensurePadLights = (count: number) => {
    while (padLights.length < count) {
      // Suppress scene.addLight so constructing a dark pad light never touches scene.lights,
      // never triggers _resyncLightSource on other meshes, and never dirties scene materials.
      const origAdd = scene.addLight;
      scene.addLight = () => {};
      let pad: PointLight;
      try {
        pad = new PointLight(
          `mark-pad-${padLights.length}`,
          Vector3.Zero(),
          scene,
        );
      } finally {
        scene.addLight = origAdd;
      }
      pad.intensity = 0;
      pad.diffuse.set(0, 0, 0);
      // Non-zero specular with intensity = 0 keeps SPECULARTERM uniform across all rooms while contributing 0 light.
      pad.specular.set(0.0001, 0.0001, 0.0001);
      // Match ship/station local point lights (FALLOFF_GLTF) so 0..cap real point lights share ONE shader pair.
      pad.falloffType = Light.FALLOFF_GLTF;
      pad.shadowEnabled = false;
      pad.doNotSerialize = true;
      pad.setEnabled(false);
      padLights.push(pad);
    }
  };
  const lightCapOf = (source: Mesh): number => {
    const maxUbo = scene.getEngine().getCaps().maxUniformBuffersPerShaderStage,
      engineMax = maxUbo != null ? Math.max(maxUbo - 4, 1) : 8,
      matMax =
        (source.material as PBRMaterial | null)?.maxSimultaneousLights ?? 4;
    return Math.max(1, Math.min(matMax, engineMax));
  };
  const buildPaddedLights = (source: Mesh, out: Light[]): Light[] => {
    const cap = lightCapOf(source),
      src = source.lightSources;
    out.length = 0;
    for (let i = 0; i < src.length && out.length < cap; i++) {
      const l = src[i]!;
      if (l.isEnabled() && l.getTypeID() !== Light.LIGHTTYPEID_POINTLIGHT)
        out.push(l);
    }
    for (let i = 0; i < src.length && out.length < cap; i++) {
      const l = src[i]!;
      if (l.isEnabled() && l.getTypeID() === Light.LIGHTTYPEID_POINTLIGHT)
        out.push(l);
    }
    if (out.length < cap) {
      ensurePadLights(cap - out.length);
      for (let k = 0; out.length < cap; k++) out.push(padLights[k]!);
    }
    return out;
  };
  const lightSigOf = (
    lights: readonly Light[],
    receiveShadows: boolean,
    mat: PBRMaterial | null,
  ) => {
    if (mat?.disableLighting || mat?.unlit) return "unlit";
    let sig = "",
      spec = 0;
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i]!;
      if (!spec && !l.specular.equalsFloats(0, 0, 0)) spec = 1;
      let sh = 0;
      if (receiveShadows && scene.shadowsEnabled && l.shadowEnabled) {
        const sg =
            l.getShadowGenerator?.(scene.activeCamera) ??
            l.getShadowGenerator?.(),
          sm = sg?.getShadowMap?.();
        if (sm?.renderList && sm.renderList.length > 0) sh = 1;
      }
      sig += `${i ? "," : ""}${l.getTypeID()}:${l.falloffType}:${sh}`;
    }
    return `${sig}|s${spec}`;
  };
  const excludeFromEffectLayers = (mesh: Mesh) => {
    const layers = scene.effectLayers;
    if (!layers?.length) return;
    const excluded: { removeExcludedMesh(m: AbstractMesh): void }[] = [];
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i] as unknown as {
        addExcludedMesh?: (m: AbstractMesh) => void;
        removeExcludedMesh?: (m: AbstractMesh) => void;
      };
      if (
        typeof layer.addExcludedMesh === "function" &&
        typeof layer.removeExcludedMesh === "function"
      ) {
        layer.addExcludedMesh(mesh);
        excluded.push(layer as { removeExcludedMesh(m: AbstractMesh): void });
      }
    }
    if (excluded.length) {
      mesh.onDisposeObservable.addOnce(() => {
        for (let i = 0; i < excluded.length; i++)
          excluded[i]!.removeExcludedMesh(mesh);
      });
    }
  };

  const isDeep = () => options.isDeep?.() ?? true;
  const targetRev = () =>
    getWebGPUPipelinePrewarm(scene)?.targetRevision() ?? 0;

  const NEVER_ROLE = new Set(["crew", "planet", "environment", "proxy"]);
  const takes = (mesh: AbstractMesh) => {
    const { material, metadata } = mesh;
    if (
      !material ||
      material.getClassName() !== "PBRMaterial" ||
      mesh.skeleton ||
      metadata?.markPiece ||
      metadata?.markProbe ||
      NEVER_ROLE.has(metadata?.role)
    )
      return false;
    // Architectural glass (station/ship windows) often carries role "effect" with alpha-blended PBRMaterial:
    // allow marks & pane holes on it unless explicitly opted out, while crew visors stay excluded by role "crew".
    return (
      takesMarks(mesh) ||
      (metadata?.marks !== false &&
        !!material.needAlphaBlendingForMesh(shape(mesh)))
    );
  };
  const usable = (mesh: AbstractMesh) =>
    !mesh.isDisposed() &&
    !!shape(mesh).geometry &&
    !!mesh.subMeshes?.length &&
    mesh.getTotalIndices() > 2;
  const below = (mesh: AbstractMesh, node: TransformNode) => {
    for (let up: unknown = mesh; up; up = (up as TransformNode).parent)
      if (up === node) return true;
    return false;
  };
  const variantKey = (
    mesh: AbstractMesh,
    kind: "marks" | "holes",
  ): string | undefined => {
    const source = shape(mesh),
      sub = mesh.subMeshes?.[0] ?? source.subMeshes?.[0],
      effect = sub?.effect ?? source.subMeshes?.[0]?.effect;
    if (!effect?.isReady()) return undefined;
    const mat = source.material,
      alpha = !!mat?.needAlphaBlendingForMesh(source),
      inst =
        kind === "holes" && (source.hasThinInstances || source.hasInstances)
          ? 1
          : 0,
      cull =
        mat?.backFaceCulling === false
          ? 0
          : mat?.cullBackFaces === false
            ? 2
            : 1,
      depthWrite = alpha
        ? mat?.forceDepthWrite
          ? 1
          : 0
        : mat?.disableDepthWrite
          ? 0
          : 1,
      alphaMode = alpha ? (mat?.alphaMode ?? 0) : 0,
      depthFn = mat?.depthFunction ?? 0,
      detNeg =
        typeof mesh._getWorldMatrixDeterminant === "function" &&
        mesh._getWorldMatrixDeterminant() < 0
          ? 1
          : 0,
      rawKinds = source.geometry
        ? source.geometry
            .getVerticesDataKinds()
            .filter(
              (k) => !source.geometry!.getVertexBuffer(k)?.getIsInstanced(),
            )
        : [],
      kinds = (kind === "marks" ? rawKinds.slice().sort() : rawKinds)
        .map((k) => {
          const vb = source.geometry!.getVertexBuffer(k)!;
          return kind === "holes"
            ? `${k}:${vb.byteStride}:${vb.byteOffset}:${vb.getSize()}:${vb.type}:${vb.normalized ? 1 : 0}`
            : `${k}:${vb.getSize()}`;
        })
        .join(","),
      effectKey =
        kind === "marks"
          ? `${baseDefinesNoLights(effect)}|${lightSigOf(buildPaddedLights(source, tmpLights), source.receiveShadows, mat as PBRMaterial | null)}`
          : `${effect.uniqueId}`;
    return `${kind}|${effectKey}|${source.sideOrientation}|${source.renderingGroupId}|${alpha ? 1 : 0}|${alphaMode}|${cull}|${depthWrite}|${depthFn}|${detNeg}|${inst}|${kind === "marks" && isDeep() ? 1 : 0}|${targetRev()}|${kinds}`;
  };

  /** Follows what the owner of a mesh changes on it. */
  function follow(mesh: Mesh, of: AbstractMesh, padToFixedCount = true) {
    const source = shape(of);
    if (mesh.material !== source.material) mesh.material = source.material;
    mesh.isVisible = of.isVisible;
    mesh.visibility = source.visibility;
    mesh.layerMask = of.layerMask;
    mesh.renderingGroupId = source.renderingGroupId;
    mesh.receiveShadows = source.receiveShadows;
    // Mirror source's lights into mesh's own array without aliasing source.lightSources.
    // Mark pieces pad to a fixed light count so LIGHTCOUNT 1..8 share one compiled shader pair;
    // hole probes mirror source's exact unpadded lights so SURFACE_PANES matches source 1:1.
    const wantLights = padToFixedCount
        ? buildPaddedLights(source, tmpLights)
        : source.lightSources,
      dstLights = mesh.lightSources;
    let lightsDiffer = dstLights.length !== wantLights.length;
    if (!lightsDiffer) {
      for (let i = 0; i < wantLights.length; i++) {
        if (dstLights[i] !== wantLights[i]) {
          lightsDiffer = true;
          break;
        }
      }
    }
    if (lightsDiffer) {
      dstLights.length = wantLights.length;
      for (let i = 0; i < wantLights.length; i++) dstLights[i] = wantLights[i]!;
      mesh._markSubMeshesAsLightDirty();
    }
  }
  function make(
    of: AbstractMesh,
    strips: readonly Strip[],
    indices: ArrayLike<number>,
    place?: Matrix,
    probeKind?: "marks" | "holes",
    withThinInstance = false,
  ) {
    const source = shape(of),
      mesh = new Mesh(
        probeKind ? `${of.name}:mark-probe-${probeKind}` : `${of.name}:marks`,
        scene,
      ),
      { role, seePlayer, shipLamps } = of.metadata ?? {};
    // What the shaders ask of the mesh. Nothing else may take it for a wall.
    mesh.metadata = {
      role,
      seePlayer,
      shipLamps,
      markPiece: true,
      ...(probeKind ? { markProbe: true } : {}),
    };
    mesh.isPickable = false;
    mesh.doNotSerialize = true;
    if (probeKind === "holes" && source.geometry) {
      // Independent 3-vertex buffers matching source's exact interleaved strides/offsets/types/normalized flags
      // so WebGPU GPURenderPipeline layouts match 1:1 without mutating or sharing source.geometry.
      const engine = scene.getEngine(),
        kinds = source.geometry.getVerticesDataKinds(),
        byBuffer = new Map<unknown, { data: Uint8Array; byteStride: number }>();
      for (const kind of kinds) {
        const vb = source.geometry.getVertexBuffer(kind)!;
        if (vb.getIsInstanced()) continue;
        const rawBuf = vb.getBuffer();
        let copy = byBuffer.get(rawBuf);
        if (!copy) {
          const byteStride = vb.byteStride || vb.getSize(true);
          copy = {
            data: new Uint8Array(Math.max(4, byteStride * 3)),
            byteStride,
          };
          byBuffer.set(rawBuf, copy);
        }
        mesh.setVerticesBuffer(
          new VertexBuffer(
            engine,
            copy.data,
            kind,
            false,
            false,
            copy.byteStride,
            false,
            vb.byteOffset,
            vb.getSize(),
            vb.type,
            vb.normalized,
            true,
          ),
        );
      }
      mesh.setIndices([0, 1, 2]);
    } else {
      const { kinds, order } = pieceOf(source, strips, indices);
      for (const { kind, size, out } of kinds)
        mesh.setVerticesBuffer(
          new VertexBuffer(scene.getEngine(), out, kind, false, false, size),
        );
      mesh.setIndices(order);
    }
    mesh.parent = of;
    place?.decomposeToTransformNode(mesh);
    mesh.sideOrientation = source.sideOrientation;
    mesh.useVertexColors = source.useVertexColors;
    mesh.hasVertexAlpha = source.hasVertexAlpha;
    mesh.cullingStrategy = source.cullingStrategy;
    bouncesLike(source, mesh);
    // Lit by the lamps of its wall, mirrored into mesh's own lightSources array in `follow`.
    mesh._resyncLightSources = mesh._resyncLightSource = () => {};
    mesh._removeLightSource = () => {};
    follow(mesh, of, probeKind !== "holes");
    if (withThinInstance) {
      mesh.thinInstanceSetBuffer("matrix", identityBuf.slice(), 16, true);
    }
    const flag: Asked =
      probeKind === "holes" ? { holes: true } : { marks: true };
    for (const part of mesh.subMeshes) asked.set(part, flag);
    if (probeKind !== "holes") excludeFromEffectLayers(mesh);
    return mesh;
  }

  /** Checks whether a mesh's effect + WebGPU pipeline are ready without synchronous pipeline creation. */
  function pumpReady(
    mesh: Mesh,
    useInstances: boolean,
    tag: "scene" | "eva",
  ): boolean {
    if (mesh.isDisposed() || !mesh.material || !mesh.subMeshes?.length)
      return false;
    const sub = mesh.subMeshes[0]!;
    inRehearsalPump = true;
    try {
      const ready = mesh.material.isReadyForSubMesh(mesh, sub, useInstances);
      if (!ready || !sub.effect?.isReady()) return false;
      const prewarmer = getWebGPUPipelinePrewarm(scene);
      if (prewarmer?.supported) {
        return prewarmer.ensureMeshReady([mesh], tag);
      }
      return true;
    } finally {
      inRehearsalPump = false;
    }
  }

  function unlinkPiece(id: string, piece: Piece) {
    for (const markId of piece.markIds) {
      const set = byMarkId.get(markId);
      if (set) {
        set.delete(id);
        if (!set.size) byMarkId.delete(markId);
      }
    }
    pendingPieceReady.delete(piece);
    piece.mesh?.dispose();
    pieces.delete(id);
  }

  function linkPiece(id: string, piece: Piece) {
    pieces.set(id, piece);
    for (const markId of piece.markIds) {
      let set = byMarkId.get(markId);
      if (!set) byMarkId.set(markId, (set = new Set()));
      set.add(id);
    }
  }

  function applyHoleState(source: Mesh, wanted: boolean) {
    if (source.isDisposed() || !source.subMeshes?.length) {
      open.delete(source);
      return;
    }
    const first = source.subMeshes[0]!;
    if (wanted === !!asked.get(first)?.holes) {
      if (!wanted) open.delete(source);
      return;
    }
    if (!wanted) {
      open.delete(source);
      const pending = pendingHoleWarm.get(source);
      if (pending) {
        pending.probe.dispose();
        pendingHoleWarm.delete(source);
      }
      asked.set(first, { holes: false });
      first._drawWrapper._wasPreviouslyReady = false;
      first.materialDefines?.markAsUnprocessed();
      changed = true;
      return;
    }
    // Check if SURFACE_PANES is already rehearsed (or no WebGPU prewarmer).
    const prewarmer = getWebGPUPipelinePrewarm(scene),
      hKey = variantKey(source, "holes");
    if (prewarmer?.supported && (!hKey || !rehearsedHoles.has(hKey))) {
      if (!pendingHoleWarm.has(source)) {
        const indices = source.getIndices();
        if (indices && indices.length >= 3) {
          const useInstances = source.hasThinInstances || source.hasInstances,
            probe = make(
              source,
              [
                {
                  triangle: 0,
                  corners: [
                    [1, 0, 0],
                    [0, 1, 0],
                    [0, 0, 1],
                  ],
                },
              ],
              indices,
              undefined,
              "holes",
              useInstances,
            );
          probe.setEnabled(false);
          pendingHoleWarm.set(source, {
            probe,
            hKey: hKey ?? "",
            useInstances,
            frames: 0,
          });
          pumpReady(probe, useInstances, "eva");
        }
      }
      return;
    }
    asked.set(first, { holes: true });
    // A frozen material asks no more by itself.
    first._drawWrapper._wasPreviouslyReady = false;
    first.materialDefines?.markAsUnprocessed();
    changed = true;
  }

  function lookAt(
    of: AbstractMesh,
    world: Matrix,
    id: string,
    thinMatrix?: Matrix,
    onlyHoles = false,
  ): boolean {
    const source = shape(of),
      m = world.m,
      scale = Math.hypot(m[0]!, m[1]!, m[2]!) || 1,
      { minimum, maximum } = source.geometry!.extend,
      discs: Disc[] = [],
      hitIds = new Set<string>(),
      hitVariants = new Set<number>();
    let ready = false,
      key = "";
    /** Into the metres of the mesh, if it reaches so far. */
    const near = (
      node: TransformNode,
      at: readonly [number, number, number],
      reach: number,
    ) => {
      if (!ready) {
        world.invertToRef(back);
        ready = true;
      }
      node.computeWorldMatrix().multiplyToRef(back, whole);
      Vector3.TransformCoordinatesFromFloatsToRef(...at, whole, moved);
      const r = reach / scale;
      return (
        moved.x > minimum.x - r &&
        moved.x < maximum.x + r &&
        moved.y > minimum.y - r &&
        moved.y < maximum.y + r &&
        moved.z > minimum.z - r &&
        moved.z < maximum.z + r &&
        below(of, node)
      );
    };
    if (!onlyHoles) {
      for (const mark of marks) {
        if (!near(mark.node, mark.at, Math.max(mark.radiusM, mark.reachM)))
          continue;
        Vector3.TransformNormalFromFloatsToRef(...mark.normal, whole, turned);
        turned.normalize();
        discs.push({
          at: [moved.x, moved.y, moved.z],
          normal: [turned.x, turned.y, turned.z],
          radius: mark.radiusM / scale,
          reach: mark.reachM / scale,
        });
        hitIds.add(mark.id);
        if (mark.variant !== undefined) hitVariants.add(mark.variant);
        key += `${mark.id}:${mark.radiusM.toFixed(3)}:${discs
          .at(-1)!
          .at.map((v) => v.toFixed(3))
          .join()};`;
      }
      const known = pieces.get(id),
        indices = source.getIndices();
      if (
        (known?.key ?? "") !== key ||
        (known && known.indices !== indices) ||
        known?.mesh?.isDisposed()
      ) {
        changed = true;
        if (known) unlinkPiece(id, known);
        const positions =
          key && readFloatData(source, VertexBuffer.PositionKind);
        if (positions && indices) {
          let grid = triGrids.get(indices as object);
          if (grid === undefined && !triGrids.has(indices as object)) {
            grid = createTriGrid(positions, indices);
            triGrids.set(indices as object, grid);
          }
          const normals =
              readFloatData(source, VertexBuffer.NormalKind) ?? undefined,
            doubleSided = source.material?.backFaceCulling === false,
            strips = cutUnder(positions, indices, discs, scale, {
              normals,
              doubleSided,
              grid,
            }),
            mesh = strips.length
              ? make(of, strips, indices, thinMatrix)
              : undefined,
            vKey = variantKey(of, "marks") ?? "",
            prewarmer = getWebGPUPipelinePrewarm(scene);
          // For SurfacePlugin meshes, inspect the real per-pixel material key (`surfaceKey.x`)
          // on every cut triangle and request its atlas layer(s) so relief & colours always match.
          if (strips.length && hitVariants.size && options.onNeedLayers) {
            const surfKeys = readSurfaceKeyRows(source);
            if (surfKeys) {
              const sets = new Set<number>();
              for (let s = 0; s < strips.length; s++) {
                const tri = strips[s]!.triangle * 3;
                for (let c = 0; c < 3; c++) {
                  const vi = indices[tri + c]!,
                    row = surfKeys.bytes
                      ? surfKeys.bytes[vi * 4]!
                      : Math.round(surfKeys.floats![vi * 4]! * 255);
                  if (row >= 0 && row < OWN_SET_BY_ROW.length) {
                    const ownSet = OWN_SET_BY_ROW[row]!;
                    if (ownSet >= 0) sets.add(ownSet);
                  }
                }
              }
              if (sets.size) {
                const layers: number[] = [];
                for (const ownSet of sets)
                  for (const variant of hitVariants)
                    layers.push(ownSet * VARIANTS + variant);
                options.onNeedLayers(layers);
              }
            }
          }
          let waitingReady = false;
          if (
            mesh &&
            prewarmer?.supported &&
            (!vKey || !rehearsedMarks.has(vKey))
          ) {
            // Never trigger a synchronous WebGPU pipeline build: warm asynchronously first.
            mesh.setEnabled(false);
            waitingReady = true;
            if (pumpReady(mesh, false, "eva")) {
              mesh.setEnabled(true);
              waitingReady = false;
              if (vKey) rehearsedMarks.add(vKey);
            }
          }
          const entry: Piece = {
            mesh,
            of,
            key,
            markIds: hitIds,
            indices,
            vKey,
            thinCount:
              !isInstance(of) && (of as Mesh).hasThinInstances
                ? (of as Mesh).thinInstanceCount
                : 0,
            waitingReady,
          };
          linkPiece(id, entry);
          if (waitingReady) pendingPieceReady.add(entry);
        }
      }
    }
    return (
      !!source.material?.needAlphaBlendingForMesh(source) &&
      panes.some(({ pane, node }) => {
        const [x, floor, z] = pane.middle;
        return near(
          node,
          [x, floor + (pane.low + pane.high) / 2, z],
          Math.max(0.2, pane.half + 0.1),
        );
      })
    );
  }
  function look(mesh: AbstractMesh, onlyHoles = false) {
    if (!usable(mesh) || !takes(mesh)) return;
    const source = shape(mesh);
    // Skip cutting disabled rooms/meshes unless we are clearing an existing piece or hole;
    // when the room is re-enabled, `refreshNode()` queues it cleanly.
    if (
      !mesh.isEnabled() &&
      !open.has(source) &&
      !pieces.has(`${mesh.uniqueId}`) &&
      !(source === mesh && source.hasThinInstances)
    )
      return;
    let holes = false;
    if (source === mesh && source.hasThinInstances) {
      // Not `thinInstanceGetWorldMatrices`: its list is made once, and is too short when more copies are shown later.
      const { matrixData } = source._thinInstanceDataStorage,
        world = source.computeWorldMatrix(),
        count = Math.min(
          source.thinInstanceCount,
          (matrixData?.length ?? 0) / 16,
        );
      for (let i = 0; i < count; i++) {
        Matrix.FromArrayToRef(matrixData!, i * 16, thin);
        thin.multiplyToRef(world, one);
        if (lookAt(mesh, one, `${mesh.uniqueId}:${i}`, thin, onlyHoles))
          holes = true;
      }
    } else
      holes = lookAt(
        mesh,
        mesh.computeWorldMatrix(),
        `${mesh.uniqueId}`,
        undefined,
        onlyHoles,
      );
    // Copies share their glass: once one of them is broken, all of them ask where.
    if (holes) open.add(source);
    else if (panes.length === 0) open.delete(source);
    const wanted = panes.length > 0 && open.has(source);
    applyHoleState(source, wanted);
  }

  function candidatesNear(
    node: TransformNode,
    at: readonly [number, number, number],
    reachM: number,
  ): readonly AbstractMesh[] {
    if (node.isDisposed()) return [];
    if (options.candidatesOf) return options.candidatesOf(node, at, reachM);
    return node.getChildMeshes(false);
  }

  /** Rehearses every active material variant (`marks` and glass `holes`) asynchronously through `shaderBudget`. */
  function rehearse() {
    const rev = targetRev();
    if (rev !== lastTargetRev) {
      lastTargetRev = rev;
      rehearseDone = false;
      rehearseDirty = true;
    }
    for (let i = rehearsal.length - 1; i >= 0; i--) {
      const job = rehearsal[i]!,
        ready = pumpReady(job.piece, job.useInstances, "scene");
      if (!ready && !job.piece.isDisposed() && ++job.frames < 600) continue;
      if (ready) {
        if (job.kind === "marks") rehearsedMarks.add(job.key);
        else rehearsedHoles.add(job.key);
      }
      if (job.kind === "marks") rehearsingMarks.delete(job.key);
      else rehearsingHoles.delete(job.key);
      job.piece.dispose();
      rehearsal.splice(i, 1);
    }
    const meshCount = scene.meshes.length;
    // Stop scanning completely once every ready variant is rehearsed; wake only on new mesh/shader/view.
    if (
      rehearseDone &&
      !rehearseDirty &&
      rehearsal.length === 0 &&
      baseCompiled === lastBaseCompiled &&
      meshCount === lastSceneMeshCount
    )
      return;
    const budget = shaderBudget(scene);
    // Never lengthen the loading cover, never run within 5s of a view change, respect frame shader budget.
    if (budget.covered || budget.due("background")) return;
    const prewarmer = getWebGPUPipelinePrewarm(scene),
      maxConcurrent = prewarmer?.supported ? 4 : 1,
      maxSpawnPerFrame = prewarmer?.supported ? 2 : 1;
    if (rehearsal.length >= maxConcurrent) return;
    const started = performance.now();
    // Scan all enabled, visible scene meshes (not only the current frustum) so turning toward
    // another wall, floor, machine or glass pane hits already-rehearsed variants on WebGPU & WebGL2.
    // Pass 0 prioritizes structural/surface/equipment/hull meshes and glass holes; pass 1 covers the rest.
    const list = scene.meshes;
    let spawned = 0,
      missing = false;
    const trySpawn = (
      mesh: AbstractMesh,
      source: Mesh,
      indices: ArrayLike<number>,
      kind: "marks" | "holes",
    ): boolean => {
      const key = variantKey(mesh, kind);
      if (!key) return false;
      const done = kind === "marks" ? rehearsedMarks : rehearsedHoles,
        active = kind === "marks" ? rehearsingMarks : rehearsingHoles;
      if (done.has(key) || active.has(key)) return false;
      if (rehearsal.length >= maxConcurrent || spawned >= maxSpawnPerFrame) {
        missing = true;
        return false;
      }
      const useInstances =
          kind === "holes" && (source.hasThinInstances || source.hasInstances),
        piece = make(
          mesh,
          [
            {
              triangle: 0,
              corners: [
                [1, 0, 0],
                [0, 1, 0],
                [0, 0, 1],
              ],
            },
          ],
          indices,
          undefined,
          kind,
          useInstances,
        );
      piece.setEnabled(false);
      active.add(key);
      const job = { piece, key, kind, useInstances, frames: 0 };
      if (pumpReady(piece, useInstances, "scene")) {
        done.add(key);
        active.delete(key);
        piece.dispose();
      } else {
        rehearsal.push(job);
      }
      spawned++;
      return true;
    };
    for (let pass = 0; pass < 2 && !missing; pass++) {
      for (let i = 0; i < list.length; i++) {
        const mesh = list[i]!;
        if (
          !mesh ||
          !mesh.isEnabled() ||
          !mesh.isVisible ||
          mesh.visibility <= 0
        )
          continue;
        if (!usable(mesh) || !takes(mesh)) continue;
        const source = shape(mesh),
          isPriority =
            !!source.geometry?.getVertexBuffer("surfaceKey") ||
            !!source.material?.needAlphaBlendingForMesh(source) ||
            source.metadata?.role === "equipment" ||
            source.metadata?.role === "hull" ||
            source.metadata?.role === "remote";
        if ((pass === 0) !== isPriority) continue;
        const sub = mesh.subMeshes[0] ?? source.subMeshes[0]!,
          indices = source.getIndices(false, false);
        if (!indices || indices.length < 3) continue;
        if (!(sub?.effect?.isReady() || source.subMeshes[0]?.effect?.isReady()))
          continue;
        trySpawn(mesh, source, indices, "marks");
        if (source.material?.needAlphaBlendingForMesh(source)) {
          trySpawn(mesh, source, indices, "holes");
        }
        if (missing) break;
      }
    }
    budget.charge(started);
    if (!missing && rehearsal.length === 0) {
      lastSceneMeshCount = meshCount;
      lastBaseCompiled = baseCompiled;
      rehearseDirty = false;
      rehearseDone = true;
    }
  }

  /** Advance any real mark pieces or glass holes waiting on async WebGPU pipeline creation. */
  function pumpPendingReady() {
    if (pendingPieceReady.size) {
      for (const piece of [...pendingPieceReady]) {
        const { mesh } = piece;
        if (!mesh || mesh.isDisposed() || piece.of.isDisposed()) {
          pendingPieceReady.delete(piece);
          continue;
        }
        if (pumpReady(mesh, false, "eva")) {
          mesh.setEnabled(true);
          piece.waitingReady = false;
          if (piece.vKey) rehearsedMarks.add(piece.vKey);
          pendingPieceReady.delete(piece);
          changed = true;
        }
      }
    }
    if (pendingHoleWarm.size) {
      for (const [source, job] of [...pendingHoleWarm]) {
        if (source.isDisposed() || !open.has(source) || !panes.length) {
          job.probe.dispose();
          pendingHoleWarm.delete(source);
          continue;
        }
        if (
          pumpReady(job.probe, job.useInstances, "eva") ||
          ++job.frames >= 600
        ) {
          if (job.hKey && job.frames < 600) rehearsedHoles.add(job.hKey);
          job.probe.dispose();
          pendingHoleWarm.delete(source);
          const first = source.subMeshes?.[0];
          if (first) {
            asked.set(first, { holes: true });
            first._drawWrapper._wasPreviouslyReady = false;
            first.materialDefines?.markAsUnprocessed();
            changed = true;
          }
        }
      }
    }
  }

  function drainPending(budgetMs: number) {
    if (pendingHoles.size) {
      for (const mesh of pendingHoles) look(mesh, true);
      pendingHoles.clear();
    }
    if (!pendingCut.size) return;
    const until = performance.now() + budgetMs;
    for (const mesh of pendingCut) {
      pendingCut.delete(mesh);
      look(mesh);
      if (pendingCut.size && performance.now() >= until) break;
    }
  }

  const compileObserver = scene
    .getEngine()
    .onBeforeShaderCompilationObservable.add(() => {
      if (!inRehearsalPump) baseCompiled++;
    });
  // Newly added meshes (e.g. streamed station rooms, arriving ships) notify us directly instead of scanning scene.meshes.
  const addedObserver = scene.onNewMeshAddedObservable.add((mesh) => {
    if (disposed || mesh.metadata?.markPiece || mesh.metadata?.markProbe)
      return;
    rehearseDirty = true;
    rehearseDone = false;
    if (marks.length) pendingCut.add(mesh);
    else if (panes.length) pendingHoles.add(mesh);
  });
  const removedObserver = scene.onMeshRemovedObservable.add((mesh) => {
    pendingCut.delete(mesh);
    pendingHoles.delete(mesh);
    open.delete(mesh as Mesh);
    const warm = pendingHoleWarm.get(mesh as Mesh);
    if (warm) {
      warm.probe.dispose();
      pendingHoleWarm.delete(mesh as Mesh);
    }
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene
      .getEngine()
      .onBeforeShaderCompilationObservable.remove(compileObserver);
    scene.onNewMeshAddedObservable.remove(addedObserver);
    scene.onMeshRemovedObservable.remove(removedObserver);
    for (const job of rehearsal) job.piece.dispose();
    rehearsal.length = 0;
    rehearsingMarks.clear();
    rehearsingHoles.clear();
    for (const job of pendingHoleWarm.values()) job.probe.dispose();
    pendingHoleWarm.clear();
    for (const piece of pieces.values()) piece.mesh?.dispose();
    pieces.clear();
    byMarkId.clear();
    pendingPieceReady.clear();
    for (const pad of padLights) pad.dispose();
    padLights.length = 0;
    pendingCut.clear();
    pendingHoles.clear();
    open.clear();
  }

  return {
    show(
      next: readonly PlacedMark[],
      broken: readonly { pane: PaneNow; node: TransformNode }[],
      /** Immediate flush within budget (true in direct unit tests; false to coalesce in step()). */
      immediate = false,
    ) {
      if (!next.length && !broken.length && !marks.length && !panes.length)
        return;
      const nextById = new Map<string, PlacedMark>();
      for (const m of next) nextById.set(m.id, m);

      // 1. Removed marks: only re-check existing pieces that carried them.
      for (const [id, prev] of marksById) {
        if (nextById.has(id)) continue;
        const affected = byMarkId.get(id);
        if (affected) {
          for (const key of affected) {
            const p = pieces.get(key);
            if (p && !p.of.isDisposed()) pendingCut.add(p.of);
          }
        }
        if (!prev.node.isDisposed() && !next.length) {
          // Clearing all marks cleanly disposes all pieces.
          for (const p of pieces.values())
            if (!p.of.isDisposed()) pendingCut.add(p.of);
        }
      }
      // 2. Added or modified marks: only query meshes near the changed mark (room/batch lists).
      for (const [id, m] of nextById) {
        const prev = marksById.get(id);
        if (
          prev &&
          prev.node === m.node &&
          prev.radiusM === m.radiusM &&
          prev.reachM === m.reachM &&
          prev.at[0] === m.at[0] &&
          prev.at[1] === m.at[1] &&
          prev.at[2] === m.at[2] &&
          prev.normal[0] === m.normal[0] &&
          prev.normal[1] === m.normal[1] &&
          prev.normal[2] === m.normal[2]
        )
          continue;
        if (prev) {
          const affected = byMarkId.get(id);
          if (affected)
            for (const key of affected) {
              const p = pieces.get(key);
              if (p && !p.of.isDisposed()) pendingCut.add(p.of);
            }
        }
        const near = candidatesNear(
          m.node,
          m.at,
          Math.max(m.radiusM, m.reachM),
        );
        for (let i = 0; i < near.length; i++) {
          const mesh = near[i]!;
          if (mesh.isEnabled() && usable(mesh) && takes(mesh))
            pendingCut.add(mesh);
        }
      }
      // 3. Panes: check glass meshes near any broken pane and clear closed panes.
      const prevPanes = panes;
      marks = next;
      marksById = nextById;
      panes = broken;
      if (
        broken.length !== prevPanes.length ||
        broken.some(
          (b, i) =>
            b.pane.id !== prevPanes[i]?.pane.id ||
            b.node !== prevPanes[i]?.node,
        )
      ) {
        for (const source of [...open]) {
          if (source.isDisposed()) open.delete(source);
          else if (!broken.length) applyHoleState(source, false);
          else pendingHoles.add(source);
        }
        for (const { pane, node } of broken) {
          const [x, floor, z] = pane.middle,
            near = candidatesNear(
              node,
              [x, floor + (pane.low + pane.high) / 2, z],
              Math.max(0.5, pane.half + 0.5),
            );
          for (let i = 0; i < near.length; i++) {
            const mesh = near[i]!;
            if (
              usable(mesh) &&
              takes(mesh) &&
              shape(mesh).material?.needAlphaBlendingForMesh(shape(mesh))
            )
              pendingHoles.add(mesh);
          }
        }
        // Apply glass hole state promptly (cheap: only 1..4 glass meshes near the pane).
        for (const mesh of pendingHoles) look(mesh, true);
        pendingHoles.clear();
      }
      if (immediate) drainPending(CUT_BUDGET_MS);
    },
    /** Re-queue meshes under a node (e.g. when a room becomes visible or LOD tier swaps). */
    refreshNode(node: TransformNode) {
      rehearseDirty = true;
      rehearseDone = false;
      if (!marks.length && !panes.length) return;
      for (const m of marks) {
        if (m.node !== node) continue;
        for (const mesh of candidatesNear(
          node,
          m.at,
          Math.max(m.radiusM, m.reachM),
        ))
          if (mesh.isEnabled() && usable(mesh) && takes(mesh))
            pendingCut.add(mesh);
      }
      for (const { pane, node: pNode } of panes) {
        if (pNode !== node) continue;
        const [x, floor, z] = pane.middle;
        for (const mesh of candidatesNear(
          node,
          [x, floor + (pane.low + pane.high) / 2, z],
          Math.max(0.5, pane.half + 0.5),
        ))
          if (
            usable(mesh) &&
            takes(mesh) &&
            shape(mesh).material?.needAlphaBlendingForMesh(shape(mesh))
          )
            pendingHoles.add(mesh);
      }
    },
    /** Called when quality (`deep`) changes live: marks existing pieces dirty and resets rehearsal. */
    onQualityChanged() {
      rehearseDone = false;
      rehearseDirty = true;
      const prewarmer = getWebGPUPipelinePrewarm(scene);
      for (const piece of pieces.values()) {
        const mesh = piece.mesh;
        if (!mesh || mesh.isDisposed()) continue;
        for (const sub of mesh.subMeshes) {
          sub._drawWrapper._wasPreviouslyReady = false;
          sub.materialDefines?.markAsUnprocessed();
        }
        piece.vKey = variantKey(piece.of, "marks") ?? "";
        if (
          prewarmer?.supported &&
          (!piece.vKey || !rehearsedMarks.has(piece.vKey))
        ) {
          mesh.setEnabled(false);
          piece.waitingReady = true;
          pendingPieceReady.add(piece);
        }
      }
      changed = true;
    },
    /** Wake quiet rehearsal after a view switch (e.g. ship interior <-> flight) without dropping cached variants. */
    onViewChanged() {
      rehearseDirty = true;
      rehearseDone = false;
    },
    /** Each frame. True when something is drawn otherwise. `rehearseOn`: allow background shader rehearsal. */
    step(rehearseOn: boolean) {
      if (rehearseOn) rehearse();
      pumpPendingReady();
      // Drain coalesced cuts within per-frame budget (~1 ms).
      drainPending(CUT_BUDGET_MS);
      // Clean up disposed entries in `pieces` and `open` immediately (no leaks).
      for (const source of open) if (source.isDisposed()) open.delete(source);
      for (const [id, piece] of [...pieces]) {
        if (piece.of.isDisposed()) {
          unlinkPiece(id, piece);
          changed = true;
          continue;
        }
        // Only re-cut a thin-instanced mesh if its instance count actually changed.
        if (!isInstance(piece.of) && (piece.of as Mesh).hasThinInstances) {
          const count = (piece.of as Mesh).thinInstanceCount;
          if (count !== piece.thinCount) {
            piece.thinCount = count;
            pendingCut.add(piece.of);
          }
        }
        if (piece.mesh && !piece.mesh.isDisposed())
          follow(piece.mesh, piece.of);
      }
      const was = changed;
      changed = false;
      return was;
    },
    dispose,
    /** Further draws now, for a test. */
    get parts() {
      return [...pieces.values()].filter(
        ({ mesh }) => mesh && !mesh.isDisposed(),
      ).length;
    },
    get rehearsing() {
      return (
        rehearsal.length > 0 ||
        pendingPieceReady.size > 0 ||
        pendingHoleWarm.size > 0
      );
    },
    get rehearsed() {
      return rehearseDone && rehearsal.length === 0;
    },
    get pendingCuts() {
      return pendingCut.size;
    },
    get openCount() {
      return open.size;
    },
  };
}
