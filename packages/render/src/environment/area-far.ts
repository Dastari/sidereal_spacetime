import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { PING_FOG_WGSL } from "../sensor-ping/fog";
/**
 * Thick fog from far above, beyond what the ship can see. The slices of `area-fog.ts` stand across the view, and
 * a long way to the side each of them shows its banks beside those of the next: from far above that is a smear,
 * and the banks repeat in rows. Out there nothing is seen in the fog any more, only its upper side, and that is
 * drawn here: a sheet over everything that flies and one under it, lit from the side of the sun.
 *
 * The lower sheet lies under the slices and comes in nearer to the ship, the upper one lies over them. Each has a
 * torn edge, and only where it is whole the slices of its height go: the fog is never thinner on the way. They need far
 * fewer reads than the slices they replace. At the helm and beside the deck there are only the slices.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { AmbienceFog } from "@sidereal/content/ambience";
import { setMeshRole } from "../mesh-roles";
import { qualityOf } from "../quality-presets";
import {
  bindPingFog,
  PING_FOG_GLSL,
  PING_FOG_UNIFORMS,
} from "../sensor-ping/fog";
import { softCeiling } from "./area-sky";
import { LIES_CELLS, LIES_STEP_M, type AreaLies } from "./area-lies";
import { createAreaRelief, RELIEF_SIZE, RELIEF_SLOPE } from "./area-relief";

/** Metres to the side after which the map of the areas goes on as it is there. */
const LIES_EDGE = ((LIES_CELLS / 2 - 5) * LIES_STEP_M).toFixed(1);
/** Metres over the plane of the ships: the sheet over them and the one under them. */
const VEIL_M = 45,
  FLOOR_M = -26;
/** Metres of fog that each of them stands for: what the slices have over and under it. */
const VEIL_DEEP_M = 42,
  FLOOR_DEEP_M = 100;

/** Shares of the reach of the fog: where a sheet comes in, how far the banks tear that edge, and where the slices go
 * for which it stands. They stay until it is whole everywhere. */
export const FAR_JOIN = {
  floor: { from: 0.35, to: 0.65, slices: [0.9, 1.2] },
  veil: { from: 0.65, to: 1.1, slices: [1.35, 1.75] },
  torn: 0.25,
  /** The slices go this much later at the most: where they end is as torn as the banks, never an arc. */
  later: 0.5,
} as const;
const share = (v: number) => v.toFixed(3);
/** How much more light thin fog has far out, for density 0. */
const FAR_THIN_LIGHT = 0.9;
/** Thick fog is this much deeper past its reach, or rocks and hulls are seen there that nobody can see from near. */
const FAR_COVER = 1.8;
/** How far the sheets have come in at a place, and the slices have gone. Both read the same line of sight, where
 * it meets the plane of the ships. `fogFar`: 1 from above, reach, metres of a point at 1 m,
 * and how much the slices lie straight under each other. */
