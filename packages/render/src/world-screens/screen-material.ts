/**
 * The one material of every display in the world: monitors, pages of the interface,
 * maps on a wall. From afar it is a calm lit picture. The nearer the player's camera,
 * the more it is a screen: the room moves in its glass, lines run across it, a camera
 * picture rolls and has grain, and at last one sees the cells of the panel.
 *
 *   const glass = createScreenMaterial(scene, "name", { widthM, heightM, picture });
 *   mesh.material = glass.material;   // u to the right, v up, front side
 *   glass.show("no-signal");
 *
 * Whoever has no mesh yet takes `screenFace`: glass, and its light on wall and floor.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { keepForScene } from "../molded-plastic";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { ScreenShape } from "@sidereal/content/world-screens";
import { setMeshRole } from "../mesh-roles";

/** `idle`: nobody uses it, dimmed. `broken`: cracked, with a last dead band. */
export type ScreenMode = "on" | "idle" | "no-signal" | "broken" | "off";
const MODES: readonly ScreenMode[] = [
  "on",
  "idle",
  "no-signal",
  "broken",
  "off",
];
/** Its light on what is beside it, for each of them. */
const LIGHT: Record<ScreenMode, number> = {
  on: 1,
  idle: 0.5,
  "no-signal": 0.6,
  broken: 0.12,
  off: 0,
};
type Rgb = readonly [r: number, g: number, b: number];

/** How a picture is toned: the colours of what is dark and bright in it, how much of
 * its own colour is left, its contrast, and how strong the lines of the panel are. */
