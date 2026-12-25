/**
 * The ambience of the place where the ship is, each picture: it glides there, and the moving sky, the fog
 * and the lightning are drawn from it. Everything else in the renderer reads `now`.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { spaceVista } from "@sidereal/content/environment";
import {
  createAmbienceGlide,
  hasAmbience,
  prepareAmbience,
  strikeAt,
  strikeLight,
  type Ambience,
  type AmbienceStrike,
} from "@sidereal/sim/ambience";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createAreaFog, type FogLight } from "./area-fog";
import { createAreaNoise } from "./area-noise";
import { createAreaSky } from "./area-sky";
import type { AreaLight } from "./jump-light";

export interface AreaFrame {
  readonly id: string;
  readonly region?: SpaceRegion;
  readonly x: number;
  readonly y: number;
  readonly dt: number;
  readonly age: number;
  readonly camera: Camera | null;
  /** Walls of a jump are round the ship: nothing here is seen. */
  readonly hidden: boolean;
  /** Time to build what may come later. */
  readonly quiet: boolean;
  readonly reducedFlash: boolean;
  readonly lights?: readonly FogLight[];
}
export interface AreaView {
  readonly ambience: Ambience;
  /** The sky of the system behind the moving one: shares that add up to 1. */
  readonly still: readonly { id: string; weight: number }[];
  readonly light: AreaLight;
  /** The strike of now, for what shows or sounds with it. */
  readonly strike?: AmbienceStrike & { readonly light: number };
}
/** Seconds in which fog and sky come in once they are built, when the ship is in them already. */
const COME_IN_S = 1.6;
const DEPTH_M = 34;
export function createAreaView(scene: Scene, root: TransformNode) {
  let region: SpaceRegion | undefined,
    at = prepareAmbience(undefined),
    any = false,
    noise: BaseTexture | undefined,
    sky: ReturnType<typeof createAreaSky> | undefined,
    fog: ReturnType<typeof createAreaFog> | undefined,
    warmed = false,
    skyIn = 0,
    fogIn = 0;
  const glide = createAmbienceGlide(),
    toStrike = new Vector3();
  const picture = () => (noise ??= createAreaNoise(scene));
  const theSky = () => (sky ??= createAreaSky(scene, root, picture()));
  const theFog = () => (fog ??= createAreaFog(scene, root, picture()));
  /** One thing in each picture, long before the edge of an area. True when nothing is left. */
  function prepare() {
    if (!noise) return void picture();
    if (!sky) return void theSky();
    if (!sky.ready()) return;
    if (!fog) return void theFog();
    if (!fog.ready()) return;
    warmed = true;
    enqueueWebGPUPipelinePrewarm(scene, [sky.mesh, fog.mesh], "scene");
  }
  return {
    setRegion(next?: SpaceRegion) {
      region = next;
      at = prepareAmbience(next);
      any = hasAmbience(next);
    },
    update(f: AreaFrame): AreaView {
      const target: Ambience = region
        ? at({ x: f.x, y: f.y, height: 0 })
        : { ...at({ x: 0, y: 0, height: 0 }) };
      if (!region) {
        target.backdrop = [{ id: f.id, weight: 1 }];
        target.dust = spaceVista(f.id).dust;
      }
      const ambience = glide.update(target, f.dt, f.hidden);
      if (any && f.quiet && !warmed) prepare();
      let moving = 0;
      for (const { id, weight } of ambience.backdrop)
        if (spaceVista(id).moving) moving += weight;
      const still =
        moving < 0.999
          ? ambience.backdrop
              .filter(({ id }) => !spaceVista(id).moving)
              .map(({ id, weight }) => ({ id, weight: weight / (1 - moving) }))
          : [];

      // The time of day, so that all who are there see the same strike.
      const struck = f.hidden
          ? undefined
          : strikeAt(ambience.storm, Date.now() / 1000, f),
        bright = struck
          ? strikeLight(struck, f.reducedFlash) * ambience.storm.brightness
          : 0,
        x = struck ? struck.x - f.x : 0,
        z = struck ? f.y - struck.y : 0,
        hue = ambience.storm.color;
      const eye = f.camera?.globalPosition ?? Vector3.ZeroReadOnly;
      toStrike.set(x, -DEPTH_M, z).subtractInPlace(eye).normalize();

      // While they are built nothing is shown of them, and then they come in softly.
      const showsSky = moving > 0.001 && !f.hidden,
        showsFog = ambience.fog.density > 0.002 && !f.hidden;
      const step = f.dt / COME_IN_S;
      if (showsSky && theSky().ready()) skyIn = Math.min(1, skyIn + step);
      else if (!showsSky) skyIn = 0;
      if (showsFog && theFog().ready()) fogIn = Math.min(1, fogIn + step);
      else if (!showsFog) fogIn = 0;
      sky?.update(showsSky ? moving * skyIn : 0, eye, {
        ...{ age: f.age, x: f.x, y: f.y },
        bolt: struck && {
          ...{ direction: toStrike, light: bright, seed: struck.seed, hue },
          run: Math.min(1, struck.age / 0.09 + 0.15),
          size: struck.near ? 0.55 : 0.95,
        },
      });
      fog?.update(showsFog ? fogIn : 0, f.camera, {
        ...{ fog: ambience.fog, x: f.x, y: f.y, age: f.age, lights: f.lights },
        strike: struck && {
          ...{ x, y: -DEPTH_M * 0.5, z, light: bright, hue },
          near: struck.near,
        },
      });
      return {
        ambience,
        still: still.length ? still : [{ id: "deep-space", weight: 1 }],
        light: {
          key: ambience.light.key,
          ambient: ambience.light.ambient,
          tint: ambience.light.ambientTint,
          flash: bright * (struck?.near ? 0.55 : 0.28),
          hue,
        },
        strike: struck && { ...struck, light: bright },
      };
    },
    /** How much of the sky of the system is seen (review, tests). */
    get built() {
      return { sky: !!sky, fog: !!fog, warmed };
    },
    dispose() {
      sky?.dispose();
      fog?.dispose();
      noise?.dispose();
    },
  };
}