export const FOG_FAR = /* glsl */ `
uniform vec4 fogFar;
float farOut(vec3 ray,vec3 eye){
 float down=max(.05,-ray.y);
 return length(eye.xz+ray.xz*(max(0.,eye.y)/down));
}
float farOn(vec3 ray){return fogFar.x*smoothstep(.30,.50,-ray.y);}
float farIn(float gone,float torn,float veil){
 return smoothstep(mix(${share(FAR_JOIN.floor.from)},${share(FAR_JOIN.veil.from)},veil),mix(${share(FAR_JOIN.floor.to)},${share(FAR_JOIN.veil.to)},veil),
  gone/fogFar.y+clamp((torn-.5)*1.5,-${share(FAR_JOIN.torn)},${share(FAR_JOIN.torn)}));
}
// Where fog has clear lanes it is dark round the ship: the light rises from there, without an edge.
// Slices and sheets rise alike, or one would see where one ends over the other.
// Thin fog lets the sky behind it through and takes its colour away: it shines more itself, or it is only a dull film.
float farRise(float out_,float lanes,float density){
 float much=smoothstep(.4,.8,lanes);
 return mix(1.-.55*much,1.+.3*much,smoothstep(.7,3.,out_))*(1.+${FAR_THIN_LIGHT.toFixed(2)}*(1.-density)*smoothstep(.7,1.8,out_));
}
// torn: 0 to 1
float slicesGo(float gone,float y,float torn){
 float high=smoothstep(${(FLOOR_M - 14).toFixed(1)},${FLOOR_M.toFixed(1)},y);
 return smoothstep(mix(${share(FAR_JOIN.floor.slices[0])},${share(FAR_JOIN.veil.slices[0])},high),mix(${share(FAR_JOIN.floor.slices[1])},${share(FAR_JOIN.veil.slices[1])},high),gone/fogFar.y-${share(FAR_JOIN.later)}*torn);
}
`;
const vertexSource = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform vec3 eye;
varying vec3 at;varying float veil;
void main(){
 veil=position.y;
 float h=mix(${FLOOR_M.toFixed(1)},${VEIL_M.toFixed(1)},veil);
 at=vec3(eye.x,h,eye.z)+vec3(position.x,0.,position.z)*max(0.,eye.y-h)*3.4;
 gl_Position=worldViewProjection*vec4(at,1.);
}`;
export const areaFarFragment = /* glsl */ `
precision highp float;
varying vec3 at;varying float veil;
uniform sampler2D relief;
uniform sampler2D areaLies; // how thick the fog of the areas is, by its place (area-lies.ts)
uniform vec4 fogLies;   // where the ship is in that map, the thickest of it, turns a metre
uniform vec3 eye;       // the camera from the ship
uniform vec4 fogPlace;  // where the ship is in the banks, and how far they have drifted, in turns
uniform vec4 fogShape;  // density, clear, reach, lanes
uniform vec4 fogSize;   // turns a metre, share that is seen, seconds, light on all of it
uniform vec3 fogColor;
uniform vec3 fogGlow;
uniform vec4 fogStrike; // place from the ship, how bright
uniform vec3 fogStrikeHue;
uniform float fogStrikeWide;
uniform vec3 sun;       // towards it along the plane, and 1 when the smallest folds are drawn
${FOG_FAR}
${softCeiling(0.42, 1.4)}
${PING_FOG_GLSL}
// One size of the banks. Every number of a turn is a whole share of 20, where the place starts again.
vec4 fold(vec2 q,vec2 turn,vec2 go,vec2 off,float point){
 vec2 uv=vec2(turn.x*q.x-turn.y*q.y,turn.y*q.x+turn.x*q.y)+fogPlace.zw*go+off;
 float size=length(turn);
 vec4 t=texture2DLodEXT(relief,uv,max(0.,log2(point*size)));
 vec2 g=(t.gb-.5)*${(2 * RELIEF_SLOPE).toFixed(1)};
 // The slope as it lies in space.
 return vec4(t.r,vec2(g.x*turn.x+g.y*turn.y,g.y*turn.x-g.x*turn.y)/size,t.a);
}
void main(){
 vec3 fromEye=at-eye;
 float len=length(fromEye);
 vec3 ray=fromEye/len;
 float on=farOn(ray);
 float gone=farOut(ray,eye);
 if(on<.002||gone<mix(${share(FAR_JOIN.floor.from - FAR_JOIN.torn)},${share(FAR_JOIN.veil.from - FAR_JOIN.torn)},veil)*fogFar.y)discard;
 float s=fogSize.x;
 // The lower sheet lies elsewhere in the banks, or it would be a shadow of the upper one.
 vec3 ping=pingHue.w>.5?pingFog(at.xz):vec3(0.);
 vec2 q=fogPlace.xy+(at.xz-ping.yz)*s+(1.-veil)*vec2(.23,.41);
 float point=len*fogFar.z*s*${RELIEF_SIZE.toFixed(1)};
 // The picture is steepest along and between its rows. No turn may bring those upright or level, and slow waves
 // bend what is left of them in the large banks, or the fog looks laid out in blocks.
 vec2 wave=.08*(sin(6.2831853*vec2(dot(q,vec2(.35,.80)),dot(q,vec2(.75,-.45)))+vec2(0.,1.))
  +.5*sin(6.2831853*vec2(dot(q,vec2(-1.15,1.30)),dot(q,vec2(1.45,.95)))+vec2(2.,4.)));
 // Large ones bend the next smaller ones, so that nothing lies in rows.
 vec4 a=fold(q+wave,vec2(.20,.10),vec2(.35,.10),vec2(.0,.0),point);
 // The fog ends where the area ends, along its banks. Outside nothing more is read.
 // Further out, where more of it is seen at once, it has wide bays and tongues, or it would be a straight line.
 float bays=smoothstep(fogFar.y,fogFar.y+420.,gone);
 vec2 lies=clamp(at.xz,-${LIES_EDGE},${LIES_EDGE})+(a.xw-vec2(.5,.4))*vec2(260.,220.)*(1.+1.5*bays)+wave*1700.*bays;
 float whole=min(1.,texture2DLodEXT(areaLies,fogLies.xy+vec2(lies.x,-lies.y)*fogLies.w,0.).r/max(.004,fogLies.z));
 if(whole<.01)discard;
 vec2 bend=(a.xw-vec2(.5,.4))*vec2(.10,.06);
 vec4 b=fold(q+wave+bend,vec2(-.15,.60),vec2(.80,-.30),vec2(.13,.37),point);
 bend+=(b.xw-vec2(.5,.4))*vec2(.15,-.09);
 // The edge is torn by banks much smaller than the hole round the ship, or it would be a circle. The lower sheet
 // reads them softer: nothing else is over its edge.
 vec4 c=vec4(.5);
 if(veil>.5||gone<fogFar.y)c=fold(q+wave*.25+bend,vec2(1.35,.85),vec2(1.60,.90),vec2(.26,.74),max(point,5.*(1.-veil)));
 float here=farIn(gone,a.x*.1+b.x*.25+c.x*.65,veil)*on;
 whole*=1.+1.8*(b.x-.5)*(1.-whole);
 here*=smoothstep(0.,.4,whole);
 if(here<.002)discard;
 float h=.42*a.x+.30*b.x;
 vec2 slope=.50*a.yz+.42*b.yz;
 float wisp=b.w;
 if(veil>.5){
  h+=.18*c.x;slope+=.28*c.yz;wisp*=.35+.65*c.w;
  if(sun.z>.5){
   vec4 d=fold(q+wave*.25+bend+(c.xw-vec2(.5,.4))*vec2(.045,.03),vec2(3.95,-1.70),vec2(3.,-1.),vec2(.39,.11),point);
   h+=.10*d.x;slope+=.10*d.yz;
  }else h+=.05;
 }else{h+=.14;wisp*=.5;}
 h=.5+(h-.5)*1.6;
 float side=-dot(slope,sun.xy)*.34;
 float lit=.5+.5*side/sqrt(1.+side*side);
 float top=smoothstep(.05,.95,h);
 wisp*=smoothstep(.3,.7,h);
 vec3 light=fogColor*(.17+.35*top)+fogGlow*(.08+.74*lit*(.25+.75*top)+.19*wisp);
 // Lower down less light arrives.
 light*=mix(.84,1.,veil);
 light*=farRise(gone/fogFar.y+(a.x-.5)*.8,fogShape.w,fogShape.x);
 float billow=.05+.9*top*lit+.5*wisp;
 // A strike lights them as it lights the slices, or its light would end where they begin.
 light+=fogStrikeHue*fogSize.w*.22*billow;
 if(fogStrike.w>.001){
  vec3 d=(at-fogStrike.xyz)*vec3(1.,.35,1.);float gap=dot(d,d)/fogStrikeWide;
  light+=fogStrikeHue*fogStrike.w*(1.5*exp(-gap/2600.)+.11*exp(-gap/9000.))*billow;
 }
 // A sensor ping lights it from inside, as it does near the ship.
 if(ping.x>.001)light+=pingHue.rgb*ping.x*(.05+.95*billow);
 // As thick as the slices are there, and its hollows are never as thin as their lanes.
 float lane=mix(1.,.40+1.1*top,fogShape.w);
 float sigma=fogLies.z*whole*lane*(.0035+.040*(60./(60.+fogShape.z*.25)));
 float deep=mix(${FLOOR_DEEP_M.toFixed(1)},${VEIL_DEEP_M.toFixed(1)},veil)/-ray.y;
 deep*=1.+${FAR_COVER.toFixed(1)}*fogShape.x*fogShape.x*smoothstep(1.1,1.9,gone/fogFar.y+(a.x-.5)*.5);
 float alpha=(1.-exp(-sigma*deep))*fogSize.y*here;
 float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 gl_FragColor=vec4(ceiling(light)*alpha+grain/255.*alpha,alpha);
}`;

export interface AreaFarNow {
  readonly fog: AmbienceFog;
  readonly lies: AreaLies;
  /** Metres after which nothing is seen from the ship: less when it is not in the fog yet. */
  readonly reachM: number;
  readonly place: Vector4;
  readonly shape: Vector4;
  readonly size: Vector4;
  readonly eye: Vector3;
  /** Metres of a point of the picture that is 1 m away. */
  readonly point: number;
  readonly glow: Vector3;
  readonly strike: Vector4;
  readonly strikeHue: Vector3;
  readonly strikeWide: number;
  /** Towards the sun, along the plane. */
  readonly sun?: { readonly x: number; readonly z: number };
}
/** 0 beside the deck, at the helm and where hardly any fog in the picture is out of sight: the slices do that better
 * and cheaper. 1 from where the edge of the sight comes into the picture. */
export const farShare = (eyeY: number, reachM: number) => {
  const from = Math.max(60, 1.4 * reachM);
  return Math.min(1, Math.max(0, (eyeY / from - 1) / 0.2));
};

/** 0 up to the usual flight view, 1 from far out. */
export const fromHigh = (eyeY: number) => {
  const t = Math.min(1, Math.max(0, (eyeY - 300) / 1000));
  return t * t * (3 - 2 * t);
};

export function createAreaFar(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
  order: number,
) {
  const [floor, veil] = [0, 1].map((y) => {
    const mesh = setMeshRole(
      new Mesh(y ? "area-far-veil" : "area-far-floor", scene),
      "environment",
    );
    mesh.setVerticesData("position", [-1, y, -1, 1, y, -1, 1, y, 1, -1, y, 1]);
    mesh.setIndices([0, 1, 2, 0, 2, 3]);
    mesh.parent = parent;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    // Just under the slices, and just over them.
    mesh.alphaIndex = order + (y ? 0.05 : -0.05);
    mesh.setEnabled(false);
    return mesh;
  }) as [Mesh, Mesh];
  const meshes = [floor, veil] as const;
  const material = new ShaderMaterial(
    "area-far",
    scene,
    useNativeShaders(scene)
      ? { vertexSource: vertexSourceWGSL, fragmentSource: areaFarFragmentWGSL }
      : { vertexSource, fragmentSource: areaFarFragment },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: [
        ...["worldViewProjection", "eye", "fogPlace", "fogShape", "fogSize"],
        ...["fogColor", "fogGlow", "fogStrike", "fogStrikeHue"],
        ...["fogStrikeWide", "sun", "fogFar", "fogLies"],
        ...PING_FOG_UNIFORMS,
      ],
      samplers: ["relief", "areaLies"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.setTexture("relief", noise);
  for (const mesh of meshes) mesh.material = material;
  const relief = createAreaRelief(scene),
    far = new Vector4(),
    color = new Vector3(),
    sun = new Vector3(0.62, 0.78, 1),
    pingHue = new Vector4();
  return {
    meshes,
    /** Also paints the next part of its picture. */
    ready() {
      if (!relief.ready()) return false;
      material.setTexture("relief", relief.map!);
      return meshes.every((mesh) => material.isReady(mesh));
    },
    /** What the slices need to know of it. */
    update(shown: boolean, now?: AreaFarNow): Readonly<Vector4> {
      const much =
        shown && now?.lies.map && relief.map
          ? farShare(now.eye.y, now.reachM)
          : 0;
      for (const mesh of meshes) mesh.setEnabled(much > 0);
      if (!much || !now) return far.set(0, 1, 0, 0);
      const { fog } = now;
      far.set(much, now.reachM, now.point, 0.6 * fromHigh(now.eye.y));
      if (now.sun) {
        const { x, z } = now.sun,
          l = Math.hypot(x, z);
        if (l > 0.01) ((sun.x = x / l), (sun.y = z / l));
      }
      sun.z = qualityOf(scene).fogDetail ? 1 : 0;
      material.setVector4("fogFar", far);
      material.setTexture("areaLies", now.lies.map!);
      material.setVector4("fogLies", now.lies.where);
      material.setVector3("sun", sun);
      material.setVector3("eye", now.eye);
      material.setVector4("fogPlace", now.place);
      material.setVector4("fogShape", now.shape);
      material.setVector4("fogSize", now.size);
      material.setVector3("fogColor", color.set(...fog.color));
      material.setVector3("fogGlow", now.glow);
      material.setVector4("fogStrike", now.strike);
      material.setVector3("fogStrikeHue", now.strikeHue);
      material.setFloat("fogStrikeWide", now.strikeWide);
      bindPingFog(material, scene, (...hue) =>
        material.setVector4("pingHue", pingHue.set(...hue)),
      );
      return far;
    },
    dispose() {
      for (const mesh of meshes) mesh.dispose();
      material.dispose();
      relief.dispose();
    },
  };
}

export const FOG_FAR_WGSL = /* wgsl */ `
uniform fogFar: vec4f;
fn farOut(ray: vec3f, eye: vec3f) -> f32 {
  let down = max(.05, -ray.y);
  return length(eye.xz + ray.xz * (max(0., eye.y) / down));
}
fn farOn(ray: vec3f) -> f32 {
  return uniforms.fogFar.x * smoothstep(.30, .50, -ray.y);
}
fn farIn(gone: f32, torn: f32, veil: f32) -> f32 {
  return smoothstep(mix(${share(FAR_JOIN.floor.from)}, ${share(FAR_JOIN.veil.from)}, veil), mix(${share(FAR_JOIN.floor.to)}, ${share(FAR_JOIN.veil.to)}, veil), gone / uniforms.fogFar.y + clamp((torn - .5) * 1.5, -${share(FAR_JOIN.torn)}, ${share(FAR_JOIN.torn)}));
}
fn farRise(out_: f32, lanes: f32, density: f32) -> f32 {
  let much = smoothstep(.4, .8, lanes);
  return mix(1. - .55 * much, 1. + .3 * much, smoothstep(.7, 3., out_)) * (1. + ${FAR_THIN_LIGHT.toFixed(2)} * (1. - density) * smoothstep(.7, 1.8, out_));
}
fn slicesGo(gone: f32, y: f32, torn: f32) -> f32 {
  let high = smoothstep(${(FLOOR_M - 14).toFixed(1)}, ${FLOOR_M.toFixed(1)}, y);
  return smoothstep(mix(${share(FAR_JOIN.floor.slices[0])}, ${share(FAR_JOIN.veil.slices[0])}, high), mix(${share(FAR_JOIN.floor.slices[1])}, ${share(FAR_JOIN.veil.slices[1])}, high), gone / uniforms.fogFar.y - ${share(FAR_JOIN.later)} * torn);
}
`;

const vertexSourceWGSL = /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
uniform eye: vec3f;
varying at: vec3f;
varying veil: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.veil = vertexInputs.position.y;
  let h = mix(${FLOOR_M.toFixed(1)}, ${VEIL_M.toFixed(1)}, vertexOutputs.veil);
  vertexOutputs.at = vec3f(uniforms.eye.x, h, uniforms.eye.z) + vec3f(vertexInputs.position.x, 0., vertexInputs.position.z) * max(0., uniforms.eye.y - h) * 3.4;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexOutputs.at, 1.);
}
`;