export interface ScreenTone {
  colour: number;
  dark: Rgb;
  light: Rgb;
  /** 0..1 */
  lines: number;
  contrast: number;
  /** How much darker it is at the very edge, 0..1. */
  edge?: number;
}
/** A page is shown as it was drawn. */
export const PAGE_TONE: ScreenTone = {
  colour: 1,
  dark: [0.012, 0.022, 0.05],
  light: [0.75, 0.88, 1],
  lines: 0.35,
  contrast: 1.04,
  edge: 0.15,
};
/** Rectangle on a glass, 0..1 from its top left. */
export interface GlassPart {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const WHOLE: GlassPart = { x: 0, y: 0, w: 1, h: 1 };

const vertexSource = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
uniform mat4 worldView;
varying vec2 vAt;
varying vec3 vToEye;
void main() {
  vAt = uv;
  vec4 seen = worldView*vec4(position,1.0);
  vec3 eye = -seen.xyz;
  // In the frame of the glass: x to the right, y up, z out of it.
  vToEye = vec3(dot(worldView[0].xyz,eye),dot(worldView[1].xyz,eye),dot(worldView[2].xyz,eye));
  gl_Position = worldViewProjection*vec4(position,1.0);
}`;
/** `state`: mode, break-up after a switch, seconds, brightness. `look`: colour left,
 * lines, contrast, 1 for a page: it keeps its alpha and has no grain. `cells`: of the panel across
 * and up, metres of the whole glass. `area`: this part of the glass. */
const fragmentSource = `precision highp float;
varying vec2 vAt;
varying vec3 vToEye;
uniform sampler2D picture;
uniform sampler2D previous;
uniform float fading;
uniform vec4 state;
uniform vec4 look;
uniform vec4 cells;
uniform vec4 area;
uniform vec3 dark;
uniform vec3 light;
uniform float edge;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx)*0.1031);
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float is(float mode) { return 1.0-step(0.5,abs(state.x-mode)); }
// Lines that run out from where it was hit, and a few across them.
float cracks(vec2 p) {
  float away = length(p);
  float turn = atan(p.y,p.x)*1.5915;
  // Each ray has its own length and a small kink.
  float ray = floor(mod(turn,10.0));
  float off = abs(fract(turn+0.05*sin(away*5.0+ray*2.4))-0.5);
  float rays = 1.0-smoothstep(0.0,0.03/(0.25+away*3.5),off);
  rays *= step(away,0.35+1.3*hash(vec2(ray,3.0)));
  // Straight pieces from ray to ray, and not between all of them.
  float gap = floor(mod(turn+0.5,10.0));
  float chord = away*cos((fract(turn+0.5)-0.5)*0.628);
  float ring = abs(fract(chord*3.0+0.5*hash(vec2(gap,7.0)))-0.5);
  float rings = (1.0-smoothstep(0.0,0.035,ring))*(1.0-smoothstep(0.35,0.6,away));
  rings *= step(0.4,hash(vec2(gap,floor(chord*3.0)+11.0)));
  return clamp(rays+rings*0.7+1.0-smoothstep(0.02,0.05,away),0.0,1.0);
}
void main() {
  vec2 glassAt = area.xy+vec2(vAt.x,1.0-vAt.y)*area.zw;
  // Pixels of the player for a metre of the glass: from a room away 60, close by 200.
  vec2 metres = fwidth(glassAt*cells.zw);
  float close = smoothstep(55.0,150.0,1.0/max(max(metres.x,metres.y),0.0001));
  float camera = 1.0-look.w;
  vec2 cell = vAt*cells.xy;
  vec2 size = fwidth(cell);
  // How many cells of the panel are in a pixel of the player: they show from 3 pixels on.
  float fine = max(size.x,size.y);
  float near = 1.0-smoothstep(0.18,0.42,fine);
  vec2 row = floor(cell);
  float beat = floor(state.z*3.0);
  float grain = hash(row+beat*17.0);

  // After a switch the picture tears into bands that slide back.
  vec2 at = vAt;
  float band = hash(vec2(floor(at.y*13.0),floor(state.z*3.0)));
  at.x = fract(at.x+state.y*(band-0.5)*0.4*step(0.45,band));
  vec4 seen = texture2D(picture,at);
  if (fading > 0.0) seen = mix(seen,texture2D(previous,at),fading);
  float grey = dot(seen.rgb,vec3(0.3,0.59,0.11));
  vec3 tinted = mix(dark,light,smoothstep(0.0,0.85,grey));
  vec3 color = mix(tinted,seen.rgb+dark*(1.0-grey),look.x);
  color = clamp((color-0.5)*look.z+0.51,0.0,1.0);
  color += (grain-0.5)*(0.04+0.07*close)*camera+state.y*0.08*light;
  // Lines across it while each of them is some pixels high, and a soft bar that
  // wanders up a camera picture.
  float lines = vAt.y*66.0;
  float seenLines = close*(1.0-smoothstep(0.16,0.34,fwidth(lines)));
  color *= 1.0-look.y*0.30*seenLines*(0.5+0.5*cos(lines*6.2832));
  float roll = 1.0-smoothstep(0.0,0.16,abs(fract(vAt.y-state.z*0.07)-0.5));
  color *= 1.0+0.16*roll*close*camera;
  float alpha = mix(1.0,seen.a,look.w);

  float idle = is(1.0), none = is(2.0), broken = is(3.0), off = is(4.0);
  float bar = 1.0-smoothstep(0.0,0.14,abs(fract(vAt.y+state.z*0.09)-0.5));
  color = mix(color,color*0.5+dark*0.4,idle);
  color = mix(color,mix(dark,light,0.09+0.10*grain+0.08*bar),none);
  vec2 hit = (glassAt-vec2(0.63,0.42))*cells.zw/max(cells.w,0.01);
  float crack = cracks(hit);
  // What still glows of it: two thin stripes from edge to edge.
  float dead = step(0.982,hash(vec2(floor(glassAt.x*90.0),5.0)));
  vec3 burst = vec3(0.012,0.016,0.03)+dead*light*0.35+crack*vec3(0.30,0.36,0.44);
  color = mix(color,burst,broken);
  color = mix(color,vec3(0.010,0.013,0.022),off);
  alpha = max(alpha,max(none,max(broken,off)));

  // The cells: dark gaps between them, and three colours in each when very near.
  float lit = 1.0-max(broken,off);
  vec2 gap = abs(fract(cell)-0.5)*2.0;
  float gaps = max(smoothstep(0.62,1.0,gap.y),0.6*smoothstep(0.62,1.0,gap.x));
  color *= 1.0+lit*near*look.y*(0.16-0.75*gaps);
  float third = fract(cell.x)*3.0;
  vec3 three = vec3(1.0-step(1.0,third),step(1.0,third)*(1.0-step(2.0,third)),step(2.0,third));
  color *= mix(vec3(1.0),0.55+three*1.2,lit*look.y*0.5*(1.0-smoothstep(0.05,0.12,fine)));

  // Darker towards the edge, in metres of the glass and not of this part.
  vec2 rim = min(glassAt,1.0-glassAt)*cells.zw/max(min(cells.z,cells.w),0.01);
  color *= 1.0-edge*(1.0-smoothstep(0.0,0.11,min(rim.x,rim.y)));
  color *= state.w;
  // The cut edge of the pane catches light at the top.
  float top = glassAt.y*cells.w;
  color += close*light*0.22*(1.0-smoothstep(0.004,0.016,top));

  // The room in the glass: two slanted soft bars that slide as the player moves,
  // clearer from near and the flatter one looks.
  vec3 toEye = normalize(vToEye);
  float flatly = pow(1.0-clamp(abs(toEye.z),0.0,1.0),3.0);
  float slant = glassAt.x*cells.z-(1.0-glassAt.y)*cells.w*0.55+toEye.x*1.6-toEye.y*0.9;
  float sheen = 1.0-smoothstep(0.0,0.34,abs(fract(slant*0.38)-0.42));
  sheen += 0.6*(1.0-smoothstep(0.0,0.05,abs(fract(slant*0.38)-0.83)));
  float shine = (0.035+0.085*close+0.10*flatly)*sheen+0.05*flatly;
  // A clear part of a page lets the picture below do this.
  gl_FragColor = vec4(color+vec3(0.80,0.90,1.0)*shine,alpha);
}`;

const lightVertex = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec4 lamp;
uniform mat4 worldViewProjection;
varying vec2 vAway;
varying vec4 vLamp;
void main() {
  vAway = uv;
  vLamp = lamp;
  gl_Position = worldViewProjection*vec4(position,1.0);
}`;
/** `vAway`: metres from the glass, sideways and along. `vLamp`: half its size, how far
 * the light reaches, and its strength; below zero it leaves out the glass itself. */
