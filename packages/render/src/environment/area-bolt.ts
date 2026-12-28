/**
 * The lightning itself: a thin branched crack of light on a sheet that stands across the view. In the fog
 * beside the ship rocks and hulls stand before it; a far one stands behind everything near.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { strikeBranches, strikeTurns } from "@sidereal/sim/ambience";
import { setMeshRole } from "../mesh-roles";
import { AREA_FOG_ORDER } from "./area-fog";

const vertexSource = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform vec3 along;
uniform vec3 across;
varying vec2 at;
void main(){
 at=position.xy;
 gl_Position=worldViewProjection*vec4(along*position.x+across*position.y,1.);
}`;
/** Where a bolt ends that hits something, on its way from -1 to 1. */
export const BOLT_TIP = 0.9;
const fragmentSource = /* glsl */ `
precision highp float;
#define TIP ${BOLT_TIP}
varying vec2 at;
uniform sampler2D areaNoise;
uniform vec4 bolt;   // seed, how far it has run 0..1, brightness, width of the core
uniform vec3 hue;
uniform float tip;     // 1: it ends at one point of the way and lights it, instead of fading out
uniform vec4 turns[4];  // its large turns: sideways at the beginning and the end of each quarter
uniform vec4 arms[8];  // where it leaves the way, sideways, length, a number of its own
float hash(float n){return fract(sin(n*127.1)*43758.5453);}
float wave(float x,float s){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(i+s),hash(i+1.+s),f)-.5;}
float way(float x,float s){return wave(x*2.6,s)*.42+wave(x*8.,s+7.)*.15+wave(x*24.,s+19.)*.06+wave(x*66.,s+31.)*.024;}
float large(float x){float a=clamp(x*2.+2.,0.,3.999),i=floor(a),f=a-i;vec4 t=turns[int(i)];return mix(t.x,t.y,f*f*(3.-2.*f));}
float bend(float x,float s){return (large(x)+wave(x*8.,s+7.)*.15+wave(x*24.,s+19.)*.06+wave(x*66.,s+31.)*.024)*(1.-tip*smoothstep(.35,TIP,x));}
// How much of a stroke covers a point of the picture. Where it runs steep it is thinner than a point: then it gets
// paler and not thinner, or it would break into dots.
float stroke(float off,float w,float full){
 float least=1.6*length(vec2(dFdx(off),dFdy(off))),wide=max(w,least);
 return smoothstep(wide,wide*full,abs(off))*min(1.,w/max(1e-5,least));
}
void main(){
 float s=bolt.x,wide=bolt.w;
 vec4 cloud=texture2D(areaNoise,at*.42+s*.013);
 vec4 small=texture2D(areaNoise,at*1.3+s*.029+(cloud.rg-.5)*.3);
 float head=mix(-1.,mix(1.,TIP,tip),bolt.y);
 float on=step(-1.,at.x)*smoothstep(head+.02,head-.02,at.x);
 float off=at.y-bend(at.x,s),d=abs(off);
 float w=wide*(1.25-.6*abs(at.x));
 float core=on*stroke(off,w,.25);
 float glow=on*(exp(-d*34.)*.55+exp(-d*9.)*.20);
 for(int i=0;i<8;i++){
  vec4 arm=arms[i];
  float x0=arm.x,l=arm.z,k=arm.w;
  float u=at.x-x0;
  float q=clamp(u/l,0.,1.);
  float y=bend(x0,s)+u*arm.y+way(at.x*1.6+k*11.,s+k*41.)*.42*smoothstep(0.,.12,q);
  float e=abs(at.y-y),fine=stroke(at.y-y,w*.75,.1/.75),fade=(1.-q)*step(0.,u)*step(u,l)*smoothstep(head+.02,head-.02,at.x);
  core+=fade*fine*.85;
  glow+=fade*(exp(-e*48.)*.30+exp(-e*13.)*.06);
 }
 glow+=tip*step(1.,bolt.y)*(exp(-length(at-vec2(TIP,0.))*46.)*2.2+exp(-length(at-vec2(TIP,0.))*15.)*.5);
 float rim=smoothstep(1.,mix(.72,.94,tip*step(0.,at.x)),abs(at.x))*smoothstep(1.,.7,abs(at.y));
 float shape=.18+1.5*pow(cloud.r*.6+small.g*.4,2.);
 vec3 c=(mix(hue,vec3(1.),.68)*min(1.3,core)*1.25+hue*glow*shape)*bolt.z*rim;
 gl_FragColor=vec4(c,1.);
}`;

