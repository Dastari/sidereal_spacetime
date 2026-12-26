import { deviceQuality } from "./render-quality";
import { afterStudioPrefilter } from "./studio-prefilter";
import type { VoxelCrewMotion } from "./crew/voxel-crew-clips";
import { withSceneCoordinateContext } from "./scene-coordinate-context";
import { characterPresentationStatus } from "./character-preview-state";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CREW_OUTFITS, type CrewAppearance } from "./crew/appearance";
import { createVoxelCrewVisual } from "./crew/voxel-crew";
import { equipVoxelCrewItem } from "./crew/voxel-crew-kit";
import {
  createVoxelCrewOutfit,
  toneCrewEmissive,
} from "./crew/voxel-crew-outfit";
import { createHolographicDisc } from "./holographic-disc";

export type CharacterPreviewAppearance = Partial<CrewAppearance> & {
  /** Retired r008 equipment asset; ignored (the voxel crew shows `equipmentItem`). */
  equipmentAsset?: string;
  /** Voxel crew: the r001 item in hand (the inventory definition's crewItemId). */
  equipmentItem?: string;
};
export type CharacterPreviewStatus = "loading" | "ready" | "error" | "disposed";

const IDLE_FRAME_INTERVAL_S = 1 / 30;

/** Caller-owned, lazily created portrait. No private RAF or input listeners:
 * render() immediately precedes Canvas2D.drawImage() in the visible HUD pass.
 * ready always settles; inspect status/error rather than catching a rejection. */
/** From the joint at the neck to the middle of a face, metres. */
const HEAD_MIDDLE_M = 0.17;
export function createCharacterPreview(
  options: {
    width?: number;
    height?: number;
    /** Fill the equipment sheet while leaving room for helmets and the foot disc. */
    loadout?: boolean;
    /** Wake an otherwise static/reduced-motion HUD after asynchronous work. */
    onInvalidate?: () => void;
  } = {},
) {
  return withSceneCoordinateContext(undefined, () =>
    buildCharacterPreview(options),
  );
}

