import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
import { answersPing } from "../sensor-ping/answers";
import { qualityOf } from "../quality-presets";
import { createAreaView, type AreaFrame, type AreaView } from "./area-view";
import { createBodiesFirst } from "./bodies-first";
import { createDeepRocks } from "./deep-rocks";
import type { FogBody } from "./area-wisps";
import { fogShine } from "./fog-shine";
import type { FogMotion } from "./fog-flow";
import type { FogHull } from "./fog-stir";
import { notifySceneViewTransition } from "../session-resources";
import { sessionTemplate } from "../orbital-session";
import { rockShadow } from "../ship-lamps/shadow-outlines";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import {
  createReviewedSystemBodies,
  type ArrivalAhead,
  isReviewedSystemBody,
} from "./reviewed-system-bodies";
import { showBehindIce } from "./reviewed-native/planet-ice-copy";
import type { StarSky } from "./stellar-parts";
import { orientStellarLight } from "./stellar-runtime";
import { createRadiationRing } from "./stellar-ring";
import { createRadiationWind, starDose } from "./radiation-wind";
import { starHeard, type StarHeard } from "./stellar-sound";
import { createNativeIceLODRuntime } from "./native-ice-lod-runtime";
import { createNativeVolcanicLODRuntime } from "./native-volcanic-lod-runtime";
import { createPlanetWorkerClient } from "./planet-worker-client";
import { createPlanetLODRuntime } from "./planet-lod-runtime";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import {
  bodyWithinRenderRange,
  setBodyRenderEnabled,
  updateBodyRangePlane,
} from "./body-visibility";
import { createBodyVisualRevision } from "./body-visual-revision";
import { createRockField } from "../mining/look/field";
import {
  createGiants,
  type GiantInside,
  type SeenGiant,
} from "../mining/look/giants";
import { rockShare } from "@sidereal/sim/rock-horizon";
import { createRockFades } from "./rock-fades";
import { createTransitDust } from "./dust";
import type { ArrivalScene } from "../arrival";
import { prepareDrawsAhead } from "../webgpu-pipeline-prewarm";
import { arrivalPreload } from "./arrival-preload";
import { createBackgroundMotion } from "./background-motion";
import { createDustField } from "./dust-field";
import { createDistantStarfield } from "./starfield";
import { setMeshRole } from "../mesh-roles";
import {
  loadNativeVolcanicKit,
  createNativeVolcanicCache,
  createNativeVolcanicWorldPlanet,
  canUseNativeVolcanic,
  NATIVE_VOLCANIC_REVISION,
} from "./native-volcanic-runtime";
import { createPlanetAtmosphere, planetAirColor } from "./planet-atmosphere";
import { loadNativeIceKit } from "./native-planet-assets";
import {
  createNativeIcePlanet,
  createNativePlanetCache,
  canUseNativeIce,
  type NativePlanetCache,
} from "./native-planet";
import type { NativePlanetKit } from "./native-planet-composition";
import { createGlowOccluders } from "../glow-occluders";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { createPlanetRotationClock, planetAxialAngle } from "./planet-rotation";
import { createPlanetShadows } from "./planet-shadows";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import {
  createLayeredPlanet,
  planetLOD,
  type PlanetLOD,
} from "./layered-planet";
import { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { createPlanetMesh, createPlanetLight } from "./planet-mesh";
import {
  planetRecipeForAppearance,
  planetEffects,
  type PlanetRecipe,
} from "@sidereal/content/environment";

import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { spaceVista, SPACE_VISTAS } from "@sidereal/content/environment";
import {
  starKind,
  starRadiation,
  type StarTraits,
} from "@sidereal/content/stars";
import {
  surfaceVertex,
  skyVertex,
  skyFragment,
  skyCubeFragment,
  orbitalSkyFragment,
  planetFragment,
  ringFragment,
  coronaFragment,
} from "./shaders";
import { createBakedSky } from "./baked-sky";
import { belowJumpSheet, createJumpSky } from "./hyperspace";
import { createWallLight } from "./jump-light";
import type { JumpMoment } from "./jump-look";
/** The sky behind everything. */
export const SKY_URLS = {
  nebula: "/assets/environment/veil-nebula-v1.webp",
  violet: "/assets/environment/orion-veil-v1.webp",
};
export interface SpaceBodyState {
  fieldRock?: boolean;
  id: string;
  kind: string;
  appearance: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  omega: number;
  height: number;
  radius: number;
  seed: number;
  /** Of a large rock, where its first ore comes up to the skin (`packSkin`). */
  skin?: string;
  recipe?: PlanetRecipe;
  /** What a star has of its own; without it, it is like most of its kind. */
  star?: StarTraits;
}
export function material(
  scene: Scene,
  name: string,
  fragmentSource: string,
  alpha = false,
) {
  const native = useNativeShaders(scene);
  const cube =
    fragmentSource === (native ? wgsl.skyCubeFragment : skyCubeFragment);
  const sky =
    cube || fragmentSource === (native ? wgsl.skyFragment : skyFragment);
  const mat = new ShaderMaterial(
    name,
    scene,
    {
      vertexSource: sky
        ? native
          ? wgsl.skyVertex
          : skyVertex
        : native
          ? wgsl.surfaceVertex
          : surfaceVertex,
      fragmentSource,
    },
    {
      shaderLanguage: native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
      attributes: ["position", "normal", "uv"],
      uniforms: [
        "world",
        "viewProjection",
        "time",
        "seed",
        "kind",
        "primary",
        "secondary",
        "lightDirection",
        "sunIntensity",
        "cameraPosition",
        "tint",
        "strength",
        "tint2",
        "gasStrength",
        "viewportHeight",
      ],
      samplers: cube ? ["skyCube", "nebula", "nebula2"] : ["nebula", "nebula2"],
      needAlphaBlending: alpha,
    },
  );
  if (alpha) {
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
  }
  return mat;
}
/** Infinite directional sky + actual world bodies + local volumetric flecks.
 * Only the sky follows the camera. World bodies subtract the f64 render origin.
 */
export function createSpaceEnvironment(
  scene: Scene,
  options: {
    deferPlanetShaders?: () => boolean;
    shareTemperateInvariantBanks?: boolean;
    instanceStaticAsteroids?: boolean;
  } = {},
) {
  const GLOW = 0.45,
    planetWorker = createPlanetWorkerClient();
  const heroShadows = createPlanetShadows(scene, options.deferPlanetShaders);
  let primaryLight: DirectionalLight | undefined;
  const wallLight = createWallLight();
  const root = new TransformNode("space-environment", scene);
  const sky = CreateSphere(
    "surrounding-galaxy",
    { diameter: 1200, segments: 32, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  setMeshRole(sky, "environment");
  sky.parent = root;
  sky.isPickable = false;
  sky.alwaysSelectAsActiveMesh = true;
  // The local art review uses the same world-locked projection as the Atlas.
  // Keep the original star field, world bodies and depth pass on this scene.
  const workshop = !!sessionTemplate(scene.getEngine().getRenderingCanvas());
  const skyMat = workshop
    ? new ShaderMaterial(
        "orbital-review-sky",
        scene,
        useNativeShaders(scene)
          ? {
              vertexSource: wgsl.skyVertex,
              fragmentSource: wgsl.orbitalSkyFragment,
            }
          : { vertexSource: skyVertex, fragmentSource: orbitalSkyFragment },
        {
          shaderLanguage: useNativeShaders(scene)
            ? ShaderLanguage.WGSL
            : ShaderLanguage.GLSL,
          attributes: ["position"],
          uniforms: ["world", "viewProjection"],
          samplers: ["orion"],
        },
      )
    : undefined;
  if (skyMat) {
    skyMat.disableDepthWrite = true;
    sky.material = skyMat;
  }
  const starfield = createDistantStarfield(scene, root);
  showBehindIce(sky, () => jumpSky?.ordinaryMaterial ?? sky.material);
  showBehindIce(starfield.mesh);
  const planetGlow = new GlowLayer("celestial-deposit-glow", scene, {
    blurKernelSize: 24,
    mainTextureRatio: 0.25,
    excludeByDefault: true,
  });
  const planetOccluders = createGlowOccluders(planetGlow);
  planetGlow.intensity = GLOW;
  planetGlow.isEnabled = false;
  const light = new Vector3(0.6, 1, -0.45).normalize();
  /** The sky as it is, for what bends it: see `skyPlates` in the shader. */
  const starSky: StarSky = {
    cube: () => bakedSky?.cubeTexture,
    bind(material) {
      material.setTexture("nebula", nebula).setTexture("nebula2", violet);
      material.setVector3("tint", tints.tint).setVector3("tint2", tints.tint2);
      material.setFloat("gasStrength", tints.gas);
      area.bindLens(material);
    },
  };
  const reviewedSystem = createReviewedSystemBodies(
    scene,
    root,
    planetWorker,
    heroShadows,
    planetGlow,
    {
      ...{ ...options, lightDirection: light },
      ...{ manageGlowEnabled: false, sky: starSky },
    },
  );
  const nebula = new Texture(
    SKY_URLS.nebula,
    scene,
    false,
    false,
    Texture.NEAREST_SAMPLINGMODE,
  );
  const violet = new Texture(
    SKY_URLS.violet,
    scene,
    false,
    false,
    Texture.NEAREST_SAMPLINGMODE,
  );
  for (const t of [nebula, violet]) {
    t.wrapU = Texture.CLAMP_ADDRESSMODE;
    t.wrapV = Texture.CLAMP_ADDRESSMODE;
  }
  const bakedSky = workshop
    ? undefined
    : createBakedSky(scene, sky, nebula, violet);
  if (skyMat) skyMat.setTexture("orion", violet);
  const jumpSky = workshop
    ? undefined
    : createJumpSky(scene, sky, starfield, {
        // Cube support is decided at construction. The direct sky has no
        // cube to wait for, including when the render target failed.
        cube: bakedSky?.baked ? () => bakedSky.cubeTexture : undefined,
        nebula,
        violet,
      });
  let jumpCovers = false;
  const tints = { tint: new Vector3(), tint2: new Vector3(), gas: 0 };
  const area = createAreaView(scene, root),
    shine = fogShine(scene),
    bodiesFirst = createBodiesFirst(() => root);
  let fogScan = 0,
    foggy = false;
  let region: SpaceRegion | undefined, seen: AreaView | undefined;
  let rockFog = new WeakMap<TransformNode, AreaView["localFog"] | null>();
  const transitDust = createTransitDust();
  const backgroundMotion = createBackgroundMotion();
  const dustField = createDustField(scene, root);
  const rocks = createRockField(
    root,
    options.instanceStaticAsteroids !== false,
  );
  const deep = createDeepRocks(root, rocks),
    giants = createGiants(scene, root);
  /** The player is inside of one. */
  let within: GiantInside | undefined;
  let disposed = false,
    active = "",
    age = 0;
  let nativeIceKit: NativePlanetKit | undefined;
  let nativeIceCache: NativePlanetCache | undefined;
  let nativeIceReady: Promise<void> | undefined;
  function ensureNativeIceKit() {
    if (nativeIceReady || disposed) return;
    nativeIceReady = loadNativeIceKit()
      .then((kit) => {
        if (disposed) return;
        nativeIceKit = kit;
        nativeIceCache = createNativePlanetCache(kit);
      })
      .catch((error) => {
        console.warn(
          "Native ice candidate unavailable; retaining existing ice renderer",
          error,
        );
      });
  }
  let nativeVolcanicKit: NativePlanetKit | undefined;
  let nativeVolcanicCache:
    ReturnType<typeof createNativeVolcanicCache> | undefined;
  let nativeVolcanicReady: Promise<void> | undefined;
  function ensureNativeVolcanicKit() {
    if (nativeVolcanicReady || disposed) return;
    nativeVolcanicReady = loadNativeVolcanicKit()
      .then((kit) => {
        if (disposed) return;
        nativeVolcanicKit = kit;
        nativeVolcanicCache = createNativeVolcanicCache(kit);
      })
      .catch((error) => {
        console.warn(
          "Native volcanic candidate unavailable; retaining existing volcanic renderer",
          error,
        );
      });
  }
  const rotationClock = createPlanetRotationClock();
  let rotationPaused = false,
    heard: StarHeard | undefined,
    radiationRing: ReturnType<typeof createRadiationRing> | undefined,
    radiationWind: ReturnType<typeof createRadiationWind> | undefined;
  const visibilityRotation = () =>
    rotationClock.step(performance.now(), rotationPaused || document.hidden);
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", visibilityRotation);
  const farPlane = new Plane(0, 0, 1, 0);
  const visibleBodyIds = new Set<string>();
  const rockFades = createRockFades(scene);
  const scratchLegacyGlow = new Set<Mesh>();
  const tempCenter = new Vector3();
  const tempArrival = new Vector3();
  const tempStarPos = new Vector3();
  const entries = new Map<
    string,
    {
      node: TransformNode;
      /** A rock is made finer or coarser while it stays the same body. */
      detail?: (px: number) => void;
      /** Of a rock: its picture is made. */
      ready?: () => boolean;
      lodRuntime?:
        | ReturnType<typeof createNativeIceLODRuntime>
        | ReturnType<typeof createPlanetLODRuntime>
        | ReturnType<typeof createNativeVolcanicLODRuntime>;
      spin?: TransformNode;
      seed: number;
      materials: ShaderMaterial[];
      x: number;
      y: number;
      heading: number;
      cloud?: TransformNode;
      smoke?: TransformNode;
      lod: PlanetLOD;
      signature: number;
      visualRevision: ReturnType<typeof createBodyVisualRevision>;
      ownsMaterials: boolean;
      cloudSpeed: number;
      radius: number;
      updateWeather?: (
        age: number,
        reducedMotion: boolean,
      ) => TransformNode | undefined;
      gas?: TransformNode;
      hasEmitters: boolean;
      glowMeshes: Set<Mesh>;
    }
  >();
  type Entry = typeof entries extends Map<string, infer T> ? T : never;
  const remove = (entry: Entry) => {
    releaseLegacyEntryGlow(entry.glowMeshes);
    entry.lodRuntime?.dispose();
    entry.node.dispose(false, entry.ownsMaterials);
  };
  function syncLegacyEntryGlow(
    glowMeshes: Set<Mesh>,
    meshesRoot: TransformNode,
    hasEmitters: boolean,
  ) {
    if (!hasEmitters) {
      if (glowMeshes.size > 0) {
        for (const mesh of glowMeshes) planetGlow.removeIncludedOnlyMesh(mesh);
        glowMeshes.clear();
      }
      return;
    }
    scratchLegacyGlow.clear();
    // Opaque non-emissive geometry also writes depth in the glow mask,
    // preventing deposits on the rear hemisphere shining through rock.
    const children = meshesRoot.getChildMeshes();
    for (let i = 0; i < children.length; i++) {
      const mesh = children[i];
      if (
        !(mesh instanceof Mesh) ||
        mesh.isDisposed() ||
        mesh.material instanceof ShaderMaterial ||
        mesh.material?.alpha !== 1
      )
        continue;
      scratchLegacyGlow.add(mesh);
      if (!glowMeshes.has(mesh)) {
        glowMeshes.add(mesh);
        planetGlow.addIncludedOnlyMesh(mesh);
        mesh.onDisposeObservable.addOnce(() => {
          glowMeshes.delete(mesh);
          planetGlow.removeIncludedOnlyMesh(mesh);
        });
      }
    }
    for (const mesh of glowMeshes) {
      if (!scratchLegacyGlow.has(mesh)) {
        glowMeshes.delete(mesh);
        planetGlow.removeIncludedOnlyMesh(mesh);
      }
    }
    scratchLegacyGlow.clear();
  }
  function releaseLegacyEntryGlow(glowMeshes: Set<Mesh>) {
    if (glowMeshes.size === 0) return;
    for (const mesh of glowMeshes) planetGlow.removeIncludedOnlyMesh(mesh);
    glowMeshes.clear();
  }
  function syncCelestialGlow(environmentEnabled: boolean) {
    let active = false;
    if (environmentEnabled) {
      active = reviewedSystem.activeGlowCount() > 0;
      if (!active) {
        for (const entry of entries.values()) {
          if (
            entry.hasEmitters &&
            entry.glowMeshes.size > 0 &&
            entry.node.isEnabled(false)
          ) {
            active = true;
            break;
          }
        }
      }
    }
    if (planetGlow.isEnabled !== active) planetGlow.isEnabled = active;
  }
  const staged = new Map<string, Entry>();
  const warmed = new WeakSet<Entry>();
  let preparing: Entry | undefined;
  function add(body: SpaceBodyState, lod: PlanetLOD, target = entries) {
    let lodRuntime:
      | ReturnType<typeof createNativeIceLODRuntime>
      | ReturnType<typeof createPlanetLODRuntime>
      | ReturnType<typeof createNativeVolcanicLODRuntime>
      | undefined;
    let node: TransformNode;
    let detail: ((px: number) => void) | undefined,
      ready: (() => boolean) | undefined;
    let spin: TransformNode | undefined;
    const materials: ShaderMaterial[] = [];
    let cloud: TransformNode | undefined;
    let updateWeather:
      | ((age: number, reducedMotion: boolean) => TransformNode | undefined)
      | undefined;
    let gas: TransformNode | undefined;
    let smoke: TransformNode | undefined;
    let cloudSpeed = 0.025;
    let hasEmitters = false;
    const glowMeshes = new Set<Mesh>();
    if (body.kind === "asteroid") {
      ({ node, detail, ready } = rocks(body));
    } else {
      node = new TransformNode("world-body-" + body.id, scene);
      node.parent = root;
      const appearance =
        SPACE_VISTAS.flatMap((v) => v.bodies).find(
          (b) => b.id === body.appearance,
        ) ?? SPACE_VISTAS[0].bodies[0];
      const authoredRecipe =
        body.kind === "star"
          ? undefined
          : planetRecipeForAppearance(body.appearance, body.seed, body.recipe);
      const primary = Color3.FromHexString(
          authoredRecipe ? "#" + authoredRecipe.palette[5] : appearance.primary,
        ),
        secondary = Color3.FromHexString(
          authoredRecipe
            ? "#" + authoredRecipe.palette[1]
            : appearance.secondary,
        ),
        air = authoredRecipe
          ? planetAirColor(authoredRecipe.style)
          : Color3.FromHexString(appearance.atmosphere);
      if (body.kind === "star") {
        const surface = CreateSphere(
          body.id + "-surface",
          { diameter: body.radius * 2, segments: 32 },
          scene,
        );
        setMeshRole(surface, "environment");
        surface.parent = node;
        surface.isPickable = false;
        const mat = material(
          scene,
          body.id + "-surface-material",
          useNativeShaders(scene) ? wgsl.planetFragment : planetFragment,
        );
        surface.material = mat;
        mat.setColor3("primary", primary);
        mat.setColor3("secondary", secondary);
        mat.setFloat("seed", body.seed);
        mat.setFloat("kind", 3);
        mat.setVector3("lightDirection", light);
        materials.push(mat);
      } else {
        const recipe = authoredRecipe!;
        cloudSpeed = recipe.cloudSpeed;
        if (recipe.style === "gas") {
          const globe = CreateSphere(
            body.id + "-gas-surface",
            { diameter: body.radius * 2, segments: 48 },
            scene,
          );
          setMeshRole(globe, "environment");
          spin = new TransformNode(body.id + "-axial-spin", scene);
          spin.parent = node;
          globe.parent = spin;
          globe.isPickable = false;
          const gasMaterial = material(
            scene,
            body.id + "-gas-material",
            useNativeShaders(scene) ? wgsl.planetFragment : planetFragment,
          );
          gasMaterial.setColor3(
            "primary",
            Color3.FromHexString("#" + recipe.palette[3]),
          );
          gasMaterial.setColor3(
            "secondary",
            Color3.FromHexString("#" + recipe.palette[0]),
          );
          gasMaterial.setFloat("kind", 1);
          gasMaterial.setFloat("seed", recipe.seed);
          gasMaterial.setVector3("lightDirection", light);
          globe.material = gasMaterial;
          materials.push(gasMaterial);
          gas = globe;
        } else {
          if (canUseNativeIce(recipe)) ensureNativeIceKit();
          if (canUseNativeVolcanic(recipe)) ensureNativeVolcanicKit();
          const nativeIce =
            !!nativeIceKit && !!nativeIceCache && canUseNativeIce(recipe);
          const nativeVolcanic =
            !!nativeVolcanicKit &&
            !!nativeVolcanicCache &&
            canUseNativeVolcanic(recipe);
          const native = nativeIce || nativeVolcanic;
          const layered = nativeIce
            ? typeof Worker !== "undefined"
              ? (lodRuntime = createNativeIceLODRuntime(
                  scene,
                  body.id,
                  structuredClone(recipe),
                  nativeIceKit!,
                  planetWorker,
                  () => {
                    for (const light of scene.lights)
                      if (light.metadata?.role === "planet-radiance")
                        light.includedOnlyMeshes = root.getChildMeshes();
                  },
                ))
              : createNativeIcePlanet(
                  scene,
                  body.id,
                  recipe,
                  lod,
                  nativeIceKit!,
                  nativeIceCache!,
                )
            : nativeVolcanic
              ? typeof Worker !== "undefined"
                ? (lodRuntime = createNativeVolcanicLODRuntime(
                    scene,
                    body.id,
                    structuredClone(recipe),
                    nativeVolcanicKit!,
                    NATIVE_VOLCANIC_REVISION,
                    planetWorker,
                    () => {
                      for (const light of scene.lights)
                        if (light.metadata?.role === "planet-radiance")
                          light.includedOnlyMeshes = root.getChildMeshes();
                    },
                  ))
                : createNativeVolcanicWorldPlanet(
                    scene,
                    body.id,
                    recipe,
                    lod,
                    nativeVolcanicKit!,
                    nativeVolcanicCache!,
                    NATIVE_VOLCANIC_REVISION,
                  )
              : typeof Worker !== "undefined"
                ? (lodRuntime = createPlanetLODRuntime(
                    scene,
                    body.id,
                    structuredClone(recipe),
                    planetWorker,
                    () => {
                      for (const light of scene.lights)
                        if (light.metadata?.role === "planet-radiance")
                          light.includedOnlyMeshes = root.getChildMeshes();
                    },
                  ))
                : createLayeredPlanet(scene, body.id, recipe, lod);
          layered.root.parent = node;
          layered.root.scaling.setAll(body.radius);
          if (!native) {
            layered.root.rotation.x = 1.05;
            layered.root.rotation.z = 0.16;
          }
          spin = new TransformNode(body.id + "-axial-spin", scene);
          for (const child of layered.root.getChildren()) child.parent = spin;
          spin.parent = layered.root;
          cloud = layered.clouds;
          const surfaceSpin = spin;
          updateWeather = (age, reducedMotion) => {
            const next = layered.updateWeather(age, reducedMotion);
            if (next && !lodRuntime) next.parent = surfaceSpin;
            return next;
          };
          materials.push(...layered.animatedMaterials);
          smoke = layered.smoke;
          hasEmitters = layered.emitters.length > 0;
          if (hasEmitters) syncLegacyEntryGlow(glowMeshes, layered.root, true);
        }
        // Bounded by admitted luminous bodies (maximum two lights in this environment).
        if (
          [...entries.values()].filter((e) =>
            e.node
              .getChildren()
              .some((c) => c.metadata?.role === "planet-radiance"),
          ).length < 2
        ) {
          const effects = planetEffects(recipe);
          const light = createPlanetLight(
            scene,
            body.id,
            {
              ...recipe,
              emission: Math.max(
                recipe.emission,
                effects.volcanicCoverage * 2,
                effects.crystalCoverage * 2,
              ),
            },
            body.radius,
          );
          if (light) {
            light.metadata = { role: "planet-radiance", bodyId: body.id };
            light.parent = node;
            light.includedOnlyMeshes = root.getChildMeshes();
          }
        }
      }
      if (body.kind === "star") {
        const halo = CreateGround(
          body.id + "-corona",
          { width: body.radius * 4.4, height: body.radius * 4.4 },
          scene,
        );
        setMeshRole(halo, "environment");
        halo.position.y = -body.radius * 0.15;
        halo.parent = node;
        halo.isPickable = false;
        const glow = material(
          scene,
          body.id + "-corona-material",
          useNativeShaders(scene) ? wgsl.coronaFragment : coronaFragment,
          true,
        );
        glow.alphaMode = Constants.ALPHA_ADD;
        glow.setColor3("primary", secondary);
        halo.material = glow;
        materials.push(glow);
      } else if (
        authoredRecipe
          ? planetEffects(authoredRecipe).atmosphere > 0
          : !["rock", "moon"].includes(appearance.kind)
      ) {
        const { mesh: shell, material: atmosphere } = createPlanetAtmosphere(
          scene,
          body.id,
          body.radius,
          air,
          authoredRecipe ? planetEffects(authoredRecipe).atmosphere : 0.65,
          light,
        );
        shell.parent = node;
        materials.push(atmosphere);
      }
      if (authoredRecipe?.rings ?? appearance.rings) {
        const ring = CreateGround(
          body.id + "-rings",
          { width: body.radius * 3.6, height: body.radius * 3.6 },
          scene,
        );
        setMeshRole(ring, "environment");
        ring.parent = node;
        ring.rotation.x = 0.42;
        ring.rotation.z = 0.25;
        ring.isPickable = false;
        const ringMat = material(
          scene,
          body.id + "-ring-material",
          useNativeShaders(scene) ? wgsl.ringFragment : ringFragment,
          true,
        );
        ringMat.setColor3("primary", primary);
        ringMat.setColor3("secondary", secondary);
        ring.material = ringMat;
        materials.push(ringMat);
      }
    }
    node.metadata = {
      bodyId: body.id,
      worldBody: true,
      role: body.kind === "asteroid" ? "environment" : "planet",
    };
    for (const mesh of node.getChildMeshes())
      setMeshRole(mesh, node.metadata.role);
    if (node instanceof Mesh) setMeshRole(node, node.metadata.role);
    if (body.kind === "asteroid") answersPing(node, "rock");
    const visualRevision = createBodyVisualRevision();
    const entry = {
      visualRevision,
      lodRuntime,
      node,
      detail,
      ready,
      spin,
      seed: body.seed,
      materials,
      x: body.x,
      y: body.y,
      heading: body.heading,
      cloud,
      smoke,
      lod,
      gas,
      cloudSpeed,
      updateWeather,
      radius: body.radius,
      ownsMaterials: body.kind !== "asteroid",
      hasEmitters,
      glowMeshes,
      signature: visualRevision(
        body,
        lodRuntime || gas ? 2 : lod,
        !!nativeIceKit &&
          (body.appearance === "ice" || body.recipe?.style === "ice"),
        !!nativeVolcanicKit &&
          (body.appearance === "volcanic" || body.recipe?.style === "volcanic"),
      ),
    };
    target.set(body.id, entry);
    return entry;
  }
  return {
    rockFades,
    /** Keep staging out of lookups, selection, lamp occlusion and fades. Run after
     * admission so an authorized rock can take its prepared instance first. */
    prepareArrival(
      next: ArrivalScene | undefined,
      until: number,
      motion: FogMotion,
    ) {
      for (const [id, entry] of staged) {
        if (next?.rocks.some((rock) => rock.id === id)) continue;
        staged.delete(id);
        remove(entry);
        if (performance.now() >= until) return false;
      }
      if (!next) return true;
      const skyReady =
        !next.region || area.prepareArrival(next.region, motion, next);
      const scale =
        scene.getEngine().getRenderHeight() /
        (2 * Math.tan((scene.activeCamera?.fov ?? 0.5) / 2));
      let ready = skyReady && !reviewedSystem.preparingArrival;
      for (const [i, body] of next.rocks.entries()) {
        if (entries.has(body.id)) continue;
        if (performance.now() >= until) return false;
        let entry = staged.get(body.id);
        if (!entry) {
          entry = add(body, 2, staged);
          entry.node.setEnabled(false);
          entry.detail?.(
            (body.radius * scale) /
              Math.max(
                body.radius,
                Math.hypot(body.x - next.x, body.y - next.y, body.height),
              ),
          );
        }
        if (warmed.has(entry)) continue;
        if (i < 8) ready = false;
        if (!preparing) {
          const meshes = entry.node.getChildMeshes();
          if (meshes.length) {
            preparing = entry;
            void prepareDrawsAhead(
              scene,
              meshes,
              () => staged.get(body.id) === entry,
            )
              .then(() => warmed.add(entry))
              .finally(() => {
                preparing = undefined;
              });
          }
        }
      }
      return ready;
    },
    bodyPosition(id: string) {
      const root = entries.get(id)?.node;
      return root?.isEnabled()
        ? root.position
        : reviewedSystem.bodyPosition(id);
    },
    /** Include rocks whose cut surface has taken over from the field. */
    *lampRocks(bodies: readonly SpaceBodyState[]) {
      for (const { id, kind } of bodies) {
        if (kind !== "asteroid") continue;
        const node = entries.get(id)?.node ?? rockFades.cutNode(id);
        if (!node?.isEnabled()) continue;
        const blocker = rockShadow(node, rockFades.share(id, node));
        if (blocker) yield blocker;
      }
      for (const { node, share } of rockFades.leaving()) {
        const blocker = rockShadow(node, share);
        if (blocker) yield blocker;
      }
    },
    /** The sky of a jump, a shader at a time. True when it is all there. */
    prepareJump: () => jumpSky?.prepare() ?? true,
    prepareJumpFog: (motion: FogMotion) => area.prepareJumpFog(motion),
    /** What space is like in this picture, blended (`@sidereal/sim/ambience`), and the lightning of now. */
    get area() {
      return seen;
    },
    /** The fog at the ship and how dark it is there, for lamps that shine in it. */
    get fogHere() {
      if (!seen) return;
      const { fog, light } = seen.ambience,
        most = Math.max(...fog.glow, 0.001),
        [r, g, b] = fog.glow.map((part) => 0.3 + (0.7 * part) / most);
      // Dust in the hollow of a giant asteroid, so that the beams of lamps are seen in it.
      if (within?.dark)
        return {
          density: 0.3 * within.dark,
          colour: [0.5, 0.46, 0.4] as const,
          dark: within.dark,
        };
      return {
        density: foggy ? fog.density : 0,
        colour: [r!, g!, b!] as const,
        dark: Math.max(0, 1 - light.key),
      };
    },
    /** Nothing of ordinary space is in the picture; hide what is left behind (#248). */
    get jumpCovers() {
      return jumpCovers;
    },
    get ready() {
      return Promise.all([nativeIceReady, nativeVolcanicReady]).then(
        () => undefined,
      );
    },
    /** The star of the last picture, for its sound. */
    starHeard: () => heard,
    /** The radiation of a star at the ship, for the picture on the screen. */
    get radiation() {
      return radiationWind?.now;
    },
    planetBuildSnapshot() {
      return {
        ...planetWorker.snapshot(),
        reviewedSystem: reviewedSystem.stats(),
        pendingBuilds:
          planetWorker.snapshot().pendingWeatherBuilds +
          [...entries.values()].reduce(
            (n, e) => n + (e.lodRuntime?.snapshot().pendingBuilds ?? 0),
            0,
          ),
      };
    },
    setOccluders(meshes: readonly AbstractMesh[]) {
      planetOccluders.set(meshes);
    },
    setPrimaryLight(light: DirectionalLight) {
      primaryLight = light;
      heroShadows.setPrimaryLight(light);
    },
    /** Lamps outside the ship that the walls of a jump colour. */
    setJumpLamps: wallLight.set,
    /** Disabled/arrival celestial body meshes ready for bounded WebGPU pipeline prewarming. */
    prewarmMeshes(): AbstractMesh[] {
      const meshes = reviewedSystem.prewarmMeshes();
      if (jumpSky) meshes.push(...jumpSky.prewarmMeshes());
      for (const entry of entries.values()) {
        if (!entry.node.isDisposed() && !entry.node.isEnabled(false)) {
          meshes.push(...entry.node.getChildMeshes());
        }
      }
      return meshes;
    },
    update(options: {
      id: string;
      region?: SpaceRegion;
      x: number;
      y: number;
      dt: number;
      enabled: boolean;
      planetsEnabled?: boolean;
      reducedMotion: boolean;
      reducedFlash?: boolean;
      vx?: number;
      vy?: number;
      viewHalfExtent?: number;
      transitSpeed?: number;
      transitArrival?: { x: number; y: number };
      /** The other end of a gate the ship is at, or of the jump that began. */
      beyond?: ArrivalAhead;
      /** The game is loaded: time to build what comes later. */
      quiet?: boolean;
      heading?: number;
      /** The field of the own ship stands. */
      shield?: boolean;
      dustParallax?: boolean;
      deckDust?: boolean;
      aspect?: number;
      bodies: readonly SpaceBodyState[];
      /** Giant asteroids near by, with their inside if the player may know it. */
      giants?: readonly SeenGiant[];
      /** Every body in sight, also a rock that mining draws itself. */
      sight?: readonly SpaceBodyState[];
      /** Other ships in the scene. Asked only where there is fog, which keeps clear of them. */
      ships?: () => FogBody[];
      /** The hulls that are drawn, and how the fog moves with them. Asked only where there is fog. */
      hulls?: () => FogHull[];
      fogMotion?: FogMotion;
      /** Lightning that goes for a ship, and the drawn ship to which one belongs. */
      strikes?: AreaFrame["strikes"];
      rootOf?: AreaFrame["rootOf"];
      /** The own ship's jump: bends the sky and hides what is left behind. */
      jump?: JumpMoment;
    }) {
      rotationPaused =
        options.reducedMotion ||
        !options.enabled ||
        options.planetsEnabled === false;
      const rotationAge = rotationClock.step(
        performance.now(),
        rotationPaused || (typeof document !== "undefined" && document.hidden),
      );
      root.setEnabled(options.enabled);
      if (!options.enabled) {
        radiationWind?.rest();
        syncCelestialGlow(false);
        heroShadows.update([]);
        return;
      }
      if (region !== options.region) {
        region = options.region;
        area.setRegion(region);
        rockFog = new WeakMap();
        notifySceneViewTransition(scene, "environment:region");
      }
      if (!options.reducedMotion) age += Math.min(options.dt, 0.1);
      const quality = qualityOf(scene);
      seen = area.update({
        ...{ id: options.id, region, x: options.x, y: options.y, age },
        dt: Math.min(options.dt, 0.1),
        camera: workshop ? null : scene.activeCamera,
        // Of the picture before this one: at the end of a jump all is in place behind the walls.
        hidden: jumpCovers,
        quiet: !!options.quiet,
        vx: options.vx,
        vy: options.vy,
        reducedFlash: !!(options.reducedFlash ?? options.reducedMotion),
        lights: shine.take(foggy),
        sun: primaryLight && {
          x: -primaryLight.direction.x,
          z: -primaryLight.direction.z,
        },
        // Less motion also means a fog that stands still.
        motion: options.reducedMotion ? "off" : (options.fogMotion ?? "full"),
        ...{ strikes: options.strikes, rootOf: options.rootOf },
        ...(foggy && {
          ships: options.ships?.(),
          hulls: options.hulls,
          rocks: options.bodies
            .filter((b) => b.kind === "asteroid")
            .map(({ x, y, radius, height }) => ({
              ...{ x: x - options.x, z: options.y - y, radius, height },
            })),
        }),
      });
      within = giants.update(options.giants ?? [], options, options.dt);
      if (within?.dark)
        seen = {
          ...seen,
          light: {
            ...seen.light,
            key: seen.light.key * (1 - 0.94 * within.dark),
            ambient: seen.light.ambient * (1 - 0.88 * within.dark),
          },
        };
      // Clear parts of the bodies stay behind the fog. New ones come with the levels of detail.
      foggy = seen.ambience.fog.density > 0.002 && !jumpCovers && !options.jump;
      if (!foggy) {
        if (fogScan) bodiesFirst(false);
        fogScan = 0;
      } else if (fogScan++ % 40 === 0) bodiesFirst(true);
      const fogNow = seen.ambience.fog;
      deep.update(
        ...([options.x, options.y] as const),
        foggy ? (fogNow.rocks ?? 0) * Math.min(1, fogNow.density * 1.6) : 0,
        options.dt,
      );
      const weights = seen.still;
      const key = weights.map((w) => w.id + ":" + w.weight).join("|");
      if (active !== key) {
        active = key;
        const tint: [number, number, number] = [0, 0, 0],
          tint2: [number, number, number] = [0, 0, 0];
        let gas = 0;
        for (const w of weights) {
          const v = spaceVista(w.id);
          const t = v.nebulaAsset ? tint2 : tint;
          for (let i = 0; i < 3; i++)
            t[i] += v.nebulaTint[i] * v.nebulaStrength * w.weight;
          if (v.id !== "deep-space") gas += w.weight;
        }
        tints.tint.copyFromFloats(...tint);
        tints.tint2.copyFromFloats(...tint2);
        tints.gas = gas;
        bakedSky?.update({ key, tint, tint2, gasStrength: gas, seed: 17 });
      }
      const camera = scene.activeCamera?.globalPosition ?? Vector3.Zero();
      sky.position.copyFrom(camera);
      starfield.mesh.setEnabled(quality.stars);
      if (quality.stars) starfield.update(camera, backgroundMotion(options));
      const jumped = jumpSky?.update(
        options.jump,
        {
          camera,
          heading: options.heading ?? 0,
          reducedMotion: options.reducedMotion,
        },
        tints,
      );
      jumpCovers = !!jumped?.covers;
      planetGlow.intensity = GLOW * (jumped?.bodies ?? 1);
      // Nothing is seen of these, but they stay, and those of the new system are built behind the walls:
      // when they come into the picture their shaders are there.
      const unseen = (body: SpaceBodyState) =>
        !!jumped &&
        (belowJumpSheet(body)
          ? !jumped.bodies && !jumped.building
          : jumped.covers);
      visibleBodyIds.clear();
      for (let i = 0; i < options.bodies.length; i++)
        visibleBodyIds.add(options.bodies[i].id);
      rockFades.begin(options.sight ?? options.bodies, options);
      const here = seen.localFog;
      const fadeRock = (body: SpaceBodyState, node: TransformNode) => {
        let there = rockFog.get(node);
        if (there === undefined) {
          there = area.fogAt(body.x, body.y) ?? null;
          rockFog.set(node, there);
        }
        const apart = Math.hypot(options.x - body.x, options.y - body.y);
        rockFades.limit(
          node,
          rockShare(
            apart,
            body.radius,
            there && there.density > here.density ? there : here,
          ),
          options.dt,
        );
      };
      for (const body of options.sight ?? options.bodies) {
        if (!body.fieldRock) continue;
        const cut = rockFades.cutNode(body.id);
        if (cut) fadeRock(body, cut);
      }
      for (const [id, entry] of entries)
        if (!visibleBodyIds.has(id)) {
          entries.delete(id);
          if (entry.ownsMaterials) remove(entry);
          else rockFades.leave(id, entry, () => remove(entry));
        }
      const rangePlane = updateBodyRangePlane(scene.activeCamera, farPlane);
      // With two stars it is the one that looks larger from here.
      let star: SpaceBodyState | undefined,
        size = 0;
      for (const body of options.bodies) {
        if (body.kind !== "star" || !starKind(body.appearance) || unseen(body))
          continue;
        const seen =
          body.radius /
          Math.max(
            1,
            Math.hypot(body.x - options.x, body.y - options.y, body.height),
          );
        if (seen > size) [star, size] = [body, seen];
      }
      heard = star && starHeard(star, options, age);
      if (star) radiationRing ??= createRadiationRing(scene);
      radiationRing?.update(star, options, age);
      // Built in the calm time in a system with such a star, or at once for a ship that is in it already.
      if (
        star &&
        !radiationWind &&
        starRadiation(star.appearance, star.star) &&
        (options.quiet || starDose(star, options) > 0)
      )
        radiationWind = createRadiationWind(scene);
      radiationWind?.update(star, scene.activeCamera, {
        ...{ x: options.x, y: options.y, dt: Math.min(options.dt, 0.1), age },
        target:
          scene.activeCamera instanceof TargetCamera
            ? scene.activeCamera.getTarget()
            : Vector3.Zero(),
        viewHalfExtent: options.viewHalfExtent ?? 55,
        aspect: options.aspect ?? 1,
        heading: options.heading ?? 0,
        aboard: !!options.deckDust,
        get hull() {
          return options.hulls?.().find(({ id }) => id === "own");
        },
        shield: options.shield ?? true,
        reducedMotion: options.reducedMotion,
        reducedFlash: !!(options.reducedFlash ?? options.reducedMotion),
        hidden: jumpCovers,
      });
      if (star && primaryLight) {
        tempStarPos.set(star.x - options.x, star.height, -(star.y - options.y));
        orientStellarLight(
          ...([primaryLight, tempStarPos, camera] as const),
          ...([star.appearance, star.star] as const),
        );
      }
      if (primaryLight) primaryLight.direction.negateToRef(light).normalize();
      wallLight.update(jumped?.light, seen.light);
      const arrival: ArrivalAhead | undefined = options.beyond?.committed
        ? options.beyond
        : (arrivalPreload(
            options,
            options.transitArrival,
            options.transitSpeed,
          ) ?? options.beyond);
      reviewedSystem.update(
        options.bodies,
        options,
        camera,
        rangePlane,
        age,
        options.planetsEnabled !== false,
        rotationAge,
        arrival,
        unseen,
      );
      const blend = 1 - Math.exp(-Math.min(options.dt, 0.1) * 18);
      for (const body of options.bodies) {
        if (isReviewedSystemBody(body)) continue;
        let entry = entries.get(body.id) ?? rockFades.back<Entry>(body.id);
        const candidate = staged.get(body.id);
        if (
          !entry &&
          candidate &&
          candidate.signature ===
            candidate.visualRevision(body, 2, false, false)
        ) {
          entry = candidate;
          staged.delete(body.id);
          rockFades.arrive(body.id, entry.node, entry.ready);
        }
        if (entry) entries.set(body.id, entry);
        if (body.kind === "planet" && options.planetsEnabled === false) {
          setBodyRenderEnabled(entry?.node, false);
          continue;
        }
        tempCenter.set(body.x - options.x, body.height, -(body.y - options.y));
        const distance = Math.max(
          body.radius,
          Vector3.Distance(camera, tempCenter),
        );
        const projected =
          (body.radius * scene.getEngine().getRenderHeight()) /
          (distance * 2 * Math.tan((scene.activeCamera?.fov ?? 0.5) / 2));
        if (
          !bodyWithinRenderRange(tempCenter, body.radius, projected, rangePlane)
        ) {
          // Build a destination body while it is still hidden. Its mesh and
          // materials are then ready when the ship drops out beside it.
          if (arrival && body.kind !== "asteroid") {
            tempArrival.set(
              body.x - arrival.x,
              body.height,
              -(body.y - arrival.y),
            );
            const size =
              (body.radius * scene.getEngine().getRenderHeight()) /
              (Math.max(body.radius, Vector3.Distance(camera, tempArrival)) *
                2 *
                Math.tan((scene.activeCamera?.fov ?? 0.5) / 2));
            if (
              size >= 0.25 &&
              bodyWithinRenderRange(tempArrival, body.radius, size, rangePlane)
            ) {
              const lod = planetLOD(size, entry?.lod);
              entry ??= add(body, lod);
              entry?.lodRuntime?.updateLOD(lod, size);
              // The first visible frame must start at the body, not slide to it.
              if (entry) {
                entry.x = body.x;
                entry.y = body.y;
                entry.heading = body.heading;
                enqueueWebGPUPipelinePrewarm(
                  scene,
                  entry.node.getChildMeshes(),
                  "planet-arrival",
                );
              }
            }
          }
          setBodyRenderEnabled(entry?.node, false);
          continue;
        }
        const seen = !unseen(body);
        setBodyRenderEnabled(entry?.node, seen);
        const lod: PlanetLOD =
          body.kind === "planet" ? planetLOD(projected, entry?.lod) : 2;
        if (
          entry &&
          entry.signature !==
            entry.visualRevision(
              body,
              entry.lodRuntime || entry.gas ? 2 : lod,
              !!nativeIceKit &&
                (body.appearance === "ice" || body.recipe?.style === "ice"),
              !!nativeVolcanicKit &&
                (body.appearance === "volcanic" ||
                  body.recipe?.style === "volcanic"),
            )
        ) {
          const last = entry;
          entries.delete(body.id);
          entry = undefined;
          if (body.kind === "asteroid") {
            entry = Object.assign(add(body, lod), {
              ...{ x: last.x, y: last.y, heading: last.heading },
            });
            rockFades.swap(
              ...([body.id, last, entry.node, () => remove(last)] as const),
              entry.ready,
            );
          } else remove(last);
        }
        if (!entry) {
          entry = add(body, lod);
          if (body.kind === "asteroid")
            rockFades.arrive(body.id, entry.node, entry.ready);
        }
        if (!seen) setBodyRenderEnabled(entry.node, false);
        if (body.fieldRock) fadeRock(body, entry.node);
        entry.detail?.(
          body.fieldRock &&
            Math.hypot(options.x - body.x, options.y - body.y) > 700
            ? Math.min(projected, 12)
            : projected,
        );
        if (entry.lodRuntime) {
          const changedLOD = entry.lodRuntime.updateLOD(lod, projected);
          entry.lod = lod;
          entry.smoke = entry.lodRuntime.smoke;
          for (const mat of entry.lodRuntime.animatedMaterials)
            if (!entry.materials.includes(mat)) entry.materials.push(mat);
          if (changedLOD) {
            entry.hasEmitters = entry.lodRuntime.emitters.length > 0;
            syncLegacyEntryGlow(
              entry.glowMeshes,
              entry.lodRuntime.root,
              entry.hasEmitters,
            );
          }
        }
        entry.x += (body.x - entry.x) * blend;
        entry.y += (body.y - entry.y) * blend;
        entry.heading +=
          Math.atan2(
            Math.sin(body.heading - entry.heading),
            Math.cos(body.heading - entry.heading),
          ) * blend;
        // Even identical writes invalidate the bounds of every rock instance.
        const x = entry.x - options.x,
          z = -(entry.y - options.y);
        if (!entry.node.position.equalsToFloats(x, body.height, z))
          entry.node.position.set(x, body.height, z);
        if (entry.node.rotation.y !== entry.heading)
          entry.node.rotation.y = entry.heading;
        if (entry.spin)
          entry.spin.rotation.y = planetAxialAngle(entry.seed, rotationAge);
        if (entry.updateWeather)
          entry.cloud = entry.updateWeather(age, options.reducedMotion);
        // Local weather rotation plus independently evolving bounded cloud geometry.
        if (entry.cloud)
          entry.cloud.rotation.y =
            (Math.floor(age * 10) / 10) * entry.cloudSpeed;
        if (entry.smoke)
          entry.smoke.rotation.y =
            -(Math.floor(age * 10) / 10) * entry.cloudSpeed * 0.7;
        if (entry.gas)
          entry.gas.rotation.y =
            (Math.floor(age * 10) / 10) * entry.cloudSpeed * 0.3;
        for (const mat of entry.materials) {
          mat.setFloat("time", age);
          mat.setVector3(
            "cameraPosition",
            scene.floatingOriginMode ? Vector3.Zero() : camera,
          );
          if (primaryLight) {
            mat.setVector3("lightDirection", light);
            mat.setFloat(
              "sunIntensity",
              scene.lightsEnabled ? primaryLight.intensity : 0,
            );
          }
        }
      }
      rockFades.finish();
      syncCelestialGlow(true);
      heroShadows.update(
        [...entries.values(), ...reviewedSystem.shadowCandidates()].filter(
          (entry) => entry.node.isEnabled(),
        ),
      );
      // Bounded seeded world-cell field with snapped spacing LOD. As the viewport
      // expands, cells cover it without pinning individual particles to the camera.
      const target =
        scene.activeCamera instanceof TargetCamera
          ? scene.activeCamera.getTarget()
          : Vector3.Zero();
      // Flight dust is camera-relative and would float over the opaque stone.
      const dust = seen.ambience.dust * (1 - (within?.open ?? 0));
      const dusty =
        quality.particles &&
        dust > 0 &&
        !jumpCovers &&
        options.jump?.phase !== "travel";
      dustField.mesh.setEnabled(dusty);
      dustField.mesh.visibility = dust;
      if (dusty)
        dustField.update(camera, target, {
          ...transitDust(options),
          fog: {
            share: Math.min(1, fogNow.density * 1.4),
            color: fogNow.fleck!,
            glitter: fogNow.glitter,
            ageS: age,
          },
        });
    },
    dispose() {
      disposed = true;
      for (const entry of entries.values()) {
        releaseLegacyEntryGlow(entry.glowMeshes);
        entry.lodRuntime?.dispose();
      }
      for (const entry of staged.values()) remove(entry);
      staged.clear();
      radiationRing?.dispose();
      radiationWind?.dispose();
      reviewedSystem.dispose();
      planetWorker.dispose();
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", visibilityRotation);
      nativeIceCache?.clear();
      nativeVolcanicCache?.clear();
      heroShadows.dispose();
      planetOccluders.dispose();
      planetGlow.dispose();
      jumpSky?.dispose();
      starfield.dispose();
      deep.dispose();
      giants.dispose();
      area.dispose();
      bakedSky?.dispose();
      root.dispose(false, true);
      nebula.dispose();
      violet.dispose();
    },
  };
}
