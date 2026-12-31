/**
 * (#3028) Most of what a station shows stands still and has a resting paint. Babylon goes through everything around
 * each of these draws in every picture, only to find that the command it once recorded for the graphics card is
 * right as it is. Here such a draw is asked whether anything about it changed. If not, its place against the eye is
 * sent and the recorded command goes out again.
 *
 * Babylon has the same for its snapshots ("recorded draws"), but not where the eye is the middle of the world, and a
 * snapshot ends with every piece that comes. Its list of what has to be the same is the one used here
 * (`Mesh._isRecordedDrawUnchanged`), together with the numbers of the paint, which the short way in
 * `static-material-freeze.ts` compares.
 */
import type { Material } from "@babylonjs/core/Materials/material";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import { materialScanWork } from "./interface-work";

/** The way of `static-material-freeze.ts` to draw without sending the numbers of a paint again. */
export interface ShortWay {
  /** The draw that went it since the last question. */
  taken(): object | undefined;
  /** Are all numbers of this draw the ones the card has? Whoever hears yes must draw. */
  still(material: Material, mesh: Mesh, sub: SubMesh): boolean;
  /** Marks the numbers of the draw that was just asked for as used, and sends what moved in them. */
  use(): void;
}
interface Buffers {
  readonly [name: string]: unknown;
}
interface Pass {
  readonly effect: object | null;
  readonly drawContext?: {
    readonly fastBundle?: object;
    readonly buffers: Buffers;
    isDirty(updateId: number): boolean;
  };
  readonly materialContext?: {
    readonly updateId: number;
    readonly isDirty: boolean;
    readonly forceBindGroupCreation: boolean;
  };
  readonly _wasPreviouslyReady: boolean;
  readonly _forceRebindOnNextCall: boolean;
}
interface Engine {
  readonly compatibilityMode?: boolean;
  readonly snapshotRendering?: boolean;
  readonly currentRenderPassId: number;
  readonly currentSampleCount: number;
  readonly _currentRenderTarget?: { _disableEngineYFlip?: boolean } | null;
  readonly _depthTextureFormat?: string;
  readonly _cacheRenderPipeline: { readonly colorFormats: readonly unknown[] };
  readonly _bundleList: { addBundle(bundle: object): void };
  readonly _counters: { numBundleReuseNonCompatMode: number };
  _getCurrentRenderPass(): unknown;
  _applyRenderPassChanges(list: unknown): void;
  _reportDrawCall(): void;
  getColorWrite(): boolean;
  getDepthBuffer(): boolean;
  getDepthWrite(): boolean;
  getDepthFunction(): number | null;
  getStencilBuffer(): boolean;
  getAlphaMode(): number;
}
/** What Babylon keeps for itself of a mesh, a paint and a lamp. */
interface InnerMesh {
  readonly _internalAbstractMeshDataInfo: {
    _isActive: boolean;
    _isActiveIntermediate: boolean;
    readonly _actAsRegularMesh: boolean;
  };
  readonly _occlusionDataStorage?: unknown;
  readonly _userInstancedBuffersStorage?: unknown;
  _runsCodeOnDraw(): boolean;
  _getDrawnInstanceCount(): number;
  _getDrawSideOrientation(material: Material): number;
  _setAlphaModes(engine: Engine, material: Material): void;
}
const inner = (mesh: Mesh) => mesh as unknown as InnerMesh;
type InnerPaint = Material & {
  readonly _drawCacheVersion: number;
  _getPipelineStateKey(): number;
};
interface Lamp {
  readonly projectionTexture?: unknown;
  readonly iesProfileTexture?: unknown;
  getTypeID(): number;
  readonly _renderId: number;
  readonly _uniformBuffer: UniformBuffer;
  _bindLight(
    index: number,
    scene: Scene,
    effect: null,
    specular: boolean,
    shadows: boolean,
  ): void;
}

interface Kept {
  readonly pass: Pass;
  readonly effect: object;
  readonly bundle: object;
  readonly material: Material;
  /** Everything else that has to be the same, one after the other. */
  readonly same: readonly unknown[];
  readonly thin: boolean;
  readonly transparent: boolean;
  readonly specular: boolean;
}
type Part = SubMesh & { _kept?: Kept };

/** URL switch (?keptDraws=0) to compare. */
export const keptDrawsEnabled = (
  search: string | undefined = globalThis.location?.search,
) => !search || new URLSearchParams(search).get("keptDraws") !== "0";

