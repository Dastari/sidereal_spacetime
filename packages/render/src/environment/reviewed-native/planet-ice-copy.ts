import {
  fullIceCopyScenes,
  iceStrip,
  type IceStrip,
  ICE_SIZE as SIZE,
} from "./planet-ice-strip";
import type {} from "@babylonjs/core/Engines/AbstractEngine/abstractEngine.scissor";
import {
  getWebGPUPipelinePrewarm,
  type WebGPUPipelinePrewarmTag,
} from "../../webgpu-pipeline-prewarm";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Material } from "@babylonjs/core/Materials/material";
import { disablePrePassOnTarget } from "../../prepass-target";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

/** What the clear ice of a planet shows is a picture of what lies behind it: the planet's own ground, other
 * worlds beyond it and the sky. A ship, a gate or a person never belongs in it, so none of them is drawn a
 * second time, and none needs a second shader. */
const backdrops = new WeakSet<AbstractMesh>();
const backdropMaterials = new WeakMap<
  AbstractMesh,
  () => Material | null | undefined
>();
const activeIceTargets = new WeakMap<Scene, Set<RenderTargetTexture>>();
/** The sky: always behind everything. */
export function showBehindIce(
  mesh: AbstractMesh,
  ordinaryMaterial?: () => Material | null | undefined,
) {
  backdrops.add(mesh);
  if (ordinaryMaterial) backdropMaterials.set(mesh, ordinaryMaterial);
}
/** Enqueue a newly staged backdrop (such as the jump sky) into any active ice refraction targets. */
export function enqueueBehindIce(
  scene: Scene,
  mesh: AbstractMesh,
  tag: WebGPUPipelinePrewarmTag = "jump",
) {
  const queue = getWebGPUPipelinePrewarm(scene);
  const targets = activeIceTargets.get(scene);
  if (!queue?.supported || !targets?.size || mesh.isDisposed()) return;
  for (const target of targets) queue.enqueue(mesh, tag, target);
}

/** The picture stays while nothing in it moved by more than this part of one of its points. */
const STILL_POINTS = 0.1,
  /** So often it is drawn again anyway: lamps, night side and twinkling change slowly. */
  AGAIN_FRAMES = 30,
  /** Ice bends and blurs what is behind it, so it also shows a little of what is beside it. */
  AROUND = 1.25;

