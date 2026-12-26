/** The glass of a screen in the world: camera pictures with the look of a cheap
 * monitor, and the page of the interface over them. */
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import type {
  ScreenFeedState,
  ScreenShape,
} from "@sidereal/content/world-screens";
import { setMeshRole } from "../mesh-roles";

/** How a camera picture looks: how much of its colour is left, and the colour of
 * what is dark, middle and bright in it. */
export interface FeedLook {
  colour: number;
  dark: readonly [number, number, number];
  light: readonly [number, number, number];
  /** Strength of the lines, 0..1. */
  lines: number;
  contrast: number;
}
export const FEED_LOOKS = {
  /** Full colour with a cool shadow. */
  colour: {
    colour: 1,
    dark: [0.01, 0.03, 0.09],
    light: [1, 1, 1],
    lines: 0.3,
    contrast: 1.12,
  },
  /** One colour of light, as on an old set. */
  phosphor: {
    colour: 0.12,
    dark: [0.0, 0.05, 0.03],
    light: [0.55, 1, 0.6],
    lines: 0.55,
    contrast: 1.25,
  },
  /** Blue shadows and warm lights: people and lamps stand out. */
  dusk: {
    colour: 0.62,
    dark: [0.02, 0.05, 0.22],
    light: [1, 0.86, 0.62],
    lines: 0.4,
    contrast: 1.22,
  },
} as const satisfies Record<string, FeedLook>;
export type FeedLookName = keyof typeof FEED_LOOKS;

const vertexSource = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vAt;
void main() {
  vAt = uv;
  gl_Position = worldViewProjection*vec4(position,1.0);
}`;
/** `state`: how much signal, break-up after a switch, seconds, brightness.
 * `look`: colour left, lines, contrast, rows of the camera. */
const feedSource = `precision highp float;
varying vec2 vAt;
uniform sampler2D picture;
uniform vec4 state;
uniform vec4 look;
uniform vec3 dark;
uniform vec3 light;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx)*0.1031);
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
void main() {
  vec2 at = vAt;
  float row = floor(at.y*look.w);
  // After a switch the picture tears into bands that slide back.
  float band = hash(vec2(floor(at.y*13.0),floor(state.z*9.0)));
  at.x = fract(at.x+state.y*(band-0.5)*0.5*step(0.45,band));
  vec3 seen = texture2D(picture,at).rgb;
  float grey = dot(seen,vec3(0.3,0.59,0.11));
  vec3 tinted = mix(dark,light,smoothstep(0.0,0.85,grey));
  vec3 color = mix(tinted,seen+dark*(1.0-grey),look.x);
  color = clamp((color-0.5)*look.z+0.5+0.03,0.0,1.0);
  // Three times a second and no more: grain never flickers.
  float grain = hash(vec2(floor(vAt.x*look.w*1.78),row)+floor(state.z*3.0)*17.0);
  color += (grain-0.5)*0.05;
  // Without a signal there is only dim grain and a slow bar.
  float bar = smoothstep(0.12,0.0,abs(fract(vAt.y+state.z*0.11)-0.5));
  vec3 none = mix(dark,light,0.10+0.10*grain+0.07*bar);
  color = mix(none,color,state.x);
  color += state.y*0.10*light;
  // Lines of the tube, gone where they are finer than the pixels of the player.
  float fine = fwidth(vAt.y*look.w);
  float line = 0.5+0.5*cos(6.2832*vAt.y*look.w);
  color *= 1.0-look.y*0.55*line*(1.0-smoothstep(0.3,0.75,fine));
  vec2 edge = vAt*(1.0-vAt);
  color *= mix(0.62,1.0,smoothstep(0.0,0.075,edge.x*edge.y));
  gl_FragColor = vec4(color*state.w,1.0);
}`;
const pageSource = `precision highp float;
varying vec2 vAt;
uniform sampler2D picture;
uniform vec4 state;
void main() {
  vec4 c = texture2D(picture,vAt);
  if (c.a<0.004) discard;
  gl_FragColor = vec4(c.rgb*state.w,c.a);
}`;

/** Bends towards who stands before it, metres in the middle of each metre of width. */
const BEND = 0.06;
/** A part of the glass, 0..1 from the top left, in the frame of the glass: x to
 * the right of who looks at it, y up, z towards them. */
export function glassPart(
  scene: Scene,
  name: string,
  size: { widthM: number; heightM: number; shape: ScreenShape },
  part: { x: number; y: number; w: number; h: number },
  liftM: number,
) {
  const steps = size.shape === "curved" ? 12 : 1,
    positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = part.x + (part.w * i) / steps,
      x = (u - 0.5) * size.widthM,
      z = size.shape === "curved" ? (2 * u - 1) ** 2 * size.widthM * BEND : 0;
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

/** For feeds without a picture: a texture must be there. */
export const darkTexture = (scene: Scene) =>
  RawTexture.CreateRGBATexture(
    new Uint8Array([4, 6, 12, 255]),
    ...([1, 1, scene, false, false] as const),
    Constants.TEXTURE_NEAREST_SAMPLINGMODE,
  );

const make = (scene: Scene, name: string, fragmentSource: string) => {
  const material = new ShaderMaterial(
    name,
    scene,
    { vertexSource, fragmentSource },
    {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "state", "look", "dark", "light"],
      samplers: ["picture"],
      needAlphaBlending: fragmentSource === pageSource,
    },
  );
  material.backFaceCulling = false;
  return material;
};

/** How long the break-up after a switch lasts, seconds. */
export const SWITCH_S = 0.4;
/** The part of a glass that shows one camera. */
export function createFeedGlass(scene: Scene, mesh: Mesh, none: BaseTexture) {
  const material = make(scene, mesh.name, feedSource),
    state = new Vector4(0, 0, 0, 1),
    looks = new Vector4();
  mesh.material = material;
  let shown: BaseTexture | undefined,
    broke = 0;
  material.setTexture("picture", none);
  return {
    mesh,
    look(look: FeedLook, rows: number) {
      looks.set(look.colour, look.lines, look.contrast, rows);
      material.setVector4("look", looks);
      material.setArray3("dark", [...look.dark]);
      material.setArray3("light", [...look.light]);
    },
    /** Another camera is on it now. */
    switched() {
      broke = 1;
    },
    update(
      picture: BaseTexture | undefined,
      signal: ScreenFeedState,
      frame: { dt: number; timeS: number; brightness: number; still: boolean },
    ) {
      const live = signal === "live" && !!picture;
      if (live && picture !== shown) {
        shown = picture;
        material.setTexture("picture", picture);
      } else if (!live && shown) {
        shown = undefined;
        material.setTexture("picture", none);
      }
      broke = Math.max(0, broke - frame.dt / SWITCH_S);
      state.set(
        live ? 1 : 0,
        frame.still ? 0 : broke,
        // The numbers stay small, so that they are exact.
        frame.still ? 0 : frame.timeS % 600,
        frame.brightness,
      );
      material.setVector4("state", state);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}
export function createPageGlass(scene: Scene, mesh: Mesh, page: BaseTexture) {
  const material = make(scene, mesh.name, pageSource),
    state = new Vector4(1, 0, 0, 1);
  material.setTexture("picture", page);
  mesh.material = material;
  // After the black around the rooms, before lamps and dust.
  mesh.alphaIndex = 1;
  return {
    mesh,
    brightness(value: number) {
      state.w = value;
      material.setVector4("state", state);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}