/** What is asked of a mesh, its part and its paint. Numbers of the paint and the lamps are asked for elsewhere. */
function ask(into: unknown[], part: SubMesh, mesh: Mesh, paint: InnerPaint) {
  into[0] = paint._drawCacheVersion;
  into[1] = paint._getPipelineStateKey();
  // Its place is sent with every draw. Only a piece that is mirrored now shows its other side.
  into[2] = inner(mesh)._getDrawSideOrientation(paint);
  into[3] = paint.zOffset;
  into[4] = paint.zOffsetUnits;
  into[5] = part.materialDefines;
  into[6] = mesh.visibility;
  into[7] = mesh.geometry;
  into[8] = part.indexStart;
  into[9] = part.indexCount;
  into[10] = part.verticesStart;
  into[11] = part.verticesCount;
  into[12] = inner(mesh)._getDrawnInstanceCount();
}
/** What a draw finds in the engine and does not set itself. */
function askEngine(into: unknown[], engine: Engine, transparent: boolean) {
  into[13] = engine.getColorWrite();
  into[14] = engine.getDepthBuffer();
  into[15] = engine.getDepthWrite();
  into[16] = engine.getDepthFunction();
  into[17] = engine.getStencilBuffer();
  into[18] = transparent || engine.getAlphaMode();
}
const ASKED = 19;

/** Drawn with nothing of its own around it. */
const plain = (part: SubMesh, mesh: Mesh, paint: Material) =>
  part.getMesh() === mesh &&
  !mesh.hasInstances &&
  !mesh.skeleton &&
  !mesh.morphTargetManager &&
  !mesh.bakedVertexAnimationManager &&
  !mesh.ignoreCameraMaxZ &&
  !inner(mesh)._occlusionDataStorage &&
  !inner(mesh)._userInstancedBuffersStorage &&
  !inner(mesh)._internalAbstractMeshDataInfo._actAsRegularMesh &&
  !mesh.renderOutline &&
  !mesh.renderOverlay &&
  !inner(mesh)._runsCodeOnDraw() &&
  !paint.stencil.enabled &&
  // A whole draw leaves depth writes on for the draws after it.
  !paint.forceDepthWrite &&
  !paint.needDepthPrePass &&
  !(paint.separateCullingPass && !paint.backFaceCulling);

export interface KeptDraws {
  /** From now on this part may be drawn again as it was. */
  watch(part: SubMesh): void;
  dispose(): void;
}