export type PlanetIceCopy = ReturnType<typeof createPlanetIceCopy>;
export function createPlanetIceCopy(
  scene: Scene,
  ice: { has(material: Material): boolean },
) {
  const target = disablePrePassOnTarget(
    new RenderTargetTexture("planet-ice-behind", SIZE, scene, {
      generateMipMaps: true,
      type: Constants.TEXTURETYPE_HALF_FLOAT,
    }),
  );
  target.ignoreCameraViewport = true;
  target.gammaSpace = false;
  target.lodGenerationScale = 1;
  target.lodGenerationOffset = -4;
  target.samples = 4;
  let targets = activeIceTargets.get(scene);
  if (!targets) {
    targets = new Set();
    activeIceTargets.set(scene, targets);
  }
  targets.add(target);
  target.onDisposeObservable.addOnce(() => targets?.delete(target));
  const queue = getWebGPUPipelinePrewarm(scene);
  if (queue?.supported) {
    for (const mesh of scene.meshes) {
      if (!backdrops.has(mesh) || mesh.isDisposed()) continue;
      const ordinary = backdropMaterials.get(mesh)?.();
      const ordinaryEffect =
        ordinary && ordinary !== mesh.material ? ordinary.getEffect() : null;
      if (
        ordinaryEffect &&
        !ordinaryEffect.isDisposed &&
        ordinaryEffect.isReady()
      ) {
        queue.enqueue(mesh, "jump", target, ordinaryEffect);
      } else {
        queue.enqueue(mesh, "jump", target);
      }
    }
  }
  target.renderSprites = target.renderParticles = false;
  target.disableImageProcessing = true;
  target.clearColor = scene.clearColor.clone();
  // Never filled: a list that changes marks the lights of every mesh in the scene.
  target.renderList = [];
  const behind: AbstractMesh[] = [],
    clear: AbstractMesh[] = [];
  target.getCustomRenderList = () => behind;
  let complete = false;
  target.customIsReadyFunction = (mesh, refreshRate, preWarm) => {
    const ready = mesh.isReady(!!preWarm || refreshRate === 0);
    complete &&= ready;
    return ready;
  };
  const toIce = new Vector3(),
    toMesh = new Vector3();
  /** Whether part of the mesh lies behind part of the ice, as the camera sees it. */
  const isBehind = (mesh: AbstractMesh, eye: Vector3) => {
    const far = mesh.getBoundingInfo().boundingSphere;
    far.centerWorld.subtractToRef(eye, toMesh);
    const distance = toMesh.length(),
      seen = (radius: number, away: number) =>
        radius >= away ? Math.PI : Math.asin(radius / away);
    return clear.some((mesh) => {
      const near = mesh.getBoundingInfo().boundingSphere;
      near.centerWorld.subtractToRef(eye, toIce);
      const away = toIce.length();
      if (distance + far.radiusWorld < away - near.radiusWorld) return false;
      const cos = Vector3.Dot(toIce, toMesh) / Math.max(1e-6, away * distance);
      return (
        Math.acos(Math.min(1, Math.max(-1, cos))) <=
        seen(near.radiusWorld * AROUND, away) + seen(far.radiusWorld, distance)
      );
    });
  };
  const gather = () => {
    const camera = scene.activeCamera!,
      planets: AbstractMesh[] = [];
    clear.length = behind.length = 0;
    for (const mesh of scene.meshes) {
      const sky = backdrops.has(mesh);
      if (
        !(sky || mesh.metadata?.role === "planet") ||
        !mesh.isEnabled() ||
        !mesh.isVisible ||
        !(mesh.layerMask & camera.layerMask)
      )
        continue;
      if (sky) behind.push(mesh);
      else if (mesh.material && ice.has(mesh.material)) clear.push(mesh);
      else planets.push(mesh);
    }
    for (const mesh of planets)
      if (isBehind(mesh, camera.globalPosition)) behind.push(mesh);
  };
  let drawn: unknown[] = [],
    places: number[] = [],
    frame = -Infinity;
  const point = new Vector3(),
    AXES = [Vector3.Right(), Vector3.Up(), Vector3.Forward()];
  /** Where the ice stands in the picture, in its points: its middle and three points of its skin. */
  const placesNow = () => {
    const camera = scene.activeCamera!,
      view = camera.getTransformationMatrix(),
      out: number[] = [];
    const add = () => {
      Vector3.TransformCoordinatesToRef(point, view, point);
      out.push((point.x * SIZE) / 2, (point.y * SIZE) / 2);
    };
    for (const mesh of clear) {
      const world = mesh.getWorldMatrix(),
        { center, radius } = mesh.getBoundingInfo().boundingSphere;
      Vector3.TransformCoordinatesToRef(center, world, point);
      add();
      for (const axis of AXES) {
        axis.scaleToRef(radius, point).addInPlace(center);
        Vector3.TransformCoordinatesToRef(point, world, point);
        add();
      }
    }
    return out;
  };
  /** What else the picture depends on; compared by identity and value. */
  const contentNow = () => {
    const out: unknown[] = [
      scene.environmentIntensity,
      fullIceCopyScenes.has(scene),
      ...behind,
    ];
    for (const light of scene.lights)
      if (light.isEnabled()) out.push(light, light.intensity);
    return out;
  };
  let strip: IceStrip | undefined,
    clipped = false;
  target.onClearObservable.add((engine) => {
    engine.clear(target.clearColor!, true, true, true);
    if (strip && !engine.snapshotRendering) {
      engine.enableScissor(strip.x, 0, strip.width, SIZE);
      clipped = true;
    }
  });
  target.onAfterRenderObservable.add(() => {
    if (clipped) scene.getEngine().disableScissor();
    clipped = false;
  });
  const shouldRender = target._shouldRender;
  target._shouldRender = function () {
    if (!scene.activeCamera || !shouldRender.call(this)) return false;
    gather();
    const places2 = placesNow(),
      content = contentNow(),
      now = scene.getFrameId();
    if (
      complete &&
      now - frame < AGAIN_FRAMES &&
      places2.length === places.length &&
      places2.every((v, i) => Math.abs(v - places[i]) < STILL_POINTS) &&
      content.length === drawn.length &&
      content.every((v, i) => Object.is(v, drawn[i]))
    )
      return false;
    const next = fullIceCopyScenes.has(scene)
      ? undefined
      : iceStrip(scene.activeCamera, clear);
    // Allow the first complete render, including all multisample pipelines.
    if (next === "offscreen" && complete) return false;
    strip = next === "offscreen" ? undefined : next;
    [places, drawn, frame, complete] = [places2, content, now, true];
    return true;
  };
  target.onBeforeBindObservable.add(() => {
    scene.clearColor.toLinearSpaceToRef(
      target.clearColor!,
      scene.getEngine().useExactSrgbConversions,
    );
    target.clearColor!.a = 0;
  });
  return { target, dispose: () => target.dispose() };
}
