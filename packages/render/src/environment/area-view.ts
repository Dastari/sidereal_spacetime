import { qualityOf } from "../quality-presets";
/**
 * The ambience of the place where the ship is, each picture: it glides there, and the moving sky, the fog
 * and the lightning are drawn from it. Everything else in the renderer reads `now`.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { shaderBudget } from "../shader-budget";
import { spaceVista, type MovingSky } from "@sidereal/content/environment";
import {
  createAmbienceGlide,
  hasAmbience,
  prepareAmbience,
  prepareFogDensity,
  STRIKE_RUN_S,
  strikeAt,
  strikeBend,
  strikeBranches,
  strikeGlow,
  strikeLight,
  strikeRun,
  strikeTurns,
  type Ambience,
  type AmbienceStrike,
} from "@sidereal/sim/ambience";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { boltStand, createAreaBolt, type AreaBoltNow } from "./area-bolt";
import {
  createAreaFog,
  FOG_TRAILS,
  type AreaFogNow,
  type FogLight,
} from "./area-fog";
import { createAreaLies, createSeenFog } from "./area-lies";
import { createAreaNoise } from "./area-noise";
import { createAreaSky, mixSkies } from "./area-sky";
import {
  createAreaStrike,
  type ShipStrike,
  type ShipStrikeNow,
} from "./area-strike";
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
  readonly vx?: number;
  readonly vy?: number;
  readonly reducedFlash: boolean;
  readonly lights?: readonly FogLight[];
  /** Towards the sun, along the plane of the ships. */
  readonly sun?: AreaFogNow["sun"];
  readonly rocks?: readonly FogBody[];
  readonly ships?: readonly FogBody[];
  /** How the fog answers to what moves in it, and the hulls that are drawn, the own one too. */
  readonly motion?: FogMotion;
  readonly hulls?: () => readonly FogHull[];
  /** Lightning that goes for a ship in view, and the drawn ship to which one belongs. */
  readonly strikes?: readonly ShipStrike[];
  readonly rootOf?: (shipId: string) => TransformNode | undefined;
}
export interface AreaView {
  readonly ambience: Ambience;
  /** At the helm before the sky's slower change of colour. */
  readonly localFog: Ambience["fog"];
  /** The sky of the system behind the moving one: shares that add up to 1. */
  readonly still: readonly { id: string; weight: number }[];
  readonly light: AreaLight;
  /** The strike of now, for what shows or sounds with it. */
  readonly strike?: AreaStrike;
  /** Lightning that goes for a ship now, from its thin leader on. */
  readonly shipStrike?: ShipStrikeNow;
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
  readonly way: Line;
  readonly branches: readonly Line[];
}
type Line = readonly [StrikePoint, StrikePoint];
/** A piece of the glow that stays, and how bright it is at its two ends. */
interface GlowPiece {
  readonly line: Line;
  readonly ends: readonly [number, number];
}
/** Seconds in which fog and sky come in once they are built, when the ship is in them already. */
const COME_IN_S = 1.6;
/** Metres of the camera over the ships from which the fog of the areas is seen from outside. */
const FAR_FROM_M = 60;
/** A near strike runs through the fog this far below the ships, a deep one glows at the bottom of it or, at the
 * helm, this far away in it. A far one is this far away. Half their length. */
const DEPTH_M = 38,
  DEEP_M = 112,
  DEEP_AHEAD_M = 380,
  FAR_M = 1200,
  NEAR_SIZE_M = 125,
  FAR_SIZE_M = FAR_M * 0.55;
