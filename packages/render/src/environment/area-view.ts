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
  STRIKE_RUN_S,
  STRIKE_S,
  strikeAt,
  strikeBranches,
  strikeLight,
  strikeRun,
  type Ambience,
  type AmbienceStrike,
} from "@sidereal/sim/ambience";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { boltStand, createAreaBolt, type AreaBoltNow } from "./area-bolt";
import { createAreaFog, type FogLight } from "./area-fog";
import { createAreaNoise } from "./area-noise";
import { createAreaSky } from "./area-sky";
import { createAreaWisps, type FogBody } from "./area-wisps";
import { createFogFlow, type FogFlow, type FogMotion } from "./fog-flow";
import { fogStir, type FogHull } from "./fog-stir";
import { createFogStream } from "./fog-stream";
import type { AreaLight } from "./jump-light";
import { createViewAxes } from "./jump-wave-pass";
import { rockPlace } from "./rock-place";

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
  readonly rocks?: readonly FogBody[];
  readonly ships?: readonly FogBody[];
  /** How the fog answers to what moves in it, and the hulls that are drawn, the own one too. */
  readonly motion?: FogMotion;
  readonly hulls?: readonly FogHull[];
}
export interface AreaView {
  readonly ambience: Ambience;
  /** The sky of the system behind the moving one: shares that add up to 1. */
  readonly still: readonly { id: string; weight: number }[];
  readonly light: AreaLight;
  /** The strike of now, for what shows or sounds with it. */
  readonly strike?: AreaStrike;
}
/** A place in the system: metres, height over the plane of the ships, and seconds after the strike began. */
export interface StrikePoint {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly atS: number;
}
export interface AreaStrike extends AmbienceStrike {
  /** The time of day at which it began, in seconds, and how long it is seen. */
  readonly startS: number;
  readonly lengthS: number;
  /** How bright it is now, 0 to 1. With `calm` it only swells and fades, for "fewer flashes". */
  readonly light: number;
  readonly calm: boolean;
  /** How bright this storm strikes at the most. */
  readonly brightness: number;
  /** Its middle, metres in the system. */
  readonly x: number;
  readonly y: number;
  readonly height: number;
  /** The way of the crack and its arms, as straight lines; what is drawn winds round them. */
  readonly way: readonly [StrikePoint, StrikePoint];
  readonly branches: readonly (readonly [StrikePoint, StrikePoint])[];
}
/** Seconds in which fog and sky come in once they are built, when the ship is in them already. */
const COME_IN_S = 1.6;
/** A near strike runs through the fog this far below the ships. A far one is this far away. Half their length. */
const DEPTH_M = 38,
  FAR_M = 1200,
  NEAR_SIZE_M = 125,
  FAR_SIZE_M = FAR_M * 0.55;
