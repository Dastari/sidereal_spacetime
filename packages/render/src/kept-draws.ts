/**
 * (#3028) Most of what a station shows stands still. Babylon goes through everything around each draw in every
 * picture, only to find that the command it once recorded for the graphics card is right as it is. Here a draw is
 * asked whether anything about its command changed. If not, its numbers are sent and the command goes out again.
 *
 * What rests and went the short way of `static-material-freeze.ts` has its numbers on the card already: only its
 * place against the eye is sent. Any other paint is bound as a whole first.
 *
 * Babylon has the same for its snapshots ("recorded draws"), but not where the eye is the middle of the world, and a
 * snapshot ends with every piece that comes. Its list of what has to be the same is the one used here
 * (`Mesh._isRecordedDrawUnchanged`).
 */
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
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
interface Block {
  getBuffer(): unknown;
  _updateOwnerKeyed(owner: object): void;
}
interface Pass {
  readonly effect:
    | (object & {
        readonly onBind?: unknown;
        readonly _onBindObservable?: { hasObservers(): boolean } | null;
        readonly _pipelineContext?: { readonly uniformBuffer?: Block };
      })
    | null;
  readonly drawContext?: {
    /** The command recorded last, and the one before it, which was made for other targets. */
    readonly fastBundle?: object;
    readonly _previousFastBundle?: object;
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
/** What goes to the graphics card at the next change of the pass. */
interface Commands {
  readonly _currentItemIsBundle?: boolean;
  readonly _currentBundleList?: readonly object[];
  addBundle(bundle: object): void;
}
interface Engine {
  readonly compatibilityMode?: boolean;
  readonly snapshotRendering?: boolean;
  readonly currentRenderPassId: number;
  readonly currentSampleCount: number;
  readonly _currentRenderTarget?: { _disableEngineYFlip?: boolean } | null;
  readonly _depthTextureFormat?: string;
  readonly _cacheRenderPipeline: { readonly colorFormats: readonly unknown[] };
  readonly _useOwnerKeyedUniformBufferSlots?: boolean;
  readonly _bundleList: Commands;
  readonly _counters: { numBundleReuseNonCompatMode: number };
  enableEffect(pass: Pass): void;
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
  _getRenderingFillMode(fillMode: number): number;
  _getDrawnInstanceCount(): number;
  _getDrawSideOrientation(material: Material): number;
  _setAlphaModes(engine: Engine, material: Material): void;
}
const inner = (mesh: Mesh) => mesh as unknown as InnerMesh;
type InnerPaint = Material & {
  readonly _drawCacheVersion: number;
  _getPipelineStateKey(): number;
};
export interface Lamp {
  readonly shadowEnabled: boolean;
  readonly projectionTexture?: unknown;
  readonly iesProfileTexture?: unknown;
  readonly _renderId: number;
  readonly _lastUseSpecular?: boolean;
  readonly _uniformBuffer: UniformBuffer;
  getTypeID(): number;
  needCube?(): boolean;
  getShadowGenerator(camera?: unknown): unknown;
  _bindLight(
    index: number,
    scene: Scene,
    effect: unknown,
    specular: boolean,
    shadows: boolean,
  ): void;
}

/** What a draw found in the engine and does not set itself. */
interface State {
  readonly colours: boolean;
  readonly depth: boolean;
  readonly depthWrite: boolean;
  readonly depthFunction: number | null;
  readonly stencil: boolean;
  readonly alphaMode: number;
}
/** A draw, and everything that has to be the same for its command to go out again. */
interface Kept {
  /** It went the short way last time, and may go it again. */
  short: boolean;
  readonly pass: Pass;
  readonly effect: object;
  readonly bundle: object;
  readonly state: State;
  readonly target: number;
  readonly transparent: boolean;
  readonly thin: boolean;
  readonly specular: boolean;
  readonly instances: number;
  readonly material: InnerPaint;
  readonly paintVersion: number;
  readonly paintState: number;
  /** A piece that is mirrored now shows its other side. */
  readonly side: number;
  readonly zOffset: number;
  readonly zOffsetUnits: number;
  readonly defines: unknown;
  readonly visibility: number;
  readonly geometry: Mesh["geometry"];
  readonly indices: unknown;
  readonly fill: number;
  readonly indexStart: number;
  readonly indexCount: number;
  readonly verticesStart: number;
  readonly verticesCount: number;
  /** The blocks of numbers its command reads: of the scene, of the mesh, of each lamp and of the paint. */
  readonly sceneBlock: unknown;
  readonly meshBlock: unknown;
  readonly lampBlocks: readonly unknown[];
  readonly paintBlock: unknown;
}
type Part = SubMesh & { _kept?: Kept };

/** The pass that draws what the player sees. */
export const mainPassId = (scene: Scene): number => {
  const camera = scene.activeCamera,
    { _getCameraRenderPassId } = scene as unknown as {
      _getCameraRenderPassId?(camera: unknown): number;
    };
  return camera && _getCameraRenderPassId
    ? _getCameraRenderPassId.call(scene, camera)
    : 0;
};

/** URL switch (?keptDraws=0) to compare. */
export const keptDrawsEnabled = (
  search: string | undefined = globalThis.location?.search,
) => !search || new URLSearchParams(search).get("keptDraws") !== "0";

/** Drawn with nothing of its own around it. */
const plain = (part: SubMesh, mesh: Mesh, paint: Material) =>
  part.getMesh() === mesh &&
  !mesh.hasInstances &&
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

/** Babylon keeps two commands of a draw, for a paint that goes back and forth between two targets, and drops both
 * when a buffer or a texture of it is another one. */
const has = (draw: Pass["drawContext"], bundle: object) =>
  draw!.fastBundle === bundle || draw!._previousFastBundle === bundle;

/** The blocks and the textures of a draw are the ones its command was made with. */
const clean = ({ drawContext: draw, materialContext: paint }: Pass) =>
  !draw!.isDirty(paint!.updateId) &&
  !paint!.isDirty &&
  !paint!.forceBindGroupCreation;

export interface KeptDraws {
  /** From now on this part may be drawn again as it was. For all that is in view. */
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
    !engine._useOwnerKeyedUniformBufferSlots ||
    typeof engine._getCurrentRenderPass !== "function" ||
    typeof engine._applyRenderPassChanges !== "function"
  )
    return;
  const stock = SubMesh.prototype.render;

  /** Counts the changes of what the pictures are drawn into. */
  let targets = 0,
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
      targets++;
      target.length = 0;
      target.push(...next);
    }
    // The block all draws of this view share, once for all of them.
    scene.getSceneUniformBuffer().unbindEffect();
    scene.finalizeSceneUbo();
  };

  // Bones send numbers of their own.
  const wentShort = (mesh: Mesh, draw: object) =>
    short.taken() === draw && !mesh.skeleton;
  /** Sends the place of a resting piece and of its lamps. All other numbers of it are on the card. */
  const sendPlace = (part: SubMesh, mesh: Mesh, kept: Kept): boolean => {
    const { lampBlocks } = kept,
      lamps = mesh.lightSources as unknown as readonly Lamp[];
    if (scene.getSceneUniformBuffer().getBuffer() !== kept.sceneBlock)
      return false;
    for (let i = 0; i < lampBlocks.length; i++) {
      const lamp = lamps[i];
      if (!lamp) return false;
      // Only the first draw of a lamp in a picture sends it, and the first with highlights sends those.
      if (
        lamp._renderId !== picture ||
        lamp._lastUseSpecular !== kept.specular
      ) {
        if (!simpleLamp(lamp)) return false;
        lamp._bindLight(i, scene, null, kept.specular, false);
      }
      if (lamp._uniformBuffer.getBuffer() !== lampBlocks[i]) return false;
    }
    const block = mesh.getMeshUniformBuffer();
    block.unbindEffect();
    mesh.transferToEffect(mesh.getWorldMatrix());
    if (block.getBuffer() !== kept.meshBlock) return false;
    if (!short.still(kept.material, mesh, part)) return false;
    short.use();
    return true;
  };
  /** Sends all numbers of a piece, as a whole draw does. Its command is right as long as they went to the same
   * blocks, with the same textures. */
  const sendAll = (part: SubMesh, mesh: Mesh, kept: Kept) => {
    const { pass, material } = kept,
      draw = pass.drawContext!,
      block = pass.effect!._pipelineContext?.uniformBuffer;
    short.taken();
    engine.enableEffect(pass);
    material.bindForSubMesh(mesh.getWorldMatrix(), mesh, part);
    if (clean(pass)) block?._updateOwnerKeyed(draw);
    material.unbind();
    kept.short = wentShort(mesh, draw);
    return clean(pass) && block?.getBuffer() === kept.paintBlock;
  };

  const tryAgain = (part: Part, kept: Kept, transparent: boolean): boolean => {
    const { pass, material, bundle, state } = kept,
      mesh = part.getRenderingMesh();
    if (
      transparent !== kept.transparent ||
      (part.getMaterial() as Material | null) !== material ||
      engine.snapshotRendering ||
      !plain(part, mesh, material)
    )
      return false;
    if (
      picture !== scene.getRenderId() ||
      seenPass !== engine.currentRenderPassId
    )
      lookAtTarget();
    if (
      targets !== kept.target ||
      // The watch over resting paints, or a paint itself, looks after its shader.
      !material.isReadyForSubMesh(mesh, part, kept.thin) ||
      pass.effect !== kept.effect ||
      !has(pass.drawContext, bundle) ||
      !clean(pass) ||
      material._drawCacheVersion !== kept.paintVersion ||
      material._getPipelineStateKey() !== kept.paintState ||
      material.zOffset !== kept.zOffset ||
      material.zOffsetUnits !== kept.zOffsetUnits ||
      part.materialDefines !== kept.defines ||
      part.indexStart !== kept.indexStart ||
      part.indexCount !== kept.indexCount ||
      part.verticesStart !== kept.verticesStart ||
      part.verticesCount !== kept.verticesCount ||
      mesh.visibility !== kept.visibility ||
      mesh.geometry !== kept.geometry ||
      // Babylon itself forgets a command when a buffer of points is another one.
      mesh.geometry?.getIndexBuffer() !== kept.indices ||
      inner(mesh)._getRenderingFillMode(material.fillMode) !== kept.fill ||
      inner(mesh)._getDrawSideOrientation(material) !== kept.side ||
      inner(mesh)._getDrawnInstanceCount() !== kept.instances ||
      engine.getColorWrite() !== state.colours ||
      engine.getDepthBuffer() !== state.depth ||
      engine.getDepthWrite() !== state.depthWrite ||
      engine.getDepthFunction() !== state.depthFunction ||
      engine.getStencilBuffer() !== state.stencil ||
      (!transparent && engine.getAlphaMode() !== state.alphaMode)
    )
      return false;
    if (transparent) inner(mesh)._setAlphaModes(engine, material);
    const quick =
      kept.short && !pass._forceRebindOnNextCall && sendPlace(part, mesh, kept);
    if (!quick && !sendAll(part, mesh, kept)) return false;
    const active = inner(mesh)._internalAbstractMeshDataInfo;
    if (active._isActiveIntermediate) active._isActiveIntermediate = false;
    else active._isActive = false;
    engine._getCurrentRenderPass();
    engine._applyRenderPassChanges(engine._bundleList);
    engine._bundleList.addBundle(bundle);
    engine._counters.numBundleReuseNonCompatMode++;
    engine._reportDrawCall();
    scene._activeIndices.addCount(
      part.indexCount * (kept.thin ? kept.instances : 1),
      false,
    );
    const counts = materialScanWork.get(scene);
    if (counts) {
      if (quick) counts.keptDraws++;
      else counts.boundDraws++;
    }
    return true;
  };

  const render = function (this: Part, transparent: boolean): SubMesh {
    // The view of a mirror or a camera on a wall has draws of its own.
    if (engine.currentRenderPassId !== mainPassId(scene))
      return stock.call(this, transparent);
    if (
      this._kept?.pass === (this._drawWrapper as unknown as Pass) &&
      tryAgain(this, this._kept, transparent)
    )
      return this;
    this._kept = undefined;
    const state: State = {
      colours: engine.getColorWrite(),
      depth: engine.getDepthBuffer(),
      depthWrite: engine.getDepthWrite(),
      depthFunction: engine.getDepthFunction(),
      stencil: engine.getStencilBuffer(),
      alphaMode: engine.getAlphaMode(),
    };
    short.taken();
    stock.call(this, transparent);
    const pass = this._drawWrapper as unknown as Pass,
      { effect, drawContext: draw } = pass,
      // The one that really went out. A draw that waits for its pipeline sends none.
      { _currentItemIsBundle, _currentBundleList } = engine._bundleList,
      bundle = _currentItemIsBundle ? _currentBundleList!.at(-1) : undefined,
      material = this.getMaterial() as InnerPaint | null,
      mesh = this.getRenderingMesh();
    if (
      !draw ||
      !bundle ||
      // Without colours it went out as another one, that is not looked after here.
      !has(draw, bundle) ||
      !effect ||
      effect.onBind ||
      effect._onBindObservable?.hasObservers() ||
      !material ||
      !(
        material instanceof PBRBaseMaterial ||
        material instanceof StandardMaterial ||
        material instanceof ShaderMaterial
      ) ||
      !material._storeEffectOnSubMeshes ||
      (mesh.hasThinInstances && scene.needsPreviousWorldMatrices) ||
      !plain(this, mesh, material)
    )
      return this;
    if (
      picture !== scene.getRenderId() ||
      seenPass !== engine.currentRenderPassId
    )
      lookAtTarget();
    const { buffers } = draw,
      lampBlocks: unknown[] = [];
    for (let i = 0; `Light${i}` in buffers; i++)
      lampBlocks.push(buffers[`Light${i}`]);
    this._kept = {
      short: wentShort(mesh, draw),
      pass,
      effect,
      bundle,
      state,
      target: targets,
      transparent,
      thin: mesh.hasThinInstances,
      specular: !!(this.materialDefines as { SPECULARTERM?: boolean } | null)
        ?.SPECULARTERM,
      instances: inner(mesh)._getDrawnInstanceCount(),
      material,
      paintVersion: material._drawCacheVersion,
      paintState: material._getPipelineStateKey(),
      side: inner(mesh)._getDrawSideOrientation(material),
      zOffset: material.zOffset,
      zOffsetUnits: material.zOffsetUnits,
      defines: this.materialDefines,
      visibility: mesh.visibility,
      geometry: mesh.geometry,
      indices: mesh.geometry?.getIndexBuffer(),
      fill: inner(mesh)._getRenderingFillMode(material.fillMode),
      indexStart: this.indexStart,
      indexCount: this.indexCount,
      verticesStart: this.verticesStart,
      verticesCount: this.verticesCount,
      sceneBlock: buffers.Scene,
      meshBlock: buffers.Mesh,
      lampBlocks,
      paintBlock: buffers.LeftOver,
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
export const simpleLamp = (
  lamp: Pick<
    Lamp,
    "getTypeID" | "_uniformBuffer" | "projectionTexture" | "iesProfileTexture"
  >,
) =>
  lamp.getTypeID() <= 3 &&
  lamp._uniformBuffer.useUbo &&
  !lamp.projectionTexture &&
  !lamp.iesProfileTexture;