const lightFragment = `precision highp float;
varying vec2 vAway;
varying vec4 vLamp;
uniform vec4 glow;
void main() {
  float past = length(max(abs(vAway)-vLamp.xy,0.0));
  float soft = clamp(1.0-past/vLamp.z,0.0,1.0);
  float here = mix(1.0,step(0.0005,past),step(vLamp.w,0.0));
  gl_FragColor = vec4(glow.rgb*glow.w*abs(vLamp.w)*here*soft*soft*soft,1.0);
}`;
/** So far its light reaches on the wall, on the floor, and on its own frame, metres. */
const REACH_M = { wall: 0.9, floor: 1.7, frame: 0.2 };

/** The clock of all screens of a scene, and whether they stand still. */
interface Clock {
  still: boolean;
  screens: Set<{ state: Vector4 }>;
}
const clocks = new WeakMap<Scene, Clock>();
function clockOf(scene: Scene) {
  let clock = clocks.get(scene);
  if (!clock) {
    clocks.set(scene, (clock = { still: false, screens: new Set() }));
    const { screens } = clock,
      own = clock;
    scene.onBeforeRenderObservable.add(() => {
      if (!screens.size) return;
      // The numbers stay small, so that they are exact.
      const seconds = own.still ? 0 : (performance.now() / 1000) % 600;
      for (const { state } of screens) state.z = seconds;
    });
  }
  return clock;
}
/** For players who asked for less motion or fewer flashes: no grain, no bars. */
export function keepScreensStill(scene: Scene, still: boolean) {
  clockOf(scene).still = still;
}

const empty = new WeakMap<Scene, Record<"dark" | "clear", BaseTexture>>();
/** For a screen without a picture: a texture must be there. A clear one lets the
 * pictures below shine through. */
export function noPicture(scene: Scene, clear = false): BaseTexture {
  let both = empty.get(scene);
  if (!both) {
    const ends: (() => void)[] = [];
    const one = (alpha: number) => {
      const texture = RawTexture.CreateRGBATexture(
        new Uint8Array([4, 6, 12, alpha]),
        ...([1, 1, scene, false, false] as const),
        Constants.TEXTURE_NEAREST_SAMPLINGMODE,
      );
      ends.push(keepForScene(texture));
      return texture;
    };
    empty.set(scene, (both = { dark: one(255), clear: one(0) }));
    scene.onDisposeObservable.addOnce(() => {
      for (const end of ends) end();
      empty.delete(scene);
    });
  }
  return clear ? both.clear : both.dark;
}