function buildCharacterPreview(
  options: NonNullable<Parameters<typeof createCharacterPreview>[0]>,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 560;
  let disposed = false,
    dirty = true;
  let status: CharacterPreviewStatus = "loading";
  let error: string | undefined;
  function invalidate() {
    if (disposed) return;
    dirty = true;
    options.onInvalidate?.();
  }
  const engine = new Engine(canvas, true, {
    alpha: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    stencil: false,
    powerPreference: "low-power",
    loseContextOnDispose: true,
    // Matrix precision is process-wide, even though this portrait has its own engine.
    useHighPrecisionMatrix: true,
  });
  engine.setHardwareScalingLevel(1);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.skipPointerMovePicking =
    scene.skipPointerDownPicking =
    scene.skipPointerUpPicking =
      true;
  // Babylon retains the source cube until its async prefilter completes.
  // Closing the portrait can precede this callback even after crew.ready.
  let environmentPending = true;
  function settleEnvironment() {
    environmentPending = false;
    if (disposed) release();
    else invalidate();
  }
  const environment = new HDRCubeTexture(
    "/assets/materials/frontier-workshop.hdr",
    scene,
    64,
    false,
    true,
    false,
    true,
    settleEnvironment,
    (message) => {
      if (disposed) return settleEnvironment();
      // The key/fill lights remain a usable portrait if environment loading
      // fails. Remove the failed texture so readiness can settle normally.
      scene.environmentTexture = null;
      environment.dispose();
      error = `Portrait environment unavailable: ${message ?? "texture load failed"}`;
      settleEnvironment();
    },
  );
  scene.environmentTexture = environment;
  scene.environmentIntensity = 0.35;
  const camera = new ArcRotateCamera(
    "portrait-camera",
    -Math.PI / 2 + 0.19,
    1.31,
    5,
    new Vector3(0, 0.84, 0),
    scene,
  );
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.minZ = 0.01;
  camera.maxZ = 20;
  const key = new DirectionalLight(
    "portrait-soft-key",
    new Vector3(0.4, -0.7, 0.75),
    scene,
  );
  key.diffuse = new Color3(0.84, 0.91, 1);
  key.intensity = 2.8;
  const fill = new HemisphericLight("portrait-fill", Vector3.Up(), scene);
  fill.diffuse = new Color3(0.6, 0.77, 1);
  fill.groundColor = new Color3(0.025, 0.07, 0.13);
  fill.intensity = 0.58;
  // A grazing light separates dark hair and pack edges from the navy
  // canvas. It belongs only to the portrait scene and casts no shadows.
  const rim = new DirectionalLight(
    "portrait-rim",
    new Vector3(-0.83, -0.34, -0.72),
    scene,
  );
  rim.diffuse = new Color3(0.24, 0.53, 1);
  rim.specular = new Color3(0.54, 0.79, 1);
  rim.intensity = 2.35;
  const quality = deviceQuality();
  const disc = createHolographicDisc(scene, {
    radius: 0.64,
    reflections: quality.reflections,
    bloom: quality.glow,
  });
  const placement = new TransformNode("portrait-display-pivot", scene);
  placement.rotation.y = 0.38;
  let previewMotion: Partial<VoxelCrewMotion> | undefined;
  let crew: Awaited<ReturnType<typeof createVoxelCrewVisual>> | undefined;
  let outfit: ReturnType<typeof createVoxelCrewOutfit> | undefined;
  let gear: Awaited<ReturnType<typeof equipVoxelCrewItem>> | undefined;
  let released = false,
    pending = 0,
    gearRevision = 0;
  let preset = "engineer",
    appearance: CharacterPreviewAppearance = {},
    appearanceJson = "{}";
  let selectedEquipment: string | undefined;
  let frameReady = false,
    equipmentFailed = false;
  let previousFrame = -Infinity,
    previousReducedMotion: boolean | undefined;
  let aspect = 360 / 560,
    closeUp = false,
    talking = false,
    baseHalfHeight = 1.4,
    framedWidth = 0,
    framedHeight = 0,
    framingDirty = true;

  function release() {
    if (!disposed || released || pending || environmentPending) return;
    released = true;
    gear?.dispose();
    outfit?.dispose();
    crew?.dispose();
    disc.dispose();
    afterStudioPrefilter(scene, () =>
      withSceneCoordinateContext(scene, () => {
        scene.dispose();
        engine.dispose();
      }),
    );
  }
  function subjects() {
    disc.setSubjects(placement.getChildMeshes());
  }
  function applyVoxelOutfit(next: CrewAppearance) {
    outfit?.apply(next);
  }
  function applyAppearance() {
    if (!crew || disposed) return;
    frameReady = false;
    const outfit = (
      preset in CREW_OUTFITS || preset === "crew" || preset === "explorer"
        ? preset
        : "engineer"
    ) as CrewAppearance["outfit"];
    const {
      equipmentAsset: _asset,
      equipmentItem,
      ...customization
    } = appearance;
    crew.customize({ outfit, ...customization });
    applyVoxelOutfit({ outfit, ...customization });
    dirty = true;
    subjects();
    const asset = equipmentItem;
    if (asset === selectedEquipment) return;
    selectedEquipment = asset;
    equipmentFailed = false;
    const revision = ++gearRevision;
    if (gear) framingDirty = true;
    gear?.dispose();
    gear = undefined;
    if (!asset) {
      subjects();
      return;
    }
    pending++;
    equipVoxelCrewItem(
      scene,
      crew,
      asset,
      () => !disposed && revision === gearRevision,
    )
      .then((loaded) => {
        if (disposed || revision !== gearRevision) {
          loaded.dispose();
          return;
        }
        gear = loaded;
        framingDirty = true;
        toneCrewEmissive(placement.getChildMeshes());
        subjects();
        invalidate();
      })
      .catch((reason) => {
        if (!disposed && revision === gearRevision) {
          // A held-item failure does not blank the successfully loaded character.
          equipmentFailed = true;
          error = `Held item preview unavailable: ${String(reason)}`;
          invalidate();
        }
      })
      .finally(() => {
        pending--;
        release();
        if (pending === 0 && !disposed) invalidate();
      });
  }

  function resize(width: number, height: number) {
    if (disposed || !Number.isFinite(width) || !Number.isFinite(height)) return;
    const scale = Math.min(1, 640 / Math.max(width, height));
    const w = Math.max(64, Math.round(width * scale)),
      h = Math.max(64, Math.round(height * scale));
    const sizeChanged = canvas.width !== w || canvas.height !== h;
    if (
      !sizeChanged &&
      framedWidth === w &&
      framedHeight === h &&
      !framingDirty
    )
      return;
    if (sizeChanged) {
      engine.setSize(w, h, true);
      dirty = true;
    }
    framedWidth = w;
    framedHeight = h;
    aspect = w / h;
    baseHalfHeight = Math.max(options.loadout ? 1.21 : 1.26, 0.68 / aspect);
    frameEquipment();
    framingDirty = false;
  }
  function frameEquipment() {
    let halfHeight = talking
      ? Math.max(0.35, 0.3 / aspect)
      : closeUp
        ? Math.max(0.57, 0.67 / aspect)
        : baseHalfHeight;
    if (gear && !closeUp) {
      const view = camera.getViewMatrix();
      for (const mesh of gear.root.getChildMeshes()) {
        if (!mesh.isEnabled() || !mesh.getTotalVertices()) continue;
        mesh.computeWorldMatrix(true);
        for (const corner of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
          const point = Vector3.TransformCoordinates(corner, view);
          halfHeight = Math.max(
            halfHeight,
            (Math.abs(point.x) + 0.045) / aspect,
            Math.abs(point.y) + 0.045,
          );
        }
      }
    }
    const changed = Math.abs((camera.orthoTop ?? 0) - halfHeight) > 0.0001;
    camera.orthoTop = halfHeight;
    camera.orthoBottom = -halfHeight;
    camera.orthoLeft = -halfHeight * aspect;
    camera.orthoRight = halfHeight * aspect;
    return changed;
  }
  resize(options.width ?? 360, options.height ?? 560);

  pending++;
  const ready = (async () => {
    try {
      // Babylon parsing is allowed to settle before the owned WebGL context is released.
      const loaded = await createVoxelCrewVisual(scene, placement);
      if (disposed) {
        loaded.dispose();
        return;
      }
      crew = loaded;
      outfit = createVoxelCrewOutfit(scene, loaded, {
        onChange: () => {
          if (disposed) return;
          dirty = true;
          subjects();
          invalidate();
        },
        onFrame: () => {
          dirty = true;
          invalidate();
        },
      });
      applyAppearance();
      status = "ready";
      invalidate();
    } catch (reason) {
      if (!disposed) {
        status = "error";
        error = String(reason);
        invalidate();
      }
    } finally {
      pending--;
      release();
    }
  })();

  return {
    canvas,
    ready,
    get status() {
      return status;
    },
    get presentationStatus() {
      return characterPresentationStatus({
        status,
        frameReady,
        pending,
        equipmentRequested: !!selectedEquipment,
        equipmentReady: !!gear,
        equipmentFailed,
      });
    },
    get error() {
      return error;
    },
    /** Continue caller-owned visible invalidation until shader/bloom readiness
     * settles. Network readiness wakes the caller through onInvalidate. */
    get needsRender() {
      return !disposed && status === "ready" && dirty;
    },
    /** Remaining ms until the next 30 Hz idle frame (0 when dirty/due, undefined when not ready). */
    nextRenderDelayMs(timeSeconds: number) {
      if (disposed || status !== "ready") return undefined;
      if (dirty || previousFrame === -Infinity) return 0;
      const t = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
      const remaining = IDLE_FRAME_INTERVAL_S - (t - previousFrame);
      return remaining <= 0 ? 0 : Math.max(1, Math.ceil(remaining * 1000));
    },
    setAppearance(nextPreset: string, next: CharacterPreviewAppearance = {}) {
      if (disposed) return;
      const nextJson = JSON.stringify(next);
      if (preset === nextPreset && appearanceJson === nextJson) return;
      preset = nextPreset;
      appearance = { ...next };
      appearanceJson = nextJson;
      applyAppearance();
    },
    setMotion(motion?: Partial<VoxelCrewMotion>) {
      previewMotion = motion;
      dirty = true;
    },
    focusFace(enabled: boolean) {
      if (disposed || closeUp === enabled) return;
      closeUp = enabled;
      camera.target.y = enabled ? 1.32 : 0.84;
      camera.beta = enabled ? 1.49 : 1.31;
      frameEquipment();
      dirty = true;
    },
    /** The face of the loaded body, for somebody who talks. */
    get face() {
      return disposed ? undefined : crew?.face;
    },
    /** Head and shoulders only, for the window of a talk (#879). */
    focusTalk() {
      if (disposed || talking) return;
      talking = closeUp = true;
      // From a little below, so that a fringe does not cover the eyes.
      camera.beta = 1.62;
      frameEquipment();
      dirty = true;
    },
    setRotation(radians: number) {
      if (disposed || !Number.isFinite(radians)) return;
      const next = radians % (Math.PI * 2);
      if (placement.rotation.y === next) return;
      placement.rotation.y = next;
      dirty = true;
      if (gear) framingDirty = true;
    },
    rotate(delta: number) {
      if (disposed || !Number.isFinite(delta) || delta === 0) return;
      placement.rotation.y = (placement.rotation.y + delta) % (Math.PI * 2);
      dirty = true;
      if (gear) framingDirty = true;
    },
    resize,
    render(timeSeconds: number, reducedMotion = false) {
      if (disposed || status !== "ready") return false;
      const t = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
      if (previousReducedMotion !== reducedMotion) dirty = true;
      // Includes a hard cap for callers drawing the surrounding UI at 60+ Hz.
      if (
        !dirty &&
        (reducedMotion || t - previousFrame < IDLE_FRAME_INTERVAL_S)
      )
        return false;
      disc.update(t, reducedMotion);
      crew?.update({
        moving: false,
        seated: false,
        combat: !!gear,
        ...previewMotion,
        reducedMotion,
      });
      withSceneCoordinateContext(scene, () => {
        engine.beginFrame();
        if (framingDirty || gear) {
          frameEquipment();
          framingDirty = false;
        }
        if (talking && crew) {
          // The head stays in the middle, however the body stands.
          const at = crew.joints.get("head")!.getAbsolutePosition();
          camera.target.set(at.x, at.y + HEAD_MIDDLE_M, at.z);
        }
        scene.render();
        // A freshly loaded/rotated hand item acquires its final socket transform
        // during animation evaluation. Fit once more so side-on rifles never
        // clip the portrait, including the final static reduced-motion frame.
        if (gear && frameEquipment()) scene.render();
        engine.endFrame();
      });
      previousFrame = t;
      previousReducedMotion = reducedMotion;
      // A first visible frame can arrive before HDR/GLB shader compilation.
      // Keep rendering until ready, including when reduced motion is enabled.
      dirty =
        !scene.isReady() ||
        scene.effectLayers.some((layer) => !layer.isLayerReady());
      frameReady = !dirty;
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      status = "disposed";
      gearRevision++;
      outfit?.dispose();
      outfit = undefined;
      release();
    },
  };
}
