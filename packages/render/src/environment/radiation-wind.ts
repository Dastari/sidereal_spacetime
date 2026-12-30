/**
 * What the radiation of a star looks like outside (#3151): charged particles that stream from it past the ship
 * and round its field, and the light of the star in the empty space behind them. Everything follows one number,
 * the dose, 0 at the edge of the radiation and 1 right over the star. Both meshes are off outside of it.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import { starLook, starRadiation, type Rgb } from "@sidereal/content/stars";
import { radiationShare } from "@sidereal/sim/stellar-radiation";
import { setMeshRole } from "../mesh-roles";
import { useNativeShaders } from "../native-shaders";
import { qualityOf } from "../quality-presets";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import type { SpaceBodyState } from "./index";
import * as shaders from "./radiation-wind-shaders";

/** Ribbons, and the pieces of each: it bends round the field. */
const RIBBONS = 2600,
  PIECES = 6,
  /** After so many turns every ribbon is where it began. */
  TURNS = 64,
  /** After so many metres every size of the space fits again. */
  WRAP_M = 65536,
  /** Of the full dose in a second: it never comes in one step. */
  PACE = 0.8;

/** From 0 at the edge to 1 right over the star: the same share as in `starHazard`. */
export function starDose(
  star: Pick<SpaceBodyState, "x" | "y" | "appearance" | "star"> | undefined,
  at: { x: number; y: number },
) {
  const own = star && starRadiation(star.appearance, star.star);
  if (!own) return 0;
  const share = radiationShare(
    Math.hypot(at.x - star.x, at.y - star.y),
    own.reachM,
  );
  return Math.min(1, share * own.intensity);
}
/** Two sizes of the filled space for a view of so many metres, and how much each is seen. Each changes only
 * while nothing is seen of it, so that zooming never makes the streams jump. */
export function streamBoxes(metres: number): [number, number, number, number] {
  const z = Math.log2(Math.max(8, metres)),
    even = 2 * Math.round(z / 2),
    odd = 2 * Math.round((z - 1) / 2) + 1;
  return [
    ...([2 ** even, Math.max(0, 1 - Math.abs(z - even))] as const),
    ...([2 ** odd, Math.max(0, 1 - Math.abs(z - odd))] as const),
  ];
}

export interface RadiationFrame {
  readonly x: number;
  readonly y: number;
  readonly dt: number;
  /** Seconds, standing still for calm motion. */
  readonly age: number;
  /** Seen from the ship, in the middle of what is looked at. */
  readonly target: Vector3;
  readonly viewHalfExtent: number;
  readonly aspect: number;
  readonly heading: number;
  /** The deck is seen from above without its roof: nothing may fly over it. */
  readonly aboard: boolean;
  /** Length and width of the own ship. */
  readonly hull?: { readonly lengthM: number; readonly widthM: number };
  /** Its field stands. */
  readonly shield: boolean;
  readonly reducedMotion: boolean;
  readonly reducedFlash: boolean;
  /** Nothing of ordinary space is in the picture. */
  readonly hidden: boolean;
}
/** For the picture on the screen (`screen-effects`). */
export interface RadiationNow {
  readonly dose: number;
  readonly colour: Rgb;
  /** The star, in the scene. */
  readonly at: Vector3;
}

function material(
  scene: Scene,
  name: string,
  glsl: { vertexSource: string; fragmentSource: string },
  native: { vertexSource: string; fragmentSource: string },
  attributes: readonly string[],
  uniforms: readonly string[],
) {
  const own = useNativeShaders(scene),
    made = new ShaderMaterial(name, scene, own ? native : glsl, {
      shaderLanguage: own ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
      attributes: [...attributes],
      uniforms: [...uniforms],
      needAlphaBlending: true,
    });
  made.alphaMode = Constants.ALPHA_ADD;
  made.disableDepthWrite = true;
  made.backFaceCulling = false;
  return made;
}
function sheet(scene: Scene, name: string, order: number) {
  const mesh = setMeshRole(new Mesh(name, scene), "environment");
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.alphaIndex = order;
  mesh.setEnabled(false);
  return mesh;
}
function ribbons(mesh: Mesh) {
  const row = (PIECES + 1) * 2,
    position = new Float32Array(RIBBONS * row * 3),
    grain = new Float32Array(RIBBONS * row * 4),
    indices = new Uint32Array(RIBBONS * PIECES * 6);
  // Even in space and in rank: every part of them fills the box.
  const even = (i: number, step: number) => (0.5 + i * step) % 1;
  let v = 0,
    n = 0;
  for (let i = 0; i < RIBBONS; i++) {
    const own = [
      even(i, 0.8191725134),
      even(i, 0.6710436067),
      even(i, 0.5497004779),
      even(i, 0.6180339887),
    ];
    for (let k = 0; k <= PIECES; k++)
      for (const side of [-1, 1]) {
        position.set([k / PIECES, side, i / RIBBONS], v * 3);
        grain.set(own, v * 4);
        if (k < PIECES && side < 0)
          indices.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], n++ * 6);
        v++;
      }
  }
  mesh.setVerticesData("position", position);
  mesh.setVerticesData("grain", grain, false, 4);
  mesh.setIndices(indices);
}