export interface ScreenMaterialOptions {
  /** The whole glass, metres. */
  widthM: number;
  heightM: number;
  /** The part of it on this mesh. */
  part?: GlassPart;
  picture?: BaseTexture;
  /** Clear parts of the picture stay clear: camera pictures lie below. */
  seeThrough?: boolean;
  /** Drawn by the interface: no grain in it. */
  page?: boolean;
  tone?: ScreenTone;
  /** Cells of the panel up the glass. Left out: one for each two rows of the picture,
   * or 180. */
  rows?: number;
}
/** Sets properties on a brand-new material without scanning every mesh in the scene. */
function configureQuietly(material: ShaderMaterial, apply: () => void) {
  // Not `blockDirtyMechanism`: its setter marks everything when it is let go.
  const raw = material as unknown as { _blockDirtyMechanism: boolean };
  const before = raw._blockDirtyMechanism;
  raw._blockDirtyMechanism = true;
  try {
    apply();
  } finally {
    raw._blockDirtyMechanism = before;
  }
}

export function createScreenMaterial(
  scene: Scene,
  name: string,
  options: ScreenMaterialOptions,
) {
  const { widthM, heightM, part = WHOLE, seeThrough = false } = options,
    material = new ShaderMaterial(
      name,
      scene,
      useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes: ["position", "uv"],
        uniforms: [
          "worldViewProjection",
          "worldView",
          ...[
            "state",
            "look",
            "cells",
            "area",
            "dark",
            "light",
            "edge",
            "fading",
          ],
        ],
        samplers: ["picture", "previous"],
        needAlphaBlending: seeThrough,
      },
    ),
    state = new Vector4(0, 0, 0, 1),
    look = new Vector4(),
    cells = new Vector4(0, 0, widthM, heightM),
    none = noPicture(scene, seeThrough),
    clock = clockOf(scene),
    own = { state },
    isPage = options.page || seeThrough ? 1 : 0;
  let shown: BaseTexture | undefined,
    strength = 0,
    plain = false;
  configureQuietly(material, () => {
    material.backFaceCulling = false;
  });
  material.setVector4("state", state);
  material.setVector4("look", look);
  material.setVector4("cells", cells);
  material.setVector4("area", new Vector4(part.x, part.y, part.w, part.h));
  function rows(count: number) {
    cells.y = count;
    cells.x = (count * part.w * widthM) / Math.max(0.01, part.h * heightM);
  }
  function tone(next: ScreenTone) {
    const { colour, lines, contrast, dark, light, edge = 0.34 } = next;
    strength = lines;
    look.set(colour, plain ? 0 : lines, contrast, isPage);
    material.setFloat("edge", edge);
    // The shader takes two single vec3 uniforms. Arrays require a WebGPU stride.
    material.setVector3("dark", new Vector3(...dark));
    material.setVector3("light", new Vector3(...light));
  }
  function picture(next: BaseTexture | undefined) {
    if (next === shown) return;
    shown = next;
    material.setTexture("picture", next ?? none);
  }
  material.setTexture("picture", none);
  material.setTexture("previous", none);
  material.setFloat("fading", 0);
  tone(options.tone ?? PAGE_TONE);
  picture(options.picture);
  rows(options.rows ?? Math.max(24, (shown?.getSize().height ?? 360) / 2));
  clock.screens.add(own);
  material.onDisposeObservable.addOnce(() => clock.screens.delete(own));
  return {
    material,
    show(mode: ScreenMode) {
      state.x = MODES.indexOf(mode);
    },
    /** Undefined: there is none. */
    picture,
    fade(previous: BaseTexture | undefined, amount: number) {
      material.setTexture("previous", previous ?? none);
      material.setFloat("fading", clock.still ? 0 : amount);
    },
    tone,
    rows,
    /** Without the cells of the panel, for who stands close and reads small letters. */
    sharp(on: boolean) {
      plain = on;
      look.y = on ? 0 : strength;
    },
    /** 1 right after a switch to another picture, 0 when it stands. */
    tear(amount: number) {
      state.y = clock.still ? 0 : amount;
    },
    /** 0..1 */
    brightness(value: number) {
      state.w = value;
    },
    dispose: (notBoundToMesh = false) =>
      material.dispose(false, false, notBoundToMesh),
  };
}
export type ScreenMaterial = ReturnType<typeof createScreenMaterial>;