export function createAreaView(scene: Scene, root: TransformNode) {
  let region: SpaceRegion | undefined,
    at = prepareAmbience(undefined),
    densityAt = prepareFogDensity(undefined),
    farIn = 0,
    any = false,
    noise: BaseTexture | undefined,
    sky: ReturnType<typeof createAreaSky> | undefined,
    fog: ReturnType<typeof createAreaFog> | undefined,
    bolt: ReturnType<typeof createAreaBolt> | undefined,
    wisps: ReturnType<typeof createAreaWisps> | undefined,
    flow: FogFlow | undefined,
    flowMotion: FogMotion = "off",
    stream: ReturnType<typeof createFogStream> | undefined,
    goesFor: ReturnType<typeof createAreaStrike> | undefined,
    strikes = -1,
    /** The last strike was placed for an eye that looks along the plane, as at the helm. */
    along = false,
    lies = { along: Vector3.Zero(), across: Vector3.Zero() },
    lines: Pick<AreaStrike, "way" | "branches"> | undefined,
    glowing: readonly GlowPiece[] = [],
    /** Where the last strike at a ship went: its glow does not fly with the ship. */
    hitWay: { seed: number; way: readonly GlowPiece[] } | undefined,
    warmed = false,
    skyIn = 0,
    fogIn = 0,
    flowIn = 0,
    skyAge = 0,
    skyLook: MovingSky | undefined;
  const stir = fogStir(scene);
  const glide = createAmbienceGlide(),
    fogMap = createAreaLies(scene),
    seenFog = createSeenFog(),
    toStrike = new Vector3(),
    center = new Vector3(),
    inFog = new Vector3(),
    trails = Array.from({ length: FOG_TRAILS }, () => ({
      ...{ from: new Vector3(), to: new Vector3(), light: 0, endLight: 0 },
    })),
    stood = new Vector3(),
    from = new Vector3(),
    axes = createViewAxes(),
    stone = rockPlace(scene);
  const budget = shaderBudget(scene);
  const density = new WeakMap<
    SpaceRegion,
    ReturnType<typeof prepareFogDensity>
  >();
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
      now = theFlow(f.motion ?? "off");
    stir.set(!!now && !now.failed);
    if (!now || !theStream().ready()) return;
    const wind = {
        x: -fog.driftMs,
        z: fog.driftMs * 0.6,
      },
      moves = now.update({
        ...{ x: f.x, y: f.y, dt: f.dt },
        weight: fog.weight ?? 0.5,
        healS: fog.healS ?? 9,
        sources: (dt, middle) =>
          stir.take(
            dt,
            middle,
            f,
            f.hulls?.() ?? [],
            (f.rocks ?? []).map(({ x, z, radius }) => ({
              x: f.x + x,
              y: f.y - z,
              radius,
            })),
            wind,
          ),
      });
    if (!moves) return;
    flowIn = Math.min(1, flowIn + f.dt / COME_IN_S);
    return { body: now.body, place: now.place, share: flowIn * fogIn };
  }
  const theStrike = () =>
    (goesFor ??= createAreaStrike(scene, root, picture()));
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
        along = level;
        center
          .copyFrom(ahead)
          .addInPlace(right.scaleInPlace(side))
          .addInPlace(up.scaleInPlace(high));
        const eye = f.camera.globalPosition;
        if (level) {
          // At the helm it stands on the horizon.
          center.y = s.near ? 0.04 : s.deep ? -0.16 : Math.max(0.16, center.y);
          center
            .normalize()
            .scaleInPlace(s.near ? 150 : s.deep ? DEEP_AHEAD_M : FAR_M);
        } else
          center.scaleInPlace(
            s.near || s.deep
              ? (eye.y + (s.deep ? DEEP_M : DEPTH_M)) / Math.max(0.2, -center.y)
              : FAR_M,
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
      // The glow lies on the turns of the crack and is gone at both of its ends.
      const turns = strikeTurns(s.seed),
        on = (u: number, v = 0) => point(u, strikeBend(turns, u) + v, 0),
        arm = strikeBranches(s.seed)
          .slice(1, 5)
          .reduce((a, b) => (b.length > a.length ? b : a));
      glowing = [
        { line: [on(-1), on(-0.5)], ends: [0.1, 0.9] },
        { line: [on(-0.5), on(0)], ends: [0.9, 1] },
        { line: [on(0), on(0.5)], ends: [1, 0.8] },
        { line: [on(0.5), on(1)], ends: [0.8, 0] },
        {
          line: [
            on(arm.from),
            point(
              arm.from + arm.length,
              strikeBend(turns, arm.from) + arm.length * arm.slope,
              0,
            ),
          ],
          ends: [0.6, 0],
        },
      ];
      if (s.near)
        for (const [i, [a, b]] of [lines.way, ...lines.branches].entries())
          stir.blast(a.x, a.y, i ? 4 : 7, i ? 0.4 : 0.75, b);
    }
    // The scene goes with the ship.
    center.copyFrom(stood).addInPlace(from).addInPlaceFromFloats(-f.x, 0, f.y);
  }
  /** The glow that a strike leaves along these lines wanders a little and stays where it is in the system. */
  function leave(
    pieces: readonly GlowPiece[],
    light: number,
    age: number,
    f: AreaFrame,
  ) {
    trails.forEach((t, i) => {
      const piece = light > 0.004 ? pieces[i] : undefined;
      t.light = piece ? light * piece.ends[0] : 0;
      t.endLight = piece ? light * piece.ends[1] : 0;
      if (!piece) return;
      // Where two pieces meet they wander together.
      for (const [to, p, turn] of [
        [t.from, piece.line[0], i * 1.7],
        [t.to, piece.line[1], i * 1.7 + 1.7],
      ] as const)
        to.set(
          p.x - f.x + 8 * Math.sin(age * 0.7 + turn),
          p.height + 5 * Math.sin(age * 0.9 + turn * 2),
          f.y - p.y + 8 * Math.cos(age * 0.6 + turn),
        );
    });
  }
  /** Towards the strike as a hull sees it: from the side and a little from above, for a camera that looks down. */
  function hullFlash() {
    const l = Math.hypot(center.x, center.z) || 1;
    return { x: (center.x / l) * 0.86, y: 0.5, z: (center.z / l) * 0.86 };
  }
  function sideOf({ from, at }: ShipStrikeNow) {
    const x = from.x - at.x,
      z = from.z - at.z,
      l = Math.hypot(x, z) || 1;
    return { x: (x / l) * 0.86, y: 0.5, z: (z / l) * 0.86 };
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
    if (!goesFor) return void theStrike();
    if (!goesFor.ready()) return;
    if (motion !== "off" && stream) {
      if (!stream.ready()) return;
      const now = theFlow(motion);
      if (now && !now.failed && !now.ready()) return;
    }
    warmed = true;
    enqueueWebGPUPipelinePrewarm(
      scene,
      [
        ...[sky, wisps, bolt, goesFor, stream].flatMap(
          (part) => part?.mesh ?? [],
        ),
        ...fog.meshes,
        ...fog.far,
      ],
      "scene",
    );
  }
  /** A clear system may have warmed the static sky but still have no
   * moving fog. A preview never advances the flow or enables its mesh. */
  function prepareFlow(motion: FogMotion) {
    if (!noise) {
      picture();
      return false;
    }
    if (!stream) {
      theStream();
      return false;
    }
    if (!stream.ready() || budget.built()) return false;
    const now = theFlow(motion);
    return !now || now.failed || now.ready();
  }
  let warmedFlow: FogMotion = "off",
    probeAt = 0;
  return {
    // The flow programs are the same in every system. No destination data
    // is read here, and no fog mesh is activated by the warm-up.
    prepareJumpFog(motion: FogMotion) {
      if (motion === "off" || (warmedFlow === motion && flowMotion === motion))
        return true;
      if (budget.due("background")) return false;
      const started = performance.now();
      const ready = prepareFlow(motion);
      if (ready) warmedFlow = motion;
      budget.charge(started);
      return ready;
    },
    prepareArrival(
      next: SpaceRegion,
      motion: FogMotion,
      destination: { x: number; y: number },
    ) {
      if (!hasAmbience(next)) return true;
      if (budget.due()) return false;
      const started = performance.now();
      try {
        if (motion !== "off") {
          let at = density.get(next);
          if (!at) density.set(next, (at = prepareFogDensity(next)));
          if (
            at({ x: destination.x, y: destination.y, height: 0 }) > 0.002 &&
            !prepareFlow(motion)
          )
            return false;
        }
        if (!warmed) prepare(motion);
        return warmed;
      } finally {
        budget.charge(started);
      }
    },
    bindLens(
      material: import("@babylonjs/core/Materials/shaderMaterial").ShaderMaterial,
    ) {
      if (sky) sky.bindLens(material);
      else material.setFloat("areaShare", 0).setTexture("areaNoise", picture());
    },
    fogAt(x: number, y: number) {
      return any ? at({ x, y, height: 0 }).fog : undefined;
    },
    setRegion(next?: SpaceRegion) {
      region = next;
      at = prepareAmbience(next);
      densityAt = prepareFogDensity(next);
      fogMap.forget();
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
      if (any && f.quiet && !f.hidden && !budget.due("background")) {
        const motion = f.motion ?? "off";
        if (!warmed) {
          const started = performance.now();
          prepare(motion);
          budget.charge(started);
        } else if (
          motion !== "off" &&
          (warmedFlow !== motion || flowMotion !== motion) &&
          (f.vx || f.vy) &&
          performance.now() >= probeAt
        ) {
          // In ordinary flight use only the local public density function.
          // Probe twice a second, or keep going while the passes are building.
          const started = performance.now();
          if (
            densityAt({
              x: f.x + (f.vx ?? 0) * 10,
              y: f.y + (f.vy ?? 0) * 10,
              height: 0,
            }) > 0.002
          ) {
            if (prepareFlow(motion)) warmedFlow = motion;
          } else probeAt = started + 500;
          budget.charge(started);
        }
      }
      const skies = ambience.backdrop.flatMap(({ id, weight }) => {
          const sky = spaceVista(id).moving;
          return sky && weight > 0 ? [{ sky, weight }] : [];
        }),
        moving = skies.reduce((sum, { weight }) => sum + weight, 0);
      if (moving > 0)
        skyLook = mixSkies(
          skies.map((s) => ({ ...s, weight: s.weight / moving })),
        );
      skyAge = (skyAge || f.age) + f.dt * (skyLook?.speed ?? 1);
      const still =
        moving < 0.999
          ? ambience.backdrop
              .filter(({ id }) => !spaceVista(id).moving)
              .map(({ id, weight }) => ({ id, weight: weight / (1 - moving) }))
          : [];

      // The time of day, so that all who are there see the same strike.
      const clock = Date.now() / 1000,
        { perMinute, pace = perMinute } = ambience.storm,
        // At the edge the same strikes are seen, only weaker.
        stormy =
          ambience.storm.brightness * Math.min(1, perMinute / (pace || 1)),
        struck =
          f.hidden || stormy < 0.01
            ? undefined
            : strikeAt({ perMinute: pace }, clock),
        bright = struck ? strikeLight(struck, f.reducedFlash) * stormy : 0,
        glow = struck
          ? strikeGlow(struck, f.reducedFlash)
          : { light: 0, flicker: 0, along: 0 },
        // What it leaves is dim beside its flash.
        left = glow.light * 0.42 * stormy,
        hue = ambience.storm.color;
      const eye = f.camera?.globalPosition ?? Vector3.ZeroReadOnly;
      if (struck) {
        place(struck, f);
        center.subtractToRef(eye, toStrike).normalize();
      }

      // While they are built nothing is shown of them, and then they come in softly.
      const quality = qualityOf(scene);
      const showsSky = moving > 0.001 && !f.hidden,
        showsFog = ambience.fog.density > 0.002 && !f.hidden;
      const step = f.dt / COME_IN_S;
      if (showsSky && theSky().ready()) skyIn = Math.min(1, skyIn + step);
      else if (!showsSky) skyIn = 0;
      if (showsFog && theFog().ready()) fogIn = Math.min(1, fogIn + step);
      else if (!showsFog) fogIn = 0;
      // From far out one sees where the fog of the areas lies, also from outside.
      const far =
        any && region && f.camera && !f.hidden && eye.y > FAR_FROM_M
          ? region
          : undefined;
      if (far) fogMap.update(f.x, f.y, densityAt);
      const { thickest } = fogMap,
        farFog = seenFog(
          ambience.fog,
          far && thickest && at({ ...thickest, height: 0 }).fog,
          f.dt,
        );
      if (far && thickest && farFog && theFog().ready())
        farIn = Math.min(1, farIn + step);
      else farIn = 0;
      sky?.update(showsSky ? moving * skyIn : 0, eye, {
        ...{ age: skyAge, x: f.x, y: f.y },
        still: f.reducedFlash,
        look: skyLook ?? spaceVista("green-storm").moving!,
        bolt: struck && {
          direction: toStrike,
          // At the helm a deep one is seen in the clouds behind the fog.
          light: Math.max(
            bright * (struck.deep && along ? 2.4 : 1),
            left * 0.5,
            glow.flicker * 0.4,
          ),
          hue,
        },
        flashes:
          ambience.storm.perMinute > 0 ? (f.reducedFlash ? 0.25 : 0.6) : 0,
      });
      if (bright > 0) theBolt();
      const now: AreaBoltNow | undefined =
        struck && !struck.deep && bright > 0
          ? {
              ...{ center, seed: struck.seed, hue, ...lies },
              size: struck.near ? NEAR_SIZE_M : FAR_SIZE_M,
              run: strikeRun(struck.age),
              light:
                bright *
                (struck.near ? 1 : 0.85) *
                Math.max(moving * skyIn, fogIn),
            }
          : undefined;
      bolt?.update(f.camera, now);
      const aimed =
          f.strikes?.length && !f.hidden
            ? theStrike().update(f.camera, {
                ...{ strikes: f.strikes, rocks: f.rocks, x: f.x, y: f.y, hue },
                ...{ nowMs: clock * 1000, calm: f.reducedFlash },
                rootOf: f.rootOf ?? (() => undefined),
              })
            : void goesFor?.mesh.setEnabled(false),
        // Until it hits, the leader lights nothing but itself.
        hits = aimed && aimed.inS <= 0 ? aimed.light : 0;
      // A strike at a ship glows on where it was: its place is kept as it hits.
      if (aimed && aimed.inS <= 0 && hitWay?.seed !== aimed.seed) {
        const point = (p: Vector3): StrikePoint => ({
          ...{ x: f.x + p.x, y: f.y - p.z, height: p.y, atS: 0 },
        });
        hitWay = {
          seed: aimed.seed,
          way: [
            {
              line: [point(aimed.from), point(aimed.at)],
              ends: [0.2, 1],
            },
          ],
        };
        const [high, hit] = hitWay.way[0]!.line;
        stir.blast(hit.x, hit.y, 6, 0.8, high);
      }
      const hitLeft = (aimed?.glow ?? 0) * 0.42;
      if (hitLeft > left && hitWay) leave(hitWay.way, hitLeft, clock % 60, f);
      else leave(struck?.near ? glowing : [], left, struck?.age ?? 0, f);
      // The flickers after it are deeper in the cloud than the strike was.
      const flickers = struck?.near && glow.flicker * 0.7 > bright;
      if (flickers)
        lies.along
          .scaleToRef(glow.along, inFog)
          .addInPlace(center)
          .addInPlaceFromFloats(0, -34, 0);
      else inFog.copyFrom(center);
      const moved =
        showsFog && fogIn && f.camera ? moveFog(f, ambience) : undefined;
      if (!moved && stir.on) stir.set(false);
      if ((!showsFog || !f.camera) && flowIn) {
        flow?.forget();
        flowIn = 0;
      }
      const shines: AreaFogNow["strike"] =
        hits > bright
          ? {
              ...{ x: aimed!.at.x, y: aimed!.at.y, z: aimed!.at.z },
              ...{ light: hits, hue, near: true },
            }
          : struck
            ? {
                ...{ x: inFog.x, y: inFog.y, z: inFog.z, hue },
                light: flickers ? glow.flicker * 0.7 : bright,
                near: struck.near || struck.deep,
                wide: struck.deep ? 7 : flickers ? 1.7 : 1,
              }
            : { x: 0, y: 0, z: 0, light: 0, hue, near: false };
      fog?.update(showsFog ? fogIn : 0, f.camera, {
        ...{ fog: ambience.fog, x: f.x, y: f.y, age: f.age, lights: f.lights },
        ...{ trails, strike: shines, flow: moved, sun: f.sun },
        far: farFog && {
          ...{ lies: fogMap, fog: farFog, shown: farIn },
          slope: far ? fogMap.slope(f.x, f.y, densityAt) : [0, 0],
        },
      });
      if (fog && (moved || stream?.mesh.isEnabled()))
        stream?.update(moved?.share ?? 0, f.camera, flow, {
          ...{ fog: ambience.fog, place: fog.place },
          ...{ lights: f.lights, strike: shines },
        });
      if (quality.fogDetail && showsFog && fog && f.rocks?.length)
        theWisps().update(fogIn, f.camera, {
          ...{ fog: ambience.fog, place: fog.place, strike: hue },
          ...{ rocks: f.rocks, ships: f.ships, flow: moved },
          light: Math.max(bright, left * 0.5),
        });
      else wisps?.mesh.setEnabled(false);
      stone.share = showsFog
        ? fogIn * Math.min(1, ambience.fog.density * 1.3)
        : 0;
      if (stone.share) {
        stone.rim = [...ambience.fog.glow];
        stone.tint = [...ambience.light.rockTint!];
        const lit = !quality.lightning
          ? 0
          : Math.max(bright, left * 0.8) * (struck?.near ? 0.55 : 0.25);
        stone.strike = [hue[0] * lit, hue[1] * lit, hue[2] * lit];
        const at_ = struck?.near ? center : toStrike.scale(95);
        stone.strikeAt = [at_.x, at_.y + (struck?.near ? 30 : 0), at_.z];
      }
      return {
        localFog: target.fog,
        ambience,
        still: still.length ? still : [{ id: "deep-space", weight: 1 }],
        light: {
          key: ambience.light.key,
          ambient: ambience.light.ambient,
          tint: ambience.light.ambientTint,
          flash: !quality.lightning
            ? 0
            : Math.max(
                bright * (struck?.near ? 0.5 : struck?.deep ? 0.08 : 0.2),
                left * 0.12,
                hits * 0.6,
              ),
          // On a hull its colour is paler, so that the paint is still known.
          hue: [
            0.35 + hue[0] * 0.65,
            0.35 + hue[1] * 0.65,
            0.35 + hue[2] * 0.65,
          ],
          from: hits > bright ? sideOf(aimed!) : hullFlash(),
        },
        shipStrike: aimed,
        // Where it is seen is also where it is heard.
        strike: struck && {
          ...{ ...struck, ...lines!, light: bright, calm: f.reducedFlash },
          ...{ startS: clock - struck.age, lengthS: struck.lastsS },
          brightness: stormy,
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
      fogMap.dispose();
      wisps?.dispose();
      flow?.dispose();
      stream?.dispose();
      bolt?.dispose();
      goesFor?.dispose();
      noise?.dispose();
    },
  };
}