export function createKeptDraws(
  scene: Scene,
  short: ShortWay,
): KeptDraws | undefined {
  const engine = scene.getEngine() as unknown as Engine;
  if (
    !keptDrawsEnabled() ||
    engine.compatibilityMode !== false ||
    typeof engine._getCurrentRenderPass !== "function" ||
    typeof engine._applyRenderPassChanges !== "function"
  )
    return;
  const stock = SubMesh.prototype.render,
    now: unknown[] = new Array(ASKED);

  /** Counts the changes of what the pictures are drawn into. */
  let into = 0,
    picture = -1,
    seenPass = -1;
  const target: unknown[] = [];
  const lookAtTarget = () => {
    picture = scene.getRenderId();
    seenPass = engine.currentRenderPassId;
    const to = engine._currentRenderTarget,
      formats = engine._cacheRenderPipeline.colorFormats,
      next = [
        !!to && !to._disableEngineYFlip,
        engine.currentSampleCount,
        engine._depthTextureFormat,
        !!scene.prePassRenderer?.enabled,
        scene.needsPreviousWorldMatrices,
        ...formats,
      ];
    if (
      next.length !== target.length ||
      next.some((value, i) => value !== target[i])
    ) {
      into++;
      target.length = 0;
      target.push(...next);
    }
    // The block all draws of this view share, once for all of them.
    scene.getSceneUniformBuffer().unbindEffect();
    scene.finalizeSceneUbo();
  };

  const tryAgain = (part: Part, kept: Kept, transparent: boolean): boolean => {
    const pass = part._drawWrapper as unknown as Pass,
      { material, same, effect } = kept;
    if (
      pass !== kept.pass ||
      transparent !== kept.transparent ||
      pass.effect !== effect ||
      !pass._wasPreviouslyReady ||
      pass._forceRebindOnNextCall ||
      !material.isFrozen ||
      part.getMaterial() !== material
    )
      return false;
    const draw = pass.drawContext!,
      paint = pass.materialContext!,
      mesh = part.getRenderingMesh();
    if (
      draw.fastBundle !== kept.bundle ||
      draw.isDirty(paint.updateId) ||
      paint.isDirty ||
      paint.forceBindGroupCreation ||
      engine.snapshotRendering ||
      !mesh.isVisible ||
      !mesh.isEnabled() ||
      !plain(part, mesh, material)
    )
      return false;
    if (
      picture !== scene.getRenderId() ||
      seenPass !== engine.currentRenderPassId
    )
      lookAtTarget();
    if (into !== same[ASKED]) return false;
    ask(now, part, mesh, material as InnerPaint);
    askEngine(now, engine, transparent);
    for (let i = 0; i < ASKED; i++) if (now[i] !== same[i]) return false;
    // The watch over resting paints. It says no by asking for all numbers of this draw again.
    if (
      !material.isReadyForSubMesh(mesh, part, kept.thin) ||
      pass._forceRebindOnNextCall
    )
      return false;
    const { buffers } = draw,
      lamps = mesh.lightSources as unknown as readonly Lamp[];
    if (buffers.Scene !== scene.getSceneUniformBuffer().getBuffer())
      return false;
    for (let i = 0; i < lamps.length; i++) {
      const name = LAMPS[i];
      if (!name || !(name in buffers)) break;
      const lamp = lamps[i]!;
      // The first draw of a lamp in a picture sends its place against the eye.
      if (lamp._renderId !== picture) {
        if (!simpleLamp(lamp)) return false;
        lamp._bindLight(i, scene, null, kept.specular, false);
      }
      if (buffers[name] !== lamp._uniformBuffer.getBuffer()) return false;
    }
    const block = mesh.getMeshUniformBuffer();
    block.unbindEffect();
    mesh.transferToEffect(mesh.getWorldMatrix());
    if (buffers.Mesh !== block.getBuffer()) return false;
    if (!short.still(material, mesh, part)) return false;
    short.use();
    const state = inner(mesh)._internalAbstractMeshDataInfo;
    if (state._isActiveIntermediate) state._isActiveIntermediate = false;
    else state._isActive = false;
    if (transparent) inner(mesh)._setAlphaModes(engine, material);
    engine._getCurrentRenderPass();
    engine._applyRenderPassChanges(engine._bundleList);
    engine._bundleList.addBundle(kept.bundle);
    engine._counters.numBundleReuseNonCompatMode++;
    engine._reportDrawCall();
    scene._activeIndices.addCount(
      part.indexCount * (kept.thin ? (now[12] as number) : 1),
      false,
    );
    const counts = materialScanWork.get(scene);
    if (counts) counts.keptDraws++;
    return true;
  };

  const render = function (this: Part, transparent: boolean): SubMesh {
    if (this._kept && tryAgain(this, this._kept, transparent)) return this;
    this._kept = undefined;
    const found: unknown[] = new Array(ASKED + 1);
    askEngine(found, engine, transparent);
    short.taken();
    stock.call(this, transparent);
    const pass = this._drawWrapper as unknown as Pass,
      draw = pass.drawContext,
      material = this.getMaterial(),
      mesh = this.getRenderingMesh();
    // Only what went the short way: then the numbers of its paint are known.
    if (
      !draw ||
      short.taken() !== draw ||
      !draw.fastBundle ||
      !pass.effect ||
      !material ||
      !plain(this, mesh, material)
    )
      return this;
    if (
      picture !== scene.getRenderId() ||
      seenPass !== engine.currentRenderPassId
    )
      lookAtTarget();
    ask(found, this, mesh, material as InnerPaint);
    found[ASKED] = into;
    this._kept = {
      pass,
      effect: pass.effect,
      bundle: draw.fastBundle,
      material,
      same: found,
      thin: mesh.hasThinInstances,
      transparent,
      specular: !!(this.materialDefines as { SPECULARTERM?: boolean } | null)
        ?.SPECULARTERM,
    };
    return this;
  };
  const forget = (part: Part) => {
    if (part.render === render) delete (part as Partial<Part>).render;
    delete part._kept;
  };
  return {
    watch(part) {
      if (part.render === render || part.render !== stock) return;
      part.render = render;
    },
    dispose() {
      for (const mesh of scene.meshes) mesh.subMeshes?.forEach(forget);
    },
  };
}

/** Point, sun, spot or sky, without a picture of its own that every draw would have to bind. */
const simpleLamp = (lamp: Lamp) =>
  lamp.getTypeID() <= 3 &&
  lamp._uniformBuffer.useUbo &&
  !lamp.projectionTexture &&
  !lamp.iesProfileTexture;

/** The names of the lamps' blocks in a shader. */
const LAMPS = Array.from({ length: 16 }, (_, i) => `Light${i}`);
