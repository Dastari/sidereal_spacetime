import { createEntryBeam, ENTRY_BEAM_MS, prepareEntryBeam } from "./entry-beam";
import { deviceQuality, limitedScale } from "./render-quality";
import type { RenderQuality } from "./quality-presets";
import { measureHangar } from "./quality-measurement";
import { installBabylonDownloads } from "./babylon-downloads";
import { ROOM_LIGHT_URL } from "./environment/room-light";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { disablePrePassOnTarget } from "./prepass-target";
import { MirrorTexture } from "@babylonjs/core/Materials/Textures/mirrorTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { gradeCrew } from "./crew/crew-colour";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { CREW_OUTFITS, type CrewAppearance } from "./crew/appearance";
import { createVoxelCrewVisual } from "./crew/voxel-crew";
import { equipVoxelCrewItem } from "./crew/voxel-crew-kit";
import {
  createVoxelCrewOutfit,
  toneCrewEmissive,
} from "./crew/voxel-crew-outfit";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { CharacterPreviewAppearance } from "./character-preview";
import { releaseStage } from "./entry-release";
import { afterStudioPrefilter } from "./studio-prefilter";
import { withSceneCoordinateContext } from "./scene-coordinate-context";
import {
  HANGAR_PLATE,
  PLATFORM,
  plateProjection,
  stagePauseMs,
  type StageLayout,
} from "./character-stage-layout";
import { dissolveMaterials } from "./character-stage-dissolve";
import { isHair, lightStageHair } from "./character-stage-hair";
import { createStageSet, type StagePlatform } from "./character-stage-set";

export type StageCharacter = {
  id: string;
  /** Base outfit, as for the portrait preview. */
  preset: string;
  appearance: CharacterPreviewAppearance;
};
export type StageStatus = "loading" | "ready" | "error" | "disposed";
export type StageOptions = {
  layout: StageLayout;
  /** Something visible changed outside a paint: loading, failure or a portrait. */
  onInvalidate?: () => void;
  reducedMotion?: () => boolean;
  /** Lower the resolution when frames are slow. Off for fixed captures. */
  adaptive?: boolean;
  /** Upper limit for drawn pixels. */
  maxPixels?: number;
  measure?: Storage;
  /** Optional target canvas (e.g. OffscreenCanvas inside a worker). */
  canvas?: HTMLCanvasElement | OffscreenCanvas;
  /** Override pointer-coarseness detection when running inside a worker. */
  coarse?: boolean;
  /** Override CSS size and pixel ratio when canvas has no DOM layout box. */
  clientSize?: () => { w: number; h: number; dpr: number };
  /** Override document visibility check when running inside a worker. */
  hidden?: () => boolean;
  /** Override saved render quality when running inside a worker without localStorage. */
  quality?: Readonly<RenderQuality>;
  /** Receive raw portrait RGBA pixels instead of painting a DOM canvas. */
  onPortraitPixels?: (
    id: string,
    width: number,
    height: number,
    pixels: Uint8Array,
  ) => void;
  /** Called after engine and scene disposal finishes. */
  onReleased?: () => void;
  /** Called after a frame completes with the cumulative drawn frame count. */
  onFrame?: (frames: number) => void;
};

const PORTRAIT = 176;
const DESKTOP_PIXELS = 3_700_000,
  TOUCH_PIXELS = 1_300_000;

/** The character screen: one transparent 3D scene for the platforms and every
 * character in it. The layout is shared with the interface that draws over it. */
export function createCharacterStage(options: StageOptions) {
  return withSceneCoordinateContext(undefined, () => build(options));
}
export type CharacterStage = ReturnType<typeof createCharacterStage>;