export interface AreaBoltNow {
  /** In the scene, metres from the ship. */
  readonly center: Vector3;
  /** Half of its length, metres, and how it lies: half its way, and sideways. */
  readonly size: number;
  readonly along: Vector3;
  readonly across: Vector3;
  readonly seed: number;
  /** 0 to 1: how much of the way it has run, and how bright it is. */
  readonly run: number;
  readonly light: number;
  readonly hue: readonly [number, number, number];
  /** The core against that of a full strike: a leader is thinner. */
  readonly wide?: number;
  /** It ends at `BOLT_TIP` of its way, at the point that it hits. */
  readonly tip?: boolean;
}
/** How a strike lies that begins now. It keeps that while it is seen, however the camera turns. */
export function boltStand(
  center: Vector3,
  eye: Vector3,
  seed: number,
  size: number,
) {
  const along = new Vector3(),
    across = new Vector3(),
    away = center.subtract(eye).normalize(),
    turn = ((seed % 89) / 89 - 0.5) * 1.1;
  // Upright at the helm; from above it lies in any direction.
  if (Math.abs(away.y) < 0.7) along.set(0, -1, 0);
  else along.set(Math.cos(seed), 0, Math.sin(seed));
  along.subtractInPlace(away.scale(Vector3.Dot(along, away))).normalize();
  Vector3.CrossToRef(away, along, across);
  const c = Math.cos(turn),
    s = Math.sin(turn),
    x = along.scale(c).addInPlace(across.scale(s));
  across.scaleInPlace(c).subtractInPlace(along.scale(s));
  return {
    along: x.scaleInPlace(size),
    across: across.scaleInPlace(size * 0.8),
  };
}
export function createAreaBolt(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
  name = "area-bolt",
) {
  const mesh = setMeshRole(new Mesh(name, scene), "environment");
  mesh.setVerticesData("position", [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
  mesh.setIndices([0, 1, 2, 0, 2, 3]);
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  // Over the fog, under lamps and flames.
  mesh.alphaIndex = AREA_FOG_ORDER + 0.5;
  const material = new ShaderMaterial(
    name,
    scene,
    useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: [
        ...[
          "worldViewProjection",
          "along",
          "across",
          "bolt",
          "hue",
          "arms",
          "turns",
          "tip",
        ],
      ],
      samplers: ["areaNoise"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ONEONE;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.setTexture("areaNoise", noise);
  mesh.material = material;
  mesh.setEnabled(false);
  const how = new Vector4(),
    hue = new Vector3(),
    arms = new Array<number>(32).fill(0),
    turns = new Array<number>(16).fill(0);
  let shown = -1;
  material.setVector3("along", hue);
  material.setVector3("across", hue);
  material.setArray4("arms", arms);
  material.setArray4("turns", turns);
  material.setVector4("bolt", how);
  material.setVector3("hue", hue);
  material.setFloat("tip", 0);
  return {
    mesh,
    ready: () => material.isReady(mesh),
    update(camera: Camera | null, now: AreaBoltNow | undefined) {
      const on = !!camera && !!now && now.light > 0.004;
      mesh.setEnabled(on);
      if (!on) return;
      const { center, size, seed, along, across } = now;
      if (shown !== seed) {
        shown = seed;
        strikeBranches(seed).forEach(({ from, slope, length }, k) =>
          arms.splice(k * 4, 4, from, slope, length, k),
        );
        material.setArray4("arms", arms);
        strikeTurns(seed).forEach((y, i) => {
          if (i < 4) turns[i * 4] = y;
          if (i) turns[i * 4 - 3] = y;
        });
        material.setArray4("turns", turns);
      }
      mesh.position.copyFrom(center);
      const far = Vector3.Distance(center, camera.globalPosition);
      material.setVector3("along", along);
      material.setVector3("across", across);
      material.setVector4(
        "bolt",
        // The core is about three points wide on the screen, near or far.
        how.set(
          ...([seed % 1000, now.run, now.light] as const),
          Math.min(0.02, Math.max(0.003, (far / size) * 0.0032)) *
            (now.wide ?? 1),
        ),
      );
      material.setVector3("hue", hue.set(...now.hue));
      material.setFloat("tip", Number(!!now.tip));
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
uniform along: vec3f;
uniform across: vec3f;
varying at: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.at = vertexInputs.position.xy;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(uniforms.along * vertexInputs.position.x + uniforms.across * vertexInputs.position.y, 1.);
}`,
  fragmentSource: /* wgsl */ `
#define TIP ${BOLT_TIP}
varying at: vec2f;
var areaNoiseSampler: sampler;
var areaNoise: texture_2d<f32>;
uniform bolt: vec4f;
uniform hue: vec3f;
uniform tip: f32;
uniform turns: array<vec4f, 4>;
uniform arms: array<vec4f, 8>;
fn hash(n: f32) -> f32 {
  return fract(sin(n * 127.1) * 43758.5453);
}
fn wave(x: f32, s: f32) -> f32 {
  let i = floor(x);
  var f: f32 = fract(x);
  f = f * f * (3. - 2. * f);
  return mix(hash(i + s), hash(i + 1. + s), f) - .5;
}
fn way(x: f32, s: f32) -> f32 {
  return wave(x * 2.6, s) * .42 + wave(x * 8., s + 7.) * .15 + wave(x * 24., s + 19.) * .06 + wave(x * 66., s + 31.) * .024;
}
fn large(x: f32) -> f32 {
  let a = clamp(x * 2. + 2., 0., 3.999);
  let i = floor(a);
  let f = a - i;
  let t = uniforms.turns[i32(i)];
  return mix(t.x, t.y, f * f * (3. - 2. * f));
}
fn bend(x: f32, s: f32) -> f32 {
  return (large(x) + wave(x * 8., s + 7.) * .15 + wave(x * 24., s + 19.) * .06 + wave(x * 66., s + 31.) * .024) * (1. - uniforms.tip * smoothstep(.35, TIP, x));
}
fn stroke(off: f32, w: f32, full: f32) -> f32 {
  let least = 1.6 * length(vec2f(dpdx(off), dpdy(off)));
  let wide = max(w, least);
  return smoothstep(wide, wide * full, abs(off)) * min(1., w / max(1e-5, least));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let s = uniforms.bolt.x;
  let wide = uniforms.bolt.w;
  let cloud = textureSample(areaNoise, areaNoiseSampler, fragmentInputs.at * .42 + s * .013);
  let small = textureSample(areaNoise, areaNoiseSampler, fragmentInputs.at * 1.3 + s * .029 + (cloud.rg - .5) * .3);
  let head = mix(-1., mix(1., TIP, uniforms.tip), uniforms.bolt.y);
  let on = step(-1., fragmentInputs.at.x) * smoothstep(head + .02, head - .02, fragmentInputs.at.x);
  let off = fragmentInputs.at.y - bend(fragmentInputs.at.x, s);
  let d = abs(off);
  let w = wide * (1.25 - .6 * abs(fragmentInputs.at.x));
  var core: f32 = on * stroke(off, w, .25);
  var glow: f32 = on * (exp(-d * 34.) * .55 + exp(-d * 9.) * .20);
  for (var i: i32 = 0; i < 8; i++) {
    let arm = uniforms.arms[i];
    let x0 = arm.x;
    let l = arm.z;
    let k = arm.w;
    let u = fragmentInputs.at.x - x0;
    let q = clamp(u / l, 0., 1.);
    let y = bend(x0, s) + u * arm.y + way(fragmentInputs.at.x * 1.6 + k * 11., s + k * 41.) * .42 * smoothstep(0., .12, q);
    let e = abs(fragmentInputs.at.y - y);
    let fine = stroke(fragmentInputs.at.y - y, w * .75, .1 / .75);
    let fade = (1. - q) * step(0., u) * step(u, l) * smoothstep(head + .02, head - .02, fragmentInputs.at.x);
    core += fade * fine * .85;
    glow += fade * (exp(-e * 48.) * .30 + exp(-e * 13.) * .06);
  }
  glow += uniforms.tip * step(1., uniforms.bolt.y) * (exp(-length(fragmentInputs.at - vec2f(TIP, 0.)) * 46.) * 2.2 + exp(-length(fragmentInputs.at - vec2f(TIP, 0.)) * 15.) * .5);
  let rim = smoothstep(1., mix(.72, .94, uniforms.tip * step(0., fragmentInputs.at.x)), abs(fragmentInputs.at.x)) * smoothstep(1., .7, abs(fragmentInputs.at.y));
  let shape = .18 + 1.5 * pow(cloud.r * .6 + small.g * .4, 2.);
  let c = (mix(uniforms.hue, vec3f(1.), .68) * min(1.3, core) * 1.25 + uniforms.hue * glow * shape) * uniforms.bolt.z * rim;
  fragmentOutputs.color = vec4f(c, 1.);
}`,
};