const areaFarFragmentWGSL = /* wgsl */ `
varying at: vec3f;
varying veil: f32;
var reliefSampler: sampler;
var relief: texture_2d<f32>;
var areaLiesSampler: sampler;
var areaLies: texture_2d<f32>;
uniform fogLies: vec4f;
uniform eye: vec3f;
uniform fogPlace: vec4f;
uniform fogShape: vec4f;
uniform fogSize: vec4f;
uniform fogColor: vec3f;
uniform fogGlow: vec3f;
uniform fogStrike: vec4f;
uniform fogStrikeHue: vec3f;
uniform fogStrikeWide: f32;
uniform sun: vec3f;
${FOG_FAR_WGSL}
fn ceiling(c: vec3f) -> vec3f {
  let m = max(c.r, max(c.g, c.b));
  return c / (1. + max(0., m - 0.42) * 1.40);
}
${PING_FOG_WGSL}
fn fold(q: vec2f, turn: vec2f, go: vec2f, off: vec2f, point: f32) -> vec4f {
  let uv = vec2f(turn.x * q.x - turn.y * q.y, turn.y * q.x + turn.x * q.y) + uniforms.fogPlace.zw * go + off;
  let size = length(turn);
  let t = textureSampleLevel(relief, reliefSampler, uv, max(0., log2(point * size)));
  let g = (t.gb - .5) * ${(2 * RELIEF_SLOPE).toFixed(1)};
  return vec4f(t.r, vec2f(g.x * turn.x + g.y * turn.y, g.y * turn.x - g.x * turn.y) / size, t.a);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let fromEye = fragmentInputs.at - uniforms.eye;
  let len = length(fromEye);
  let ray = fromEye / len;
  let on = farOn(ray);
  let gone = farOut(ray, uniforms.eye);
  if (on < .002 || gone < mix(${share(FAR_JOIN.floor.from - FAR_JOIN.torn)}, ${share(FAR_JOIN.veil.from - FAR_JOIN.torn)}, fragmentInputs.veil) * uniforms.fogFar.y) { discard; }
  let s = uniforms.fogSize.x;
  let ping = select(vec3f(0.), pingFog(fragmentInputs.at.xz), uniforms.pingHue.w > .5);
  let q = uniforms.fogPlace.xy + (fragmentInputs.at.xz - ping.yz) * s + (1. - fragmentInputs.veil) * vec2f(.23, .41);
  let point = len * uniforms.fogFar.z * s * ${RELIEF_SIZE.toFixed(1)};
  let wave = .08 * (sin(6.2831853 * vec2f(dot(q, vec2f(.35, .80)), dot(q, vec2f(.75, -.45))) + vec2f(0., 1.)) + .5 * sin(6.2831853 * vec2f(dot(q, vec2f(-1.15, 1.30)), dot(q, vec2f(1.45, .95))) + vec2f(2., 4.)));
  let a = fold(q + wave, vec2f(.20, .10), vec2f(.35, .10), vec2f(.0, .0), point);
  let bays = smoothstep(uniforms.fogFar.y, uniforms.fogFar.y + 420., gone);
  let lies = clamp(fragmentInputs.at.xz, vec2f(-${LIES_EDGE}), vec2f(${LIES_EDGE})) + (a.xw - vec2f(.5, .4)) * vec2f(260., 220.) * (1. + 1.5 * bays) + wave * 1700. * bays;
  var whole: f32 = min(1., textureSampleLevel(areaLies, areaLiesSampler, uniforms.fogLies.xy + vec2f(lies.x, -lies.y) * uniforms.fogLies.w, 0.).r / max(.004, uniforms.fogLies.z));
  if (whole < .01) { discard; }
  var bend: vec2f = (a.xw - vec2f(.5, .4)) * vec2f(.10, .06);
  let b = fold(q + wave + bend, vec2f(-.15, .60), vec2f(.80, -.30), vec2f(.13, .37), point);
  bend += (b.xw - vec2f(.5, .4)) * vec2f(.15, -.09);
  var c: vec4f = vec4f(.5);
  if (fragmentInputs.veil > .5 || gone < uniforms.fogFar.y) { c = fold(q + wave * .25 + bend, vec2f(1.35, .85), vec2f(1.60, .90), vec2f(.26, .74), max(point, 5. * (1. - fragmentInputs.veil))); }
  var here: f32 = farIn(gone, a.x * .1 + b.x * .25 + c.x * .65, fragmentInputs.veil) * on;
  whole *= 1. + 1.8 * (b.x - .5) * (1. - whole);
  here *= smoothstep(0., .4, whole);
  if (here < .002) { discard; }
  var h: f32 = .42 * a.x + .30 * b.x;
  var slope: vec2f = .50 * a.yz + .42 * b.yz;
  var wisp: f32 = b.w;
  if (fragmentInputs.veil > .5) {
    h += .18 * c.x;
    slope += .28 * c.yz;
    wisp *= .35 + .65 * c.w;
    if (uniforms.sun.z > .5) {
      let d = fold(q + wave * .25 + bend + (c.xw - vec2f(.5, .4)) * vec2f(.045, .03), vec2f(3.95, -1.70), vec2f(3., -1.), vec2f(.39, .11), point);
      h += .10 * d.x;
      slope += .10 * d.yz;
    } else { h += .05; }
  } else {
    h += .14;
    wisp *= .5;
  }
  h = .5 + (h - .5) * 1.6;
  let side = -dot(slope, uniforms.sun.xy) * .34;
  let lit = .5 + .5 * side / sqrt(1. + side * side);
  let top = smoothstep(.05, .95, h);
  wisp *= smoothstep(.3, .7, h);
  var light: vec3f = uniforms.fogColor * (.17 + .35 * top) + uniforms.fogGlow * (.08 + .74 * lit * (.25 + .75 * top) + .19 * wisp);
  light *= mix(.84, 1., fragmentInputs.veil);
  light *= farRise(gone / uniforms.fogFar.y + (a.x - .5) * .8, uniforms.fogShape.w, uniforms.fogShape.x);
  let billow = .05 + .9 * top * lit + .5 * wisp;
  light += uniforms.fogStrikeHue * uniforms.fogSize.w * .22 * billow;
  if (uniforms.fogStrike.w > .001) {
    let d = (fragmentInputs.at - uniforms.fogStrike.xyz) * vec3f(1., .35, 1.);
    let gap = dot(d, d) / uniforms.fogStrikeWide;
    light += uniforms.fogStrikeHue * uniforms.fogStrike.w * (1.5 * exp(-gap / 2600.) + .11 * exp(-gap / 9000.)) * billow;
  }
  if (ping.x > .001) { light += uniforms.pingHue.rgb * ping.x * (.05 + .95 * billow); }
  let lane = mix(1., .40 + 1.1 * top, uniforms.fogShape.w);
  let sigma = uniforms.fogLies.z * whole * lane * (.0035 + .040 * (60. / (60. + uniforms.fogShape.z * .25)));
  var deep: f32 = mix(${FLOOR_DEEP_M.toFixed(1)}, ${VEIL_DEEP_M.toFixed(1)}, fragmentInputs.veil) / -ray.y;
  deep *= 1. + ${FAR_COVER.toFixed(1)} * uniforms.fogShape.x * uniforms.fogShape.x * smoothstep(1.1, 1.9, gone / uniforms.fogFar.y + (a.x - .5) * .5);
  let alpha = (1. - exp(-sigma * deep)) * uniforms.fogSize.y * here;
  let grain = fract(52.9829189 * fract(dot(fragmentInputs.position.xy, vec2f(.06711056, .00583715)))) - .5;
  fragmentOutputs.color = vec4f(ceiling(light) * alpha + grain / 255. * alpha, alpha);
}
`;