function build({
  layout,
  onInvalidate,
  reducedMotion = () => false,
  adaptive = true,
  maxPixels,
  measure,
  canvas: givenCanvas,
  coarse: givenCoarse,
  clientSize,
  hidden,
  quality: givenQuality,
  onPortraitPixels,
  onReleased,
  onFrame,
}: StageOptions) {
  const canvas = givenCanvas ?? document.createElement("canvas");
  const coarse =
    givenCoarse ??
    (typeof matchMedia === "function" &&
      matchMedia("(pointer: coarse)").matches);
  const pixelLimit = maxPixels ?? (coarse ? TOUCH_PIXELS : DESKTOP_PIXELS);
  let disposed = false,
    released = false,
    dirty = true,
    pending = 0,
    subjectsDirty = true,
    sceneSettled = false,
    mirrorDirty = true,
    lastGlowEnabled = true,
    lastReflectionsEnabled = true,
    lost = false;
  let departure: ReturnType<typeof createEntryBeam> | undefined;
  let departingId: string | undefined;
  let departStartedAt = 0;
  let error: string | undefined;
  const invalidate = () => {
    if (disposed) return;
    dirty = true;
    onInvalidate?.();
  };
  const invalidateReadiness = () => {
    sceneSettled = false;
    mirrorDirty = true;
  };

  const engine = new Engine(canvas, true, {
    alpha: true,
    stencil: false,
    powerPreference: "high-performance",
    loseContextOnDispose: false,
    // Matrix precision is process-wide, even though this screen has its own engine.
    useHighPrecisionMatrix: true,
  });
  let movingInWorld: (() => boolean) | undefined;
  engine.onContextLostObservable.add(() => {
    lost = true;
    invalidate();
  });
  engine.onContextRestoredObservable.add(() => {
    lost = false;
    invalidateReadiness();
    invalidate();
  });
  installBabylonDownloads();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  dissolveMaterials(scene);
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.skipPointerMovePicking =
    scene.skipPointerDownPicking =
    scene.skipPointerUpPicking =
      true;

  const camera = new FreeCamera(
    "stage-camera",
    new Vector3(0, HANGAR_PLATE.eyeHeight, 0),
    scene,
  );
  camera.setTarget(new Vector3(0, HANGAR_PLATE.eyeHeight, -1));
  camera.minZ = 0.2;
  camera.maxZ = 60;
  const portraitCamera = new FreeCamera(
    "stage-portrait",
    new Vector3(0, 1.5, 0),
    scene,
  );
  portraitCamera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  portraitCamera.minZ = 0.05;
  portraitCamera.maxZ = 4;
  portraitCamera.orthoLeft = portraitCamera.orthoBottom = -0.42;
  portraitCamera.orthoRight = portraitCamera.orthoTop = 0.42;
  scene.activeCamera = camera;

  // Babylon keeps the source cube until its asynchronous prefilter has finished, so
  // leaving the screen can precede this callback.
  let environmentPending = true;
  const settleEnvironment = () => {
    environmentPending = false;
    if (disposed) release();
    else {
      invalidateReadiness();
      invalidate();
    }
  };
  const environment = new HDRCubeTexture(
    ROOM_LIGHT_URL,
    scene,
    64,
    false,
    true,
    false,
    true,
    settleEnvironment,
    () => {
      if (!disposed) {
        // The lights below still show the characters.
        scene.environmentTexture = null;
        environment.dispose();
      }
      settleEnvironment();
    },
  );
  scene.environmentTexture = environment;
  scene.environmentIntensity = 0.4;
  // Keep bright cloth distinct from the cyan projections.
  gradeCrew(scene.imageProcessingConfiguration);

  // Blue rim and cool fill pick out the silhouette against the grid.
  const ambient = new HemisphericLight("stage-ambient", Vector3.Up(), scene);
  ambient.diffuse = new Color3(0.78, 0.7, 1);
  // Not a deep blue: white hair and chins would look open to the background from below.
  ambient.groundColor = new Color3(0.2, 0.27, 0.42);
  ambient.intensity = 0.5;
  const key = new DirectionalLight(
    "stage-key",
    new Vector3(0.5, -0.72, -0.6).normalize(),
    scene,
  );
  // The crew's white cloth is authored slightly pink: this cancels it.
  key.diffuse = new Color3(0.98, 1, 0.8);
  key.intensity = 3.1;
  key.position = new Vector3(-2, 5, 0);
  const rim = new DirectionalLight(
    "stage-rim",
    new Vector3(-0.9, -0.28, 0.2).normalize(),
    scene,
  );
  rim.diffuse = new Color3(0.45, 0.38, 1);
  rim.specular = new Color3(0.56, 0.66, 1);
  rim.intensity = 4.5;
  const amber = new DirectionalLight(
    "stage-amber",
    new Vector3(0.9, -0.06, -0.1).normalize(),
    scene,
  );
  // Warm, but no orange: it casts no shadow and painted single plates of a dark suit brown.
  amber.diffuse = new Color3(1, 0.82, 0.66);
  amber.intensity = 1.7;
  const shadows = new ShadowGenerator(1024, key);
  shadows.usePercentageCloserFiltering = true;
  shadows.bias = 0.004;
  shadows.normalBias = 0.012;
  shadows.setDarkness(0.5);

  const mirror = disablePrePassOnTarget(
    new MirrorTexture(
      "stage-floor-reflection",
      { width: 320, height: 180 },
      scene,
      false,
    ),
  );
  mirror.mirrorPlane = new Plane(0, -1, 0, 0);
  mirror.clearColor = new Color4(0, 0, 0, 0);
  mirror.renderParticles = false;
  mirror.renderList = [];
  mirror.wrapU = mirror.wrapV = Texture.CLAMP_ADDRESSMODE;
  mirror.activeCamera = camera;
  mirror.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYTWOFRAMES;
  scene.customRenderTargets.push(mirror);
  const set = createStageSet(scene, mirror);
  void prepareEntryBeam(scene);
  const glow = new GlowLayer("stage-glow", scene, {
    mainTextureRatio: 0.5,
    blurKernelSize: 30,
    camera,
  });
  glow.intensity = 0.8;
  // White-hot strips, deep blue spill.
  glow.customEmissiveColorSelector = (_mesh, _sub, material, result) => {
    const { b } = (material as StandardMaterial).emissiveColor;
    result.set(0.02 * b, 0.32 * b, 0.95 * b, 1);
  };

  const portraits = disablePrePassOnTarget(
    new RenderTargetTexture("stage-portrait", PORTRAIT, scene, {
      generateMipMaps: false,
    }),
  );
  portraits.samples = 4;
  portraits.clearColor = new Color4(0, 0, 0, 0);
  portraits.activeCamera = portraitCamera;
  portraits.renderList = [];

  const platforms: StagePlatform[] = [];
  const actors = new Map<string, Actor>();
  type Actor = ReturnType<typeof createActor>;

  function createActor(id: string) {
    const root = new TransformNode("stage-character-" + id, scene);
    // Keep non-uniform scaling permanently above Babylon's 1e-6 threshold so
    // character PBR, shadow, and mirror shaders compile once on load rather
    // than recompiling mid-beam when entryPose stretches the body.
    root.scaling.set(1, 1, 1.00002);
    let crew: Awaited<ReturnType<typeof createVoxelCrewVisual>> | undefined;
    let outfit: ReturnType<typeof createVoxelCrewOutfit> | undefined;
    let gear: Awaited<ReturnType<typeof equipVoxelCrewItem>> | undefined;
    let wanted: StageCharacter = { id, preset: "crew", appearance: {} },
      wantedKey = "";
    let status: "loading" | "ready" | "error" = "loading";
    let problem: string | undefined;
    let gone = false,
      heldItem: string | undefined,
      heldRevision = 0,
      loadRevision = 0;
    let portrait: HTMLCanvasElement | undefined;
    let portraitDue = true,
      shown = 1;
    // Nobody appears before their first hair, face and clothes have arrived.
    let dressed = false;

    const changed = () => {
      if (gone) return;
      subjectsDirty = true;
      portraitDue = true;
      invalidateReadiness();
      invalidate();
    };
    function apply() {
      if (!crew || gone) return;
      const {
        equipmentAsset: _asset,
        equipmentItem,
        ...customization
      } = wanted.appearance;
      const preset = (
        wanted.preset in CREW_OUTFITS ||
        wanted.preset === "crew" ||
        wanted.preset === "explorer"
          ? wanted.preset
          : "engineer"
      ) as CrewAppearance["outfit"];
      const look = { outfit: preset, ...customization };
      crew.customize(look);
      outfit?.apply(look);
      changed();
      if (equipmentItem === heldItem) return;
      heldItem = equipmentItem;
      const revision = ++heldRevision;
      gear?.dispose();
      gear = undefined;
      if (!equipmentItem) return;
      pending++;
      equipVoxelCrewItem(
        scene,
        crew,
        equipmentItem,
        () => !gone && revision === heldRevision,
      )
        .then((loaded) => {
          if (gone || revision !== heldRevision) return loaded.dispose();
          gear = loaded;
          toneCrewEmissive(root.getChildMeshes());
          changed();
        })
        // The character stays on screen without the item.
        .catch(() => changed())
        .finally(() => {
          pending--;
          release();
        });
    }
    async function load() {
      const revision = ++loadRevision;
      status = "loading";
      problem = undefined;
      pending++;
      try {
        const loaded = await createVoxelCrewVisual(scene, root, undefined, {
          shared: true,
        });
        if (gone || revision !== loadRevision) return loaded.dispose();
        crew = loaded;
        outfit = createVoxelCrewOutfit(scene, loaded, {
          onChange: changed,
          onFrame: invalidate,
        });
        apply();
        status = "ready";
        changed();
      } catch (reason) {
        if (gone || revision !== loadRevision) return;
        status = "error";
        problem = String(reason);
        invalidate();
      } finally {
        pending--;
        release();
      }
    }
    void load();
    return {
      root,
      get status() {
        return status === "ready" && !dressed ? "loading" : status;
      },
      get problem() {
        return problem;
      },
      get portrait() {
        return portrait;
      },
      get waiting() {
        return status !== "error" && !dressed;
      },
      get portraitDue() {
        return portraitDue && dressed && shown > 0.5;
      },
      set(next: StageCharacter) {
        const key = JSON.stringify([next.preset, next.appearance]);
        if (key === wantedKey) return;
        wantedKey = key;
        wanted = next;
        apply();
      },
      retry() {
        if (status === "error") void load();
      },
      animate(reduced: boolean) {
        crew?.update({
          moving: false,
          seated: false,
          // Weapons rest in the authored carry instead of pointing at the viewer.
          combat: false,
          reducedMotion: reduced,
        });
      },
      place(x: number, z: number, yaw: number, visible: number) {
        root.position.set(x, PLATFORM.height, z);
        // Crew models face away from the viewer's side of the stage.
        root.rotation.y = Math.PI + yaw;
        if (!dressed && status === "ready" && !outfit?.pending) {
          dressed = true;
          changed();
        }
        const enabled = dressed && visible > 0.01;
        if (root.isEnabled() !== enabled) root.setEnabled(enabled);
        if (visible !== shown) {
          shown = visible;
          for (const mesh of root.getChildMeshes()) mesh.visibility = visible;
        }
      },
      /** Head and shoulders, rendered once per look for the crew list. */
      capture() {
        portraitDue = false;
        const head = root.position;
        const facing = root.rotation.y + Math.PI - 0.32;
        portraitCamera.position.set(
          head.x + Math.sin(facing) * 1.6,
          head.y + 1.5,
          head.z + Math.cos(facing) * 1.6,
        );
        portraitCamera.setTarget(new Vector3(head.x, head.y + 1.43, head.z));
        const held = new Set<AbstractMesh>(gear?.root.getChildMeshes());
        portraits.renderList = root
          .getChildMeshes()
          .filter((mesh) => !held.has(mesh));
        // Faces have to be recognisable at thumbnail size, without the stage's mood.
        const mood = [ambient.intensity, rim.intensity];
        const ground = ambient.groundColor;
        ambient.intensity = 2;
        ambient.groundColor = new Color3(0.8, 0.72, 0.78);
        rim.intensity = 2;
        portraits.render();
        [ambient.intensity, rim.intensity] = mood;
        ambient.groundColor = ground;
        pending++;
        void Promise.resolve(portraits.readPixels())
          .then((data) => {
            if (!data || gone || disposed) return;
            const source = new Uint8Array(
              data.buffer,
              data.byteOffset,
              data.byteLength,
            );
            if (onPortraitPixels) {
              const copy = new Uint8Array(source.byteLength);
              copy.set(source);
              onPortraitPixels(id, PORTRAIT, PORTRAIT, copy);
              return;
            }
            const target = document.createElement("canvas");
            target.width = target.height = PORTRAIT;
            const c = target.getContext("2d");
            if (!c) return;
            const image = c.createImageData(PORTRAIT, PORTRAIT);
            const row = PORTRAIT * 4;
            for (let y = 0; y < PORTRAIT; y++)
              image.data.set(
                source.subarray((PORTRAIT - 1 - y) * row, (PORTRAIT - y) * row),
                y * row,
              );
            c.putImageData(image, 0, 0);
            portrait = target;
            onInvalidate?.();
          })
          .catch(() => {})
          .finally(() => {
            pending--;
            release();
          });
      },
      dispose() {
        if (gone) return;
        gone = true;
        heldRevision++;
        loadRevision++;
        gear?.dispose();
        outfit?.dispose();
        crew?.dispose();
        root.dispose();
        subjectsDirty = true;
        invalidateReadiness();
      },
    };
  }

  function release() {
    if (!disposed || released || pending || environmentPending) return;
    released = true;
    afterStudioPrefilter(scene, () =>
      releaseStage(
        engine._gl,
        () => withSceneCoordinateContext(scene, () => scene.dispose()),
        () => {
          withSceneCoordinateContext(undefined, () => engine.dispose());
          onReleased?.();
        },
        movingInWorld,
      ),
    );
  }
  function listSubjects(reflections: boolean) {
    subjectsDirty = false;
    const bodies: AbstractMesh[] = [];
    for (const actor of actors.values())
      for (const mesh of actor.root.getChildMeshes()) bodies.push(mesh);
    // Keep the single instanced disc body alongside the glowing ring so the
    // opaque deck still occludes the rear arc of the ring in the reflection.
    const metal = platforms.flatMap((p) => [...p.parts, p.light]);
    const map = shadows.getShadowMap();
    if (map) {
      // The fringe stands right before the forehead: its shadow is a hard blotch there.
      map.renderList = bodies.filter((mesh) => !isHair(mesh.material));
      map.resetRefreshCounter();
    }
    for (const mesh of bodies) {
      mesh.receiveShadows = true;
      lightStageHair(mesh.material);
    }
    mirror.renderList = reflections ? [...bodies, ...metal] : [];
    mirrorDirty = true;
  }

  const probe = measureHangar(engine, measure, coarse);
  const defaults = givenQuality ?? deviceQuality();
  const measuring = () =>
    probe?.active && !busy && !lost && !departure && !pending && !layout.moving;
  let quality = 1,
    slowFrames = 0,
    lastFrame = 0,
    frames = 0,
    appliedRevision = -1,
    projectionRevision = -1,
    wasMoving = false;
  const staged = new Set<string>();
  let raf = 0,
    lastTurn = 0,
    busy = false,
    running = false;
  function fit() {
    const measured = clientSize?.();
    const w = Math.max(
        1,
        measured?.w ||
          ("clientWidth" in canvas ? canvas.clientWidth : 0) ||
          layout.viewport.w,
      ),
      h = Math.max(
        1,
        measured?.h ||
          ("clientHeight" in canvas ? canvas.clientHeight : 0) ||
          layout.viewport.h,
      );
    const native = measured?.dpr || globalThis.devicePixelRatio || 1;
    const ratio = measuring()
      ? Math.min(
          native *
            limitedScale(
              probe!.preset.renderScale,
              w * native,
              h * native,
              engine.getCaps().maxTextureSize,
            ),
          Math.sqrt(12e6 / (w * h)),
        )
      : Math.min(native, 2, Math.sqrt(pixelLimit / (w * h))) * quality;
    const pw = Math.round(w * ratio),
      ph = Math.round(h * ratio);
    if (canvas.width === pw && canvas.height === ph) return;
    engine.setSize(pw, ph, true);
    dirty = true;
    mirrorDirty = true;
  }
  function frame(now: number) {
    if (disposed || lost) return false;
    const reduced = reducedMotion();
    const moving = layout.step(now, reduced);
    fit();
    // The first picture after a move is still a step of it: everybody has arrived.
    const layoutChanged =
      appliedRevision !== layout.revision || moving || wasMoving;
    wasMoving = moving;
    if (layoutChanged) {
      dirty = true;
      mirrorDirty = true;
    }
    // Leave the final pad image on the canvas once the departure beam finishes
    // so the worker frees CPU/GPU immediately while the world finishes loading.
    // Layout, a resize or cancelling the trip can still repaint at once.
    const hold = !!departure?.departed;
    if (!measuring() && (reduced || hold) && !dirty && !moving) return false;
    appliedRevision = layout.revision;
    const { viewport, view, spots } = layout;
    if (projectionRevision !== layout.revision) {
      projectionRevision = layout.revision;
      camera.freezeProjectionMatrix(
        Matrix.FromArray(plateProjection(view, viewport.w, viewport.h)),
      );
    }
    while (platforms.length < spots.length) {
      const platform = set.createPlatform();
      glow.addIncludedOnlyMesh(platform.light);
      platforms.push(platform);
      subjectsDirty = true;
      invalidateReadiness();
    }
    const settings = measuring() ? probe!.preset : defaults;
    if (settings.glow !== lastGlowEnabled) {
      lastGlowEnabled = settings.glow;
      invalidateReadiness();
    }
    glow.isEnabled = settings.glow;
    if (settings.reflections !== lastReflectionsEnabled) {
      lastReflectionsEnabled = settings.reflections;
      subjectsDirty = true;
      invalidateReadiness();
    }
    const mirrorIndex = scene.customRenderTargets.indexOf(mirror);
    if (settings.reflections && mirrorIndex < 0)
      scene.customRenderTargets.push(mirror);
    if (!settings.reflections && mirrorIndex >= 0)
      scene.customRenderTargets.splice(mirrorIndex, 1);
    const wantedMirrorRate = !settings.reflections
      ? RenderTargetTexture.REFRESHRATE_RENDER_ONCE
      : reduced && !moving && !departure
        ? RenderTargetTexture.REFRESHRATE_RENDER_ONCE
        : RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYTWOFRAMES;
    if (mirror.refreshRate !== wantedMirrorRate) {
      mirror.refreshRate = wantedMirrorRate;
      if (settings.reflections) mirrorDirty = true;
    }
    const shadowMap = shadows.getShadowMap();
    if (shadowMap) {
      const wantedShadowRate =
        moving || departure
          ? RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME
          : reduced
            ? RenderTargetTexture.REFRESHRATE_RENDER_ONCE
            : RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYTWOFRAMES;
      if (shadowMap.refreshRate !== wantedShadowRate) {
        shadowMap.refreshRate = wantedShadowRate;
        shadowMap.resetRefreshCounter();
      }
    }
    staged.clear();
    platforms.forEach((platform, i) => {
      const spot = spots[i];
      if (!spot || (!spot.id && !spots.some((s) => s.id) && busy))
        return platform.set(0, 0, 0);
      platform.root.position.set(spot.x, 0, spot.z);
      platform.reflect(settings.reflections);
      platform.set(
        spot.focus,
        spot.id ? 1 : 0,
        spot.shown,
        reduced ? 0 : now / 1000,
      );
      const actor = spot.id ? actors.get(spot.id) : undefined;
      if (!spot.id || !actor) return;
      staged.add(spot.id);
      actor.place(
        spot.x,
        spot.z,
        spot.yaw + layout.turnOf(spot.id),
        spot.shown * spot.body,
      );
    });
    for (const [id, actor] of actors)
      if (!staged.has(id)) actor.place(0, 4, 0, 0);
    if (subjectsDirty) listSubjects(settings.reflections);
    if (settings.reflections && (mirrorDirty || !sceneSettled)) {
      mirror.resetRefreshCounter();
      mirrorDirty = false;
    }
    for (const [id, actor] of actors)
      if (!departure || id === departingId) actor.animate(reduced);
    withSceneCoordinateContext(scene, () => {
      engine.beginFrame();
      if (departure) {
        if (!departure.draw(now, () => scene.render(), departStartedAt)) {
          departure = undefined;
          departingId = undefined;
          invalidateReadiness();
        }
      } else scene.render();
      if (!sceneSettled) sceneSettled = scene.isReady();
      const settled = sceneSettled;
      let anyWaiting = false;
      for (const actor of actors.values())
        if (actor.waiting) {
          anyWaiting = true;
          break;
        }
      dirty = !settled || moving || anyWaiting;
      if (settled && !moving && !busy && !departure) {
        let due: Actor | undefined;
        for (const actor of actors.values())
          if (actor.portraitDue) {
            due = actor;
            break;
          }
        if (due) {
          due.capture();
          dirty = true;
        }
      }
      engine.endFrame();
    });
    frames++;
    onFrame?.(frames);
    return true;
  }
  function loop(now: number) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (
      hidden ? hidden() : typeof document !== "undefined" && document.hidden
    ) {
      probe?.stop();
      lastFrame = 0;
      return;
    }
    if (measuring()) {
      const label = probe!.status;
      const start = performance.now();
      if (frame(start) && !dirty) probe!.frame(now, performance.now() - start);
      else probe!.stop();
      if (label !== probe!.status) onInvalidate?.();
      if (!probe!.active) dirty = true;
      lastFrame = 0;
      return;
    }
    probe?.stop();
    // Phones draw idle characters at half rate, but never throttle an active beam.
    if (
      coarse &&
      !layout.moving &&
      !dirty &&
      !departure &&
      now - lastFrame < 31
    )
      return;
    const since = now - lastFrame,
      turn = now - lastTurn;
    lastTurn = now;
    if (busy && !departure && since < stagePauseMs(turn)) return;
    if (!frame(performance.now())) return;
    // Frames are slow for another reason while the game loads; never resize mid-beam.
    if (adaptive && lastFrame && since < 500 && !dirty && !busy && !departure) {
      slowFrames =
        since > (coarse ? 45 : 26)
          ? slowFrames + 1
          : Math.max(0, slowFrames - 2);
      if (slowFrames > 45 && quality > 0.55) {
        quality *= 0.8;
        slowFrames = 0;
      }
    }
    lastFrame = now;
  }

  return {
    canvas: canvas as HTMLCanvasElement,
    offscreen: false as boolean,
    get qualityStatus() {
      return probe?.status;
    },
    /** For the review overlay and diagnostics only. */
    scene,
    engine,
    camera,
    get status(): StageStatus {
      return disposed ? "disposed" : lost ? "loading" : "ready";
    },
    get error() {
      return error;
    },
    get stats() {
      return {
        frames,
        quality,
        width: canvas.width,
        height: canvas.height,
        characters: actors.size,
        meshes: scene.meshes.length,
        materials: scene.materials.length,
        textures: scene.textures.length,
        geometries: scene.geometries.length,
        skeletons: scene.skeletons.length,
      };
    },
    setCharacters(list: readonly StageCharacter[]) {
      if (disposed) return;
      withSceneCoordinateContext(scene, () => {
        for (const [id, actor] of actors)
          if (!list.some((entry) => entry.id === id)) {
            actors.delete(id);
            actor.dispose();
            dirty = true;
          }
        for (const entry of list) {
          let actor = actors.get(entry.id);
          if (!actor) {
            actor = createActor(entry.id);
            actors.set(entry.id, actor);
          }
          actor.set(entry);
        }
      });
    },
    characterStatus(id: string) {
      return actors.get(id)?.status ?? "loading";
    },
    characterError(id: string) {
      return actors.get(id)?.problem;
    },
    retry(id: string) {
      actors.get(id)?.retry();
    },
    /** The game loads behind it: no portraits, and most of the time of a slow
     * computer goes to the loading. */
    depart(id: string, startedAt?: number) {
      const actor = actors.get(id);
      if (
        !actor ||
        actor.status !== "ready" ||
        reducedMotion() ||
        lost ||
        disposed
      )
        return 0;
      departure?.dispose();
      departingId = id;
      departStartedAt = startedAt ?? performance.now();
      departure = createEntryBeam(actor.root, false);
      dirty = true;
      return ENTRY_BEAM_MS;
    },
    cancelDeparture(reverse = false) {
      if (reverse && !reducedMotion()) departure?.reverse();
      else {
        departure?.dispose();
        departure = undefined;
        departingId = undefined;
        invalidateReadiness();
      }
      dirty = true;
    },
    setBusy(value: boolean) {
      if (busy && !value) dirty = true;
      busy = value;
    },
    /** A cached head-and-shoulders picture, once the character has been drawn. */
    portrait(id: string) {
      return actors.get(id)?.portrait;
    },
    /** Draw one frame at a time in milliseconds, for captures and tests. */
    frame,
    start() {
      if (disposed || running) return;
      running = true;
      raf = requestAnimationFrame(loop);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
    dispose(moving?: () => boolean) {
      if (disposed) return;
      movingInWorld = moving;
      disposed = true;
      departure?.dispose();
      probe?.stop();
      running = false;
      cancelAnimationFrame(raf);
      withSceneCoordinateContext(scene, () => {
        for (const actor of actors.values()) actor.dispose();
        actors.clear();
        for (const platform of platforms) platform.dispose();
      });
      if ("remove" in canvas) canvas.remove();
      release();
    },
  };
}