/** Bends towards who stands before it, metres in the middle of each metre of width. */
const BEND = 0.06;
const CURVE_STEPS = 12;
type GlassShape = { widthM: number; heightM: number; shape: ScreenShape };
const depthAt = ({ widthM, shape }: GlassShape, u: number) =>
  shape === "curved" ? (2 * u - 1) ** 2 * widthM * BEND : 0;
/** Where a line meets the front of a glass, in the frame of the glass: 0..1 from its
 * top left, and beyond that beside it. The same flat pieces as the mesh. */
export function glassHit(
  size: GlassShape,
  from: { x: number; y: number; z: number },
  way: { x: number; y: number; z: number },
  liftM = 0,
): { u: number; v: number; distance: number } | undefined {
  const steps = size.shape === "curved" ? CURVE_STEPS : 1;
  let nearest: { u: number; v: number; distance: number } | undefined;
  for (let i = 0; i < steps; i++) {
    const [a, b] = [i / steps, (i + 1) / steps],
      x = (a - 0.5) * size.widthM,
      z = depthAt(size, a) + liftM,
      dx = size.widthM / steps,
      dz = depthAt(size, b) + liftM - z,
      // Below zero: from the front.
      facing = way.z * dx - way.x * dz;
    if (facing >= -1e-9) continue;
    const distance = ((z - from.z) * dx - (x - from.x) * dz) / facing,
      part = (from.x + way.x * distance - x) / dx;
    if (
      distance <= 0 ||
      (i && part < 0) ||
      (i < steps - 1 && part > 1) ||
      (nearest?.distance ?? Infinity) <= distance
    )
      continue;
    nearest = {
      ...{ u: a + part / steps, distance },
      v: 0.5 - (from.y + way.y * distance) / size.heightM,
    };
  }
  return nearest;
}
/** A part of a glass as a mesh, in the frame of the glass: x to the right of who
 * looks at it, y up, z towards them. */
export function glassPart(
  scene: Scene,
  name: string,
  size: GlassShape,
  part: GlassPart = WHOLE,
  liftM = 0,
) {
  const steps = size.shape === "curved" ? CURVE_STEPS : 1,
    positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = part.x + (part.w * i) / steps,
      x = (u - 0.5) * size.widthM,
      z = depthAt(size, u);
    for (const v of [part.y + part.h, part.y]) {
      positions.push(x, (0.5 - v) * size.heightM, z + liftM);
      uvs.push(i / steps, v === part.y ? 1 : 0);
    }
    if (i) {
      const n = i * 2;
      indices.push(n - 2, n - 1, n, n, n - 1, n + 1);
    }
  }
  const mesh = setMeshRole(new Mesh(name, scene), "effect"),
    data = new VertexData();
  data.positions = positions;
  data.uvs = uvs;
  data.indices = indices;
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  return mesh;
}

export interface ScreenLightOptions {
  widthM: number;
  heightM: number;
  /** From the glass back to the wall, metres. Left out: there is no wall. */
  wallM?: number;
  /** From the middle of the glass down to the floor, metres. Left out: none. */
  floorM?: number;
  colour?: Rgb;
}
/** Its soft light on its frame, the wall behind it and the floor before it, in the
 * frame of the glass. One mesh, three flat cards, no lamp. */