export function createRadiationWind(scene: Scene) {
  const streams = sheet(scene, "radiation-streams", Number.MAX_VALUE),
    // After the stars (-3) and before the sky of an area.
    glow = sheet(scene, "radiation-glow", -2.5);
  ribbons(streams);
  glow.setVerticesData("position", [-1, -1, 0, 3, -1, 0, -1, 3, 0]);
  glow.setIndices([0, 1, 2]);
  const streamPaint = material(
      ...([scene, "radiation-streams"] as const),
      {
        vertexSource: shaders.streamVertex,
        fragmentSource: shaders.streamFragment,
      },
      {
        vertexSource: shaders.streamVertexWGSL,
        fragmentSource: shaders.streamFragmentWGSL,
      },
      ...([["position", "grain"], shaders.STREAM_UNIFORMS] as const),
    ),
    glowPaint = material(
      ...([scene, "radiation-glow"] as const),
      {
        vertexSource: shaders.glowVertex,
        fragmentSource: shaders.glowFragment,
      },
      {
        vertexSource: shaders.glowVertexWGSL,
        fragmentSource: shaders.glowFragmentWGSL,
      },
      ...([["position"], shaders.GLOW_UNIFORMS] as const),
    );
  streams.material = streamPaint;
  glow.material = glowPaint;
  // One vector each: a frame makes nothing new.
  const bind = (paint: ShaderMaterial, names: readonly string[]) =>
    Object.fromEntries(
      names
        .filter((name) => name !== "viewProjection")
        .map((name) => {
          const value = new Vector4();
          paint.setVector4(name, value);
          return [name, value];
        }),
    ) as Record<string, Vector4>;
  const s = bind(streamPaint, shaders.STREAM_UNIFORMS),
    g = bind(glowPaint, shaders.GLOW_UNIFORMS);
  let ready = false,
    disposed = false,
    shown = 0,
    turns = 0;
  void Promise.all(
    [streams, glow].map((mesh) => mesh.material!.forceCompilationAsync(mesh)),
  )
    .then(() => {
      if (disposed) return;
      ready = true;
      for (const mesh of [streams, glow])
        enqueueWebGPUPipelinePrewarm(scene, mesh, "scene");
    })
    .catch(() => undefined);
  const forward = new Vector3(),
    right = new Vector3(),
    above = new Vector3(),
    at = new Vector3();
  let now: RadiationNow | undefined;
  return {
    meshes: [streams, glow],
    get ready() {
      return ready;
    },
    get now() {
      return now;
    },
    update(
      star: SpaceBodyState | undefined,
      camera: Camera | null,
      f: RadiationFrame,
    ) {
      const goal = f.hidden ? 0 : starDose(star, f);
      shown = f.hidden
        ? 0
        : shown + Math.max(-PACE * f.dt, Math.min(PACE * f.dt, goal - shown));
      if (!shown && !now) return;
      const look =
          shown > 0.0005 && star && starLook(star.appearance, star.star),
        on = !!look && ready && !!camera;
      streams.setEnabled(on);
      glow.setEnabled(on);
      now = undefined;
      if (!look || !star) {
        shown = 0;
        return;
      }
      at.set(star.x - f.x, star.height, f.y - star.y);
      now = { dose: shown, colour: look.corona, at };
      if (!on || !camera) return;
      const { sort, own } = look,
        quality = qualityOf(scene),
        // The dose falls quickly from the star outwards; the eye must see it grow all the way.
        e = shown ** 0.47,
        eye = camera.globalPosition,
        tan = Math.tan(camera.fov / 2),
        dense = sort === "sun" ? 1 : 1.15,
        pace = 0.62 + 0.38 * own.pace;
      const m = camera.getViewMatrix().m,
        ahead = scene.useRightHandedSystem ? -1 : 1;
      right.set(m[0]!, m[4]!, m[8]!);
      above.set(m[1]!, m[5]!, m[9]!);
      forward.set(m[2]! * ahead, m[6]! * ahead, m[10]! * ahead);
      // Seen flat, as from the helm, the picture goes far ahead.
      const flat = 1 - Math.min(1, Math.abs(forward.y) * 1.25),
        across = Math.max(1, f.aspect) * f.viewHalfExtent * 2.3,
        metres = Math.max(across, 24) + flat * 190,
        boxes = streamBoxes(metres);
      s.eye!.set(
        ...([eye.x, eye.y, eye.z] as const),
        (2 * tan) / Math.max(1, scene.getEngine().getRenderHeight()),
      );
      s.star!.set(at.x, at.y, at.z, sort === "black-hole" ? 0.6 : 0);
      s.boxes!.set(...boxes);
      s.middle!.set(
        f.target.x + forward.x * metres * 0.3 * flat,
        // From above the greater part lies below the ship, and some of it passes over.
        f.aboard ? -metres * 0.2 - 2 : -metres * 0.07,
        f.target.z + forward.z * metres * 0.3 * flat,
        f.aboard ? -1.5 : 1e5,
      );
      const wild = f.reducedFlash ? 0 : 0.4 + 0.5 * look.wild;
      s.drift!.set(
        ((f.x % WRAP_M) + WRAP_M) % WRAP_M,
        wild,
        ((-f.y % WRAP_M) + WRAP_M) % WRAP_M,
        f.age % 3600,
      );
      const travel = 0.85;
      turns =
        (turns +
          (f.dt * (0.42 + 1.05 * e) * pace * (f.reducedMotion ? 0.12 : 1)) /
            travel) %
        TURNS;
      s.flow!.set(
        ...([turns, travel, 0.05 + 0.085 * e] as const),
        Math.min(1, (0.08 + 0.92 * e ** 1.25) * dense) *
          (quality.particles ? 1 : 0.45),
      );
      s.look!.set(
        (0.8 + 0.75 * e) * (own.pace < 0.6 ? 1.6 : 1),
        0.8 + 0.8 * e,
        sort === "neutron" || sort === "pulsar" ? 0.011 : 0.0045,
        // Close to the camera one would be a beam that covers half a ship.
        (1.1 + 1.1 * e) *
          Math.max(1, scene.getEngine().getRenderHeight() / 900),
      );
      const hull = f.hull,
        long = (hull?.lengthM ?? 14) / 2,
        broad = (hull?.widthM ?? 10) / 2;
      s.hull!.set(
        long * 1.18 + 2.5,
        // From above it is a pillar: what flies high over the ship is seen to go round it as well.
        5 + broad * 0.35 + (1 - flat) * metres,
        broad * 1.18 + 2.5,
        // Without a field they come close to the hull, but never into open rooms.
        f.shield || f.aboard ? 1 : 0.35,
      );
      s.course!.set(-Math.sin(f.heading), -Math.cos(f.heading), 0, 0);
      s.body!.set(...look.corona, 0);
      s.hot!.set(...look.core, 0);
      // Fewer of them on weak machines: the end of the list is not even sent.
      const count =
        Math.ceil(RIBBONS * Math.min(1, s.flow!.w * 1.05)) * PIECES * 6;
      const part = streams.subMeshes[0] as SubMesh | undefined;
      if (part && part.indexCount !== count) part.indexCount = count;

      g.forward!.set(forward.x, forward.y, forward.z, 0);
      const w = tan * f.aspect;
      g.right!.set(right.x * w, right.y * w, right.z * w, 0);
      g.above!.set(above.x * tan, above.y * tan, above.z * tan, 0);
      const dx = at.x - eye.x,
        dy = at.y - eye.y,
        dz = at.z - eye.z,
        far = Math.max(1, Math.hypot(dx, dy, dz));
      g.toStar!.set(dx / far, dy / far, dz / far, f.age % 3600);
      g.light!.set(
        (0.12 + 0.6 * e) * (1.7 - 0.7 * flat),
        0.08 + 0.6 * e,
        // Round a black hole the ways are bent: straight rays would cross them.
        sort === "black-hole" ? 0.25 : 0.95,
        quality.effects ? 2 : 1,
      );
      g.deep!.set(...look.deep, 0.02 + 0.1 * e * e);
      g.body!.set(...look.corona, 0);
    },
    /** Nothing of space is drawn. */
    rest() {
      shown = 0;
      now = undefined;
      for (const mesh of [streams, glow]) mesh.setEnabled(false);
    },
    dispose() {
      disposed = true;
      for (const mesh of [streams, glow]) mesh.dispose(false, true);
    },
  };
}
