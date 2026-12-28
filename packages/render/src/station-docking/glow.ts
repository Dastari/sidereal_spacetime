import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { shareOf } from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import {
  SHIP_OPENING_GLSL,
  SHIP_OPENING_UNIFORMS,
  bindShipOpening,
} from "../see-player";

/** All light of the lanes in one draw: no real lights, textures or glow passes. */
const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec4 color;
attribute float profile;
uniform mat4 worldViewProjection;
varying vec2 coord;
varying vec4 tint;
varying float shape;
varying vec3 place;
void main(){
  place=position;
  coord=uv;
  tint=color;
  shape=profile;
  gl_Position=worldViewProjection*vec4(position,1.0);
}`;
const fragmentSource = `
precision highp float;
varying vec2 coord;
varying vec4 tint;
varying float shape;
varying vec3 place;
uniform float share;
${SHIP_OPENING_GLSL}
void main(){
  float r=length(coord);
  float core=0.0;
  float light=0.0;
  if(shape<0.5){
    // Lamp: a filled lens with a soft halo.
    core=1.0-smoothstep(0.24,0.32,r);
    light=core+0.55*exp(-9.0*r*r)*(1.0-smoothstep(0.7,1.0,r));
    core*=0.45*(1.0-smoothstep(0.0,0.26,r));
  } else if(shape<1.5){
    // Double chevron pointing along +y.
    float y=coord.y+abs(coord.x)*0.75;
    float d=min(abs(y-0.62),abs(y-0.1));
    light=(1.0-smoothstep(0.08,0.14,d))*(1.0-smoothstep(0.62,0.68,abs(coord.x)));
  } else if(shape<2.5){
    // Dashed ring.
    float turn=fract(atan(coord.y,coord.x)*2.5464791);
    light=(1.0-smoothstep(0.02,0.035,abs(r-0.93)))*smoothstep(0.0,0.06,turn)*(1.0-smoothstep(0.62,0.68,turn));
  } else if(shape<3.5){
    // Bar, bright in the middle of its width.
    float u=abs(coord.x);
    core=0.35*(1.0-smoothstep(0.1,0.25,u));
    light=(1.0-smoothstep(0.25,0.4,u))+0.35*exp(-5.0*u*u)*(1.0-smoothstep(0.7,1.0,u));
  } else if(shape>4.5){
    // What the head of a lane gate says: an arrow, two bars, a cross or four dots; or its halo.
    vec2 a=abs(coord);
    float d;
    if(shape<5.5) d=max(max(coord.y+a.x*1.05-0.86,-coord.y-0.06-a.x*0.12),-1.0);
    else if(shape<6.5) d=max(abs(a.x-0.4)-0.18,a.y-0.72);
    else if(shape<7.5) d=max(abs(a.x-a.y)*0.7071-0.17,max(a.x,a.y)-0.72);
    else if(shape<8.5) d=length(a-0.42)-0.17;
    else d=9.0;
    if(shape<5.5) d=min(d,max(a.x-0.2,abs(coord.y+0.42)-0.44));
    light=1.0-smoothstep(-0.02,0.03,d);
    core=0.4*(1.0-smoothstep(-0.16,-0.04,d));
    if(shape>8.5) light=0.55*exp(-7.0*r*r)*(1.0-smoothstep(0.7,1.0,r));
  } else {
    // Force curtain: thin cells, brighter at the edges.
    vec2 cells=coord*vec2(1.0,1.0);
    vec2 grid=vec2(1.73205,1.0);
    vec2 a=mod(cells,grid)-grid*0.5;
    vec2 b=mod(cells+grid*0.5,grid)-grid*0.5;
    vec2 h=abs(dot(a,a)<dot(b,b)?a:b);
    light=0.16+0.5*smoothstep(0.42,0.49,max(h.y,dot(h,vec2(0.866025,0.5))));
  }
  gl_FragColor=vec4((tint.rgb*light+vec3(core))*tint.a*share*(1.0-openedForShip(place)),0.0);
}`;
export const enum GlowShape {
  Lamp,
  Chevron,
  Ring,
  Bar,
  Curtain,
  Arrow,
  Pause,
  Cross,
  Dots,
  Halo,
}
const STRIDE = 10;
export type Point3 = readonly [x: number, y: number, up: number];
export interface GlowQuad {
  shape: GlowShape;
  /** Centre in the station frame (m), then the half axes for uv x and uv y. */
  at: Point3;
  right: Point3;
  up: Point3;
  /** uv at the edges, 1 unless the pattern repeats in metres. */
  span?: readonly [number, number];
}

export function createGlowMesh(
  scene: Scene,
  parent: TransformNode,
  quads: readonly GlowQuad[],
) {
  const mesh = setMeshRole(new Mesh("station-lane-lights", scene), "effect");
  const material = new ShaderMaterial(
    "station-lane-lights",
    scene,
    useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "uv", "color", "profile"],
      uniforms: ["worldViewProjection", "share", ...SHIP_OPENING_UNIFORMS],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
  bindShipOpening(material);
  // Light has no dots: it grows and shrinks with the docks.
  material.onBindObservable.add((mesh) =>
    material.getEffect()?.setFloat("share", shareOf(mesh)),
  );
  mesh.material = material;
  mesh.isPickable = false;
  mesh.parent = parent;
  const vertices = new Float32Array(quads.length * 4 * STRIDE);
  const indices = new Uint32Array(quads.length * 6);
  let min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  quads.forEach(({ shape, at, right, up, span = [1, 1] }, q) => {
    for (let i = 0; i < 4; i++) {
      const u = i === 0 || i === 3 ? -1 : 1,
        v = i < 2 ? -1 : 1;
      const p = [0, 1, 2].map((k) => at[k]! + right[k]! * u + up[k]! * v);
      const point = [p[0]!, p[2]!, -p[1]!];
      vertices.set(
        [...point, u * span[0], v * span[1], 0, 0, 0, 0, shape],
        (q * 4 + i) * STRIDE,
      );
      min = min.map((m, k) => Math.min(m, point[k]!));
      max = max.map((m, k) => Math.max(m, point[k]!));
    }
    const a = q * 4;
    indices.set([a, a + 1, a + 2, a, a + 2, a + 3], q * 6);
  });
  const buffer = new Buffer(scene.getEngine(), vertices, true, STRIDE);
  mesh.setVerticesBuffer(buffer.createVertexBuffer("position", 0, 3));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("uv", 3, 2));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("color", 5, 4));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("profile", 9, 1));
  mesh.onDisposeObservable.addOnce(() => buffer.dispose());
  mesh.setIndices(indices);
  let changed = true;
  return {
    mesh,
    /** Colour as linear parts, 0 to 1; `level` is its brightness. */
    set(quad: number, color: readonly number[], level: number) {
      const at = quad * 4 * STRIDE + 5;
      if (
        Math.abs(vertices[at + 3]! - level) < 0.004 &&
        Math.abs(vertices[at]! - color[0]!) < 0.004 &&
        Math.abs(vertices[at + 1]! - color[1]!) < 0.004 &&
        Math.abs(vertices[at + 2]! - color[2]!) < 0.004
      )
        return;
      changed = true;
      for (let i = 0; i < 4; i++) {
        const o = at + i * STRIDE;
        vertices[o] = color[0]!;
        vertices[o + 1] = color[1]!;
        vertices[o + 2] = color[2]!;
        vertices[o + 3] = level;
      }
    },
    /** Show another shape in the same place; `flip` turns it round. */
    reshape(quad: number, shape: GlowShape, flip = false) {
      const at = quad * 4 * STRIDE;
      if (vertices[at + 9] === shape && vertices[at + 4]! > 0 === flip) return;
      changed = true;
      for (let i = 0; i < 4; i++) {
        vertices[at + i * STRIDE + 4] = i < 2 === flip ? 1 : -1;
        vertices[at + i * STRIDE + 9] = shape;
      }
    },
    shape: (quad: number) => vertices[quad * 4 * STRIDE + 9]! as GlowShape,
    level: (quad: number) => vertices[quad * 4 * STRIDE + 8]!,
    /** Send what changed to the GPU. */
    flush() {
      if (changed) buffer.update(vertices);
      changed = false;
    },
    dispose() {
      material.dispose();
      mesh.dispose();
    },
  };
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
attribute color: vec4f;
attribute profile: f32;
uniform worldViewProjection: mat4x4f;
varying coord: vec2f;
varying tint: vec4f;
varying shape: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.coord = vertexInputs.uv;
  vertexOutputs.tint = vertexInputs.color;
  vertexOutputs.shape = vertexInputs.profile;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying coord: vec2f;
varying tint: vec4f;
varying shape: f32;
uniform share: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let r = length(fragmentInputs.coord);
  var core: f32 = 0.0;
  var light: f32 = 0.0;
  if (fragmentInputs.shape < 0.5) {
    core = 1.0 - smoothstep(0.24, 0.32, r);
    light = core + 0.55 * exp(-9.0 * r * r) * (1.0 - smoothstep(0.7, 1.0, r));
    core *= 0.45 * (1.0 - smoothstep(0.0, 0.26, r));
  } else if (fragmentInputs.shape < 1.5) {
    let y = fragmentInputs.coord.y + abs(fragmentInputs.coord.x) * 0.75;
    let d = min(abs(y - 0.62), abs(y - 0.1));
    light = (1.0 - smoothstep(0.08, 0.14, d)) * (1.0 - smoothstep(0.62, 0.68, abs(fragmentInputs.coord.x)));
  } else if (fragmentInputs.shape < 2.5) {
    let turn = fract(atan2(fragmentInputs.coord.y, fragmentInputs.coord.x) * 2.5464791);
    light = (1.0 - smoothstep(0.02, 0.035, abs(r - 0.93))) * smoothstep(0.0, 0.06, turn) * (1.0 - smoothstep(0.62, 0.68, turn));
  } else if (fragmentInputs.shape < 3.5) {
    let u = abs(fragmentInputs.coord.x);
    core = 0.35 * (1.0 - smoothstep(0.1, 0.25, u));
    light = (1.0 - smoothstep(0.25, 0.4, u)) + 0.35 * exp(-5.0 * u * u) * (1.0 - smoothstep(0.7, 1.0, u));
  } else if (fragmentInputs.shape > 4.5) {
    let a = abs(fragmentInputs.coord);
    var d: f32;
    if (fragmentInputs.shape < 5.5) { d = max(max(fragmentInputs.coord.y + a.x * 1.05 - 0.86, -fragmentInputs.coord.y - 0.06 - a.x * 0.12), -1.0); } else if (fragmentInputs.shape < 6.5) { d = max(abs(a.x - 0.4) - 0.18, a.y - 0.72); } else if (fragmentInputs.shape < 7.5) { d = max(abs(a.x - a.y) * 0.7071 - 0.17, max(a.x, a.y) - 0.72); } else if (fragmentInputs.shape < 8.5) { d = length(a - 0.42) - 0.17; } else { d = 9.0; }
    if (fragmentInputs.shape < 5.5) { d = min(d, max(a.x - 0.2, abs(fragmentInputs.coord.y + 0.42) - 0.44)); }
    light = 1.0 - smoothstep(-0.02, 0.03, d);
    core = 0.4 * (1.0 - smoothstep(-0.16, -0.04, d));
    if (fragmentInputs.shape > 8.5) { light = 0.55 * exp(-7.0 * r * r) * (1.0 - smoothstep(0.7, 1.0, r)); }
  } else {
    let cells = fragmentInputs.coord * vec2f(1.0, 1.0);
    let grid = vec2f(1.73205, 1.0);
    let a = ((cells) - (grid) * floor((cells) / (grid))) - grid * 0.5;
    let b = ((cells + grid * 0.5) - (grid) * floor((cells + grid * 0.5) / (grid))) - grid * 0.5;
    let h = abs(select(b, a, dot(a, a) < dot(b, b)));
    light = 0.16 + 0.5 * smoothstep(0.42, 0.49, max(h.y, dot(h, vec2f(0.866025, 0.5))));
  }
  fragmentOutputs.color = vec4f((fragmentInputs.tint.rgb * light + vec3f(core)) * fragmentInputs.tint.a * uniforms.share, 0.0);
}`,
};