export function createScreenLight(
  scene: Scene,
  name: string,
  { widthM, heightM, wallM, floorM, colour }: ScreenLightOptions,
) {
  const positions: number[] = [],
    uvs: number[] = [],
    lamps: number[] = [],
    indices: number[] = [];
  const card = (
    /** Corners around a middle: sideways, and along the card. */
    at: (side: number, along: number) => number[],
    alongs: [number, number],
    lamp: [halfSide: number, halfAlong: number, reach: number, power: number],
  ) => {
    const n = positions.length / 3,
      wide = lamp[0] + lamp[2];
    for (const along of alongs)
      for (const side of [-wide, wide]) {
        positions.push(...at(side, along));
        uvs.push(side, along);
        lamps.push(...lamp);
      }
    indices.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
  };
  const half = widthM / 2,
    high = heightM / 2,
    { wall, floor, frame } = REACH_M;
  card(
    (x, y) => [x, y, 0.006],
    [-high - frame, high + frame],
    [half, high, frame, -1.5],
  );
  if (wallM !== undefined)
    card(
      (x, y) => [x, y, -wallM + 0.012],
      [
        floorM === undefined
          ? -high - wall
          : Math.max(-floorM + 0.02, -high - wall),
        high + wall,
      ],
      // The light comes round the edge of the housing.
      [half * 0.96, high * 0.96, wall, 1],
    );
  if (floorM !== undefined)
    card(
      (x, z) => [x, -floorM + 0.014, z],
      [-(wallM ?? 0) + 0.02, floor * 1.5],
      [half * 0.7, Math.max(0.05, 0.9 - floorM * 0.3), floor, 1.1],
    );
  const mesh = setMeshRole(new Mesh(name, scene), "effect"),
    data = new VertexData();
  data.positions = positions;
  data.uvs = uvs;
  data.indices = indices;
  data.applyToMesh(mesh);
  mesh.setVerticesData("lamp", lamps, false, 4);
  mesh.isPickable = false;
  const material = new ShaderMaterial(
      name,
      scene,
      useNativeShaders(scene)
        ? lightVertexWGSL
        : { vertexSource: lightVertex, fragmentSource: lightFragment },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes: ["position", "uv", "lamp"],
        uniforms: ["worldViewProjection", "glow"],
        needAlphaBlending: true,
      },
    ),
    glow = new Vector4(...(colour ?? [0.35, 0.6, 1]), 0.3);
  // Light on a white frame comes closer to white but never past it, so the frame keeps
  // its colour and its edges.
  configureQuietly(material, () => {
    material.alphaMode = Constants.ALPHA_SCREENMODE;
    material.backFaceCulling = false;
    material.disableDepthWrite = true;
  });
  material.setVector4("glow", glow);
  mesh.material = material;
  let mode: ScreenMode = "on",
    bright = 1;
  const set = () => {
    glow.w = 0.3 * LIGHT[mode] * bright;
    mesh.isVisible = glow.w > 0;
  };
  return {
    mesh,
    show(next: ScreenMode) {
      mode = next;
      set();
    },
    /** The colour that is most on the picture. */
    colour(rgb: Rgb) {
      [glow.x, glow.y, glow.z] = rgb;
    },
    brightness(value: number) {
      bright = value;
      set();
    },
    dispose() {
      mesh.dispose();
      material.dispose(false, false, true);
    },
  };
}

export interface ScreenFaceOptions
  extends Omit<ScreenMaterialOptions, "part">, ScreenLightOptions {
  shape?: ScreenShape;
}
/** A whole display for a socket: put `root` where the middle of the glass is, its z
 * towards who looks at it. */
export function screenFace(
  scene: Scene,
  name: string,
  options: ScreenFaceOptions,
) {
  const root = new TransformNode(name, scene),
    glass = createScreenMaterial(scene, name, options),
    mesh = glassPart(scene, name, { shape: "flat", ...options }),
    light = createScreenLight(scene, `${name}:light`, options);
  mesh.material = glass.material;
  mesh.parent = light.mesh.parent = root;
  return {
    ...glass,
    root,
    mesh,
    light,
    show(mode: ScreenMode) {
      glass.show(mode);
      light.show(mode);
    },
    brightness(value: number) {
      glass.brightness(value);
      light.brightness(value);
    },
    dispose() {
      mesh.dispose();
      glass.dispose(true);
      light.dispose();
      root.dispose();
    },
  };
}
export type ScreenFace = ReturnType<typeof screenFace>;

const lightVertexWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
attribute lamp: vec4f;
uniform worldViewProjection: mat4x4f;
varying vAway: vec2f;
varying vLamp: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vAway = vertexInputs.uv;
  vertexOutputs.vLamp = vertexInputs.lamp;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying vAway: vec2f;