export function createAreaView(scene: Scene, root: TransformNode) {
  let region: SpaceRegion | undefined,
    at = prepareAmbience(undefined),
    any = false,
    noise: BaseTexture | undefined,
    sky: ReturnType<typeof createAreaSky> | undefined,
    fog: ReturnType<typeof createAreaFog> | undefined,
    bolt: ReturnType<typeof createAreaBolt> | undefined,
    wisps: ReturnType<typeof createAreaWisps> | undefined,
    flow: FogFlow | undefined,
    flowMotion: FogMotion = "off",
    stream: ReturnType<typeof createFogStream> | undefined,
    strikes = -1,
    lies = { along: Vector3.Zero(), across: Vector3.Zero() },
    lines: Pick<AreaStrike, "way" | "branches"> | undefined,
    warmed = false,
    skyIn = 0,
    fogIn = 0,
    flowIn = 0;
  const stir = fogStir(scene);
  const glide = createAmbienceGlide(),
    toStrike = new Vector3(),
    center = new Vector3(),
    stood = new Vector3(),
    from = new Vector3(),
    axes = createViewAxes(),
    stone = rockPlace(scene);
  const picture = () => (noise ??= createAreaNoise(scene));
  const theSky = () => (sky ??= createAreaSky(scene, root, picture()));
  const theFog = () => (fog ??= createAreaFog(scene, root, picture()));
  const theWisps = () => (wisps ??= createAreaWisps(scene, root, picture()));
  const theBolt = () => (bolt ??= createAreaBolt(scene, root, picture()));
  const theStream = () => (stream ??= createFogStream(scene, root, picture()));
  /** Built anew when the setting changes. Undefined: off, or the card cannot. */
  function theFlow(motion: FogMotion) {
    if (motion !== flowMotion) {
      flow?.dispose();
      flow =
        motion === "off" ? undefined : createFogFlow(scene, motion, picture());
      flowMotion = motion;
      flowIn = 0;
    }
    return flow;
  }
  /** One picture of the moving fog. What is drawn afterwards reads it. */
  function moveFog(f: AreaFrame, ambience: Ambience) {
    const { fog } = ambience,
      // Set by the kind of field; a fog that says nothing is a middling one.
      heavy = fog as typeof fog & { weight?: number; healS?: number },
      now = theFlow(f.motion ?? "off");
    stir.set(!!now && !now.failed);
    if (!now || !theStream().ready()) return;
    const wind = {
        x: -fog.driftMs,
        z: fog.driftMs * 0.6,
      },
      rocks = (f.rocks ?? []).map(({ x, z, radius }) => ({
        ...{ x: f.x + x, y: f.y - z, radius },
      })),
      moves = now.update({
        ...{ x: f.x, y: f.y, dt: f.dt },
        weight: heavy.weight ?? 0.5,
        healS: heavy.healS ?? 9,
        sources: (dt, middle) =>
          stir.take(dt, middle, f, f.hulls ?? [], rocks, wind),
      });
    if (!moves) return;
    flowIn = Math.min(1, flowIn + f.dt / COME_IN_S);
    return { body: now.body, place: now.place, share: flowIn * fogIn };
  }
  /** Where a strike is seen: somewhere in the view of its first moment, else most of them would be behind
   * one's back. A near one stands in the fog, a far one in the sky. It keeps its place in the system. */
  function place(s: AmbienceStrike, f: AreaFrame) {
    if (strikes !== s.n) {
      strikes = s.n;
      if (!f.camera) center.set(0, -DEPTH_M, -90);
      else {
        const { ahead, right, up } = axes.of(f.camera, 1.6),
          side = ((s.seed % 101) / 101 - 0.5) * 1.3,
          high = ((s.seed % 53) / 53 - 0.5) * 0.9,
          level = Math.abs(ahead.y) < 0.6;
        center
          .copyFrom(ahead)
          .addInPlace(right.scaleInPlace(side))
          .addInPlace(up.scaleInPlace(high));
        const eye = f.camera.globalPosition;
        if (level) {
          // At the helm it stands on the horizon.
          center.y = s.near ? 0.04 : Math.max(0.16, center.y);
          center.normalize().scaleInPlace(s.near ? 150 : FAR_M);
        } else
          center.scaleInPlace(
            s.near ? (eye.y + DEPTH_M) / Math.max(0.2, -center.y) : FAR_M,
          );
        center.addInPlace(eye);
      }
      from.set(f.x, 0, -f.y);
      stood.copyFrom(center);
      lies = boltStand(
        center,
        f.camera?.globalPosition ?? Vector3.ZeroReadOnly,
        s.seed,
        s.near ? NEAR_SIZE_M : FAR_SIZE_M,
      );
      // Where a point of the crack is in the system: `u` along its way, `v` sideways.
      const point = (u: number, v: number, atS: number): StrikePoint => ({
        x: f.x + center.x + lies.along.x * u + lies.across.x * v,
        y: f.y - center.z - lies.along.z * u - lies.across.z * v,
        height: center.y + lies.along.y * u + lies.across.y * v,
        atS,
      });
      lines = {
        way: [point(-1, 0, 0), point(1, 0, STRIKE_RUN_S)],
        branches: strikeBranches(s.seed).map((b) => [
          point(b.from, 0, b.atS),
          point(b.from + b.length, b.length * b.slope, b.endS),
        ]),
      };
      if (s.near)
        for (const [i, [a, b]] of [lines.way, ...lines.branches].entries())
          stir.blast(a.x, a.y, i ? 4 : 7, i ? 0.4 : 0.75, b);
    }
    // The scene goes with the ship.
    center.copyFrom(stood).addInPlace(from).addInPlaceFromFloats(-f.x, 0, f.y);
  }
  /** Towards the strike as a hull sees it: from the side and a little from above, for a camera that looks down. */
  function hullFlash() {
    const l = Math.hypot(center.x, center.z) || 1;
    return { x: (center.x / l) * 0.86, y: 0.5, z: (center.z / l) * 0.86 };
  }
  /** One thing in each picture, long before the edge of an area. True when nothing is left. */
  function prepare(motion: FogMotion) {
    if (!noise) return void picture();
    if (!sky) return void theSky();
    if (!sky.ready()) return;
    if (!fog) return void theFog();
    if (!fog.ready()) return;
    if (!wisps) return void theWisps();
    if (!wisps.ready()) return;
    if (!bolt) return void theBolt();
    if (!bolt.ready()) return;
    if (motion !== "off") {
      if (!stream) return void theStream();
      if (!stream.ready()) return;
      const now = theFlow(motion);
      if (now && !now.failed && !now.ready()) return;
    }
    warmed = true;
    enqueueWebGPUPipelinePrewarm(
      scene,
      [sky, fog, wisps, bolt, stream].flatMap((part) => part?.mesh ?? []),
      "scene",
    );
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
      if (any && f.quiet && !warmed) prepare(f.motion ?? "off");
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
      const clock = Date.now() / 1000,
        struck = f.hidden ? undefined : strikeAt(ambience.storm, clock),
        bright = struck
          ? strikeLight(struck, f.reducedFlash) * ambience.storm.brightness
          : 0,
        hue = ambience.storm.color;
      const eye = f.camera?.globalPosition ?? Vector3.ZeroReadOnly;
      if (struck) {
        place(struck, f);
        center.subtractToRef(eye, toStrike).normalize();
      }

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
          ...{ direction: toStrike, light: bright, hue },
        },
        flashes: ambience.storm.perMinute > 0 ? (f.reducedFlash ? 0.35 : 1) : 0,
      });
      if (bright > 0) theBolt();
      const now: AreaBoltNow | undefined = struck && {
        ...{ center, seed: struck.seed, hue, ...lies },
        size: struck.near ? NEAR_SIZE_M : FAR_SIZE_M,
        run: strikeRun(struck.age),
        light:
          bright * (struck.near ? 1 : 0.85) * Math.max(moving * skyIn, fogIn),
      };
      bolt?.update(f.camera, now);
      const moved = showsFog && fogIn ? moveFog(f, ambience) : undefined,
        lit = struck && {
          ...{ x: center.x, y: center.y, z: center.z, light: bright, hue },
          near: struck.near,
        };
      if (!moved) stir.set(false);
      if (!showsFog) {
        flow?.forget();
        flowIn = 0;
      }
      fog?.update(showsFog ? fogIn : 0, f.camera, {
        ...{ fog: ambience.fog, x: f.x, y: f.y, age: f.age, lights: f.lights },
        ...{ strike: lit, flow: moved },
      });
      if (fog)
        stream?.update(moved?.share ?? 0, f.camera, flow, {
          ...{ fog: ambience.fog, place: fog.place },
          ...{ lights: f.lights, strike: lit },
        });
      if (showsFog && fog && f.rocks?.length)
        theWisps().update(fogIn, f.camera, {
          ...{ fog: ambience.fog, place: fog.place, strike: hue },
          ...{ rocks: f.rocks, ships: f.ships, light: bright, flow: moved },
        });
      else wisps?.mesh.setEnabled(false);
      stone.share = showsFog
        ? fogIn * Math.min(1, ambience.fog.density * 1.3)
        : 0;
      if (stone.share) {
        stone.rim = [...ambience.fog.glow];
        const lit = bright * (struck?.near ? 0.55 : 0.25);
        stone.strike = [hue[0] * lit, hue[1] * lit, hue[2] * lit];
        const at_ = struck?.near ? center : toStrike.scale(95);
        stone.strikeAt = [at_.x, at_.y + (struck?.near ? 30 : 0), at_.z];
      }
      return {
        ambience,
        still: still.length ? still : [{ id: "deep-space", weight: 1 }],
        light: {
          key: ambience.light.key,
          ambient: ambience.light.ambient,
          tint: ambience.light.ambientTint,
          flash: bright * (struck?.near ? 0.5 : 0.2),
          // On a hull its colour is paler, so that the paint is still known.
          hue: [
            0.35 + hue[0] * 0.65,
            0.35 + hue[1] * 0.65,
            0.35 + hue[2] * 0.65,
          ],
          from: hullFlash(),
        },
        // Where it is seen is also where it is heard.
        strike: struck && {
          ...{ ...struck, ...lines!, light: bright, calm: f.reducedFlash },
          ...{ startS: clock - struck.age, lengthS: STRIKE_S },
          brightness: ambience.storm.brightness,
          ...{ x: f.x + center.x, y: f.y - center.z, height: center.y },
        },
      };
    },
    /** How much of the sky of the system is seen (review, tests). */
    get built() {
      return { sky: !!sky, fog: !!fog, warmed };
    },
    dispose() {
      sky?.dispose();
      fog?.dispose();
      wisps?.dispose();
      flow?.dispose();
      stream?.dispose();
      bolt?.dispose();
      noise?.dispose();
    },
  };
}