varying vLamp: vec4f;
uniform glow: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let past = length(max(abs(fragmentInputs.vAway) - fragmentInputs.vLamp.xy, vec2f(0.0)));
  let soft = clamp(1.0 - past / fragmentInputs.vLamp.z, 0.0, 1.0);
  let here = mix(1.0, step(0.0005, past), step(fragmentInputs.vLamp.w, 0.0));
  fragmentOutputs.color = vec4f(uniforms.glow.rgb * uniforms.glow.w * abs(fragmentInputs.vLamp.w) * here * soft * soft * soft, 1.0);
}`,
};

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
uniform worldViewProjection: mat4x4f;
uniform worldView: mat4x4f;
varying vAt: vec2f;
varying vToEye: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vAt = vertexInputs.uv;
  let seen = uniforms.worldView * vec4f(vertexInputs.position, 1.0);
  let eye = -seen.xyz;
  vertexOutputs.vToEye = vec3f(dot(uniforms.worldView[0].xyz, eye), dot(uniforms.worldView[1].xyz, eye), dot(uniforms.worldView[2].xyz, eye));
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying vAt: vec2f;
varying vToEye: vec3f;
var pictureSampler: sampler;
var picture: texture_2d<f32>;
var previousSampler: sampler;
var previous: texture_2d<f32>;
uniform fading: f32;
uniform state: vec4f;
uniform look: vec4f;
uniform cells: vec4f;
uniform area: vec4f;
uniform dark: vec3f;
uniform light: vec3f;
uniform edge: f32;
fn hash(p: vec2f) -> f32 {
  var q: vec3f = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn is(mode: f32) -> f32 {
  return 1.0 - step(0.5, abs(uniforms.state.x - mode));
}
fn cracks(p: vec2f) -> f32 {
  let away = length(p);
  let turn = atan2(p.y, p.x) * 1.5915;
  let ray = floor(((turn) - (10.0) * floor((turn) / (10.0))));
  let off = abs(fract(turn + 0.05 * sin(away * 5.0 + ray * 2.4)) - 0.5);
  var rays: f32 = 1.0 - smoothstep(0.0, 0.03 / (0.25 + away * 3.5), off);
  rays *= step(away, 0.35 + 1.3 * hash(vec2f(ray, 3.0)));
  let gap = floor(((turn + 0.5) - (10.0) * floor((turn + 0.5) / (10.0))));
  let chord = away * cos((fract(turn + 0.5) - 0.5) * 0.628);
  let ring = abs(fract(chord * 3.0 + 0.5 * hash(vec2f(gap, 7.0))) - 0.5);
  var rings: f32 = (1.0 - smoothstep(0.0, 0.035, ring)) * (1.0 - smoothstep(0.35, 0.6, away));
  rings *= step(0.4, hash(vec2f(gap, floor(chord * 3.0) + 11.0)));
  return clamp(rays + rings * 0.7 + 1.0 - smoothstep(0.02, 0.05, away), 0.0, 1.0);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let glassAt = uniforms.area.xy + vec2f(fragmentInputs.vAt.x, 1.0 - fragmentInputs.vAt.y) * uniforms.area.zw;
  let metres = fwidth(glassAt * uniforms.cells.zw);
  let close = smoothstep(55.0, 150.0, 1.0 / max(max(metres.x, metres.y), 0.0001));
  let camera = 1.0 - uniforms.look.w;
  let cell = fragmentInputs.vAt * uniforms.cells.xy;
  let size = fwidth(cell);
  let fine = max(size.x, size.y);
  let near = 1.0 - smoothstep(0.18, 0.42, fine);
  let row = floor(cell);
  let beat = floor(uniforms.state.z * 3.0);
  let grain = hash(row + beat * 17.0);
  var at: vec2f = fragmentInputs.vAt;
  let band = hash(vec2f(floor(at.y * 13.0), floor(uniforms.state.z * 3.0)));
  at.x = fract(at.x + uniforms.state.y * (band - 0.5) * 0.4 * step(0.45, band));
  var seen: vec4f = textureSample(picture, pictureSampler, at);
  if (uniforms.fading > 0.0) { seen = mix(seen, textureSample(previous, previousSampler, at), uniforms.fading); }
  let grey = dot(seen.rgb, vec3f(0.3, 0.59, 0.11));
  let tinted = mix(uniforms.dark, uniforms.light, smoothstep(0.0, 0.85, grey));
  var color: vec3f = mix(tinted, seen.rgb + uniforms.dark * (1.0 - grey), uniforms.look.x);
  color = clamp((color - 0.5) * uniforms.look.z + 0.51, vec3f(0.0), vec3f(1.0));
  color += (grain - 0.5) * (0.04 + 0.07 * close) * camera + uniforms.state.y * 0.08 * uniforms.light;
  let lines = fragmentInputs.vAt.y * 66.0;
  let seenLines = close * (1.0 - smoothstep(0.16, 0.34, fwidth(lines)));
  color *= 1.0 - uniforms.look.y * 0.30 * seenLines * (0.5 + 0.5 * cos(lines * 6.2832));
  let roll = 1.0 - smoothstep(0.0, 0.16, abs(fract(fragmentInputs.vAt.y - uniforms.state.z * 0.07) - 0.5));
  color *= 1.0 + 0.16 * roll * close * camera;
  var alpha: f32 = mix(1.0, seen.a, uniforms.look.w);
  let idle = is(1.0);
  let none = is(2.0);
  let broken = is(3.0);
  let off = is(4.0);
  let bar = 1.0 - smoothstep(0.0, 0.14, abs(fract(fragmentInputs.vAt.y + uniforms.state.z * 0.09) - 0.5));
  color = mix(color, color * 0.5 + uniforms.dark * 0.4, idle);
  color = mix(color, mix(uniforms.dark, uniforms.light, 0.09 + 0.10 * grain + 0.08 * bar), none);
  let hit = (glassAt - vec2f(0.63, 0.42)) * uniforms.cells.zw / max(uniforms.cells.w, 0.01);
  let crack = cracks(hit);
  let dead = step(0.982, hash(vec2f(floor(glassAt.x * 90.0), 5.0)));
  let burst = vec3f(0.012, 0.016, 0.03) + dead * uniforms.light * 0.35 + crack * vec3f(0.30, 0.36, 0.44);
  color = mix(color, burst, broken);
  color = mix(color, vec3f(0.010, 0.013, 0.022), off);
  alpha = max(alpha, max(none, max(broken, off)));
  let lit = 1.0 - max(broken, off);
  let gap = abs(fract(cell) - 0.5) * 2.0;
  let gaps = max(smoothstep(0.62, 1.0, gap.y), 0.6 * smoothstep(0.62, 1.0, gap.x));
  color *= 1.0 + lit * near * uniforms.look.y * (0.16 - 0.75 * gaps);
  let third = fract(cell.x) * 3.0;
  let three = vec3f(1.0 - step(1.0, third), step(1.0, third) * (1.0 - step(2.0, third)), step(2.0, third));
  color *= mix(vec3f(1.0), 0.55 + three * 1.2, lit * uniforms.look.y * 0.5 * (1.0 - smoothstep(0.05, 0.12, fine)));
  let rim = min(glassAt, 1.0 - glassAt) * uniforms.cells.zw / max(min(uniforms.cells.z, uniforms.cells.w), 0.01);
  color *= 1.0 - uniforms.edge * (1.0 - smoothstep(0.0, 0.11, min(rim.x, rim.y)));
  color *= uniforms.state.w;
  let top = glassAt.y * uniforms.cells.w;
  color += close * uniforms.light * 0.22 * (1.0 - smoothstep(0.004, 0.016, top));
  let toEye = normalize(fragmentInputs.vToEye);
  let flatly = pow(1.0 - clamp(abs(toEye.z), 0.0, 1.0), 3.0);
  let slant = glassAt.x * uniforms.cells.z - (1.0 - glassAt.y) * uniforms.cells.w * 0.55 + toEye.x * 1.6 - toEye.y * 0.9;
  var sheen: f32 = 1.0 - smoothstep(0.0, 0.34, abs(fract(slant * 0.38) - 0.42));
  sheen += 0.6 * (1.0 - smoothstep(0.0, 0.05, abs(fract(slant * 0.38) - 0.83)));
  let shine = (0.035 + 0.085 * close + 0.10 * flatly) * sheen + 0.05 * flatly;
  fragmentOutputs.color = vec4f(color + vec3f(0.80, 0.90, 1.0) * shine, alpha);
}`,
};
