import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
/**
 * The moving sky of an area: slow murk with veins of light, and lightning that runs through it. Its colours
 * and its temper are data (`MovingSky`). It
 * lies over the sky of the system as far as the ship is in the area, so the two can mix, and is drawn only
 * then. `AREA_SKY` asks one thing: which colour lies in this direction.
 */
import { qualityOf } from "../quality-presets";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { SPACE_VISTAS, type MovingSky } from "@sidereal/content/environment";
import { setMeshRole } from "../mesh-roles";
import { showBehindIce } from "./reviewed-native/planet-ice-copy";
import { skyVertex } from "./shaders";

/** Light above this is pressed together, so that a strike never fills the picture with white. */
export const softCeiling = (from: number, press: number) => /* glsl */ `
vec3 ceiling(vec3 c){float m=max(c.r,max(c.g,c.b));return c/(1.+max(0.,m-${from.toFixed(2)})*${press.toFixed(2)});}`;

/** The sky laid out flat round the point straight below, without a fold at the horizon: there what is over it would be
 * a mirror of what is under it. It folds more than 40 degrees over that. */
export const SKY_PLANE = /* glsl */ `
vec2 skyPlane(vec3 d){return d.xz*2.34*exp(1.2*d.y);}`;

/** Colour of the moving sky in direction d. Bind it with `bindAreaSky`. */
export const AREA_SKY = /* glsl */ `
uniform sampler2D areaNoise;
uniform float skyMotion;
uniform vec3 areaMove;     // seconds, and how far the ship has come, in turns of the picture
uniform vec4 areaBolt;     // direction of the lightning, and how bright it is
uniform vec2 areaBoltHow;  // light on the whole sky, and the dim flashes far away
uniform vec3 areaBoltHue;
uniform vec3 skyLow;
uniform vec3 skyBody;
uniform vec3 skyCrest;
uniform vec3 skyTorn;
uniform vec3 skyFlash;
uniform vec4 skyHow;       // calm, threads, how dark the hollows are, light seen from above
${softCeiling(0.42, 1.5)}
${SKY_PLANE}
float areaHash(float n){return fract(sin(n*127.1)*43758.5453);}
vec3 areaSky(vec3 d){
 vec2 p=skyPlane(d);
 float t=areaMove.x;
 vec2 at=p*.23+d.y*vec2(.19,-.13)+areaMove.yz;
 // Keep the authored field colour when motion is off. This branch runs
 // uniformly, without the folded noise, scrolling detail or distant flashes.
 if(skyMotion<.5){
  vec2 cloud=texture2D(areaNoise,at*2.).rg;
  float body=smoothstep(.29,.71,cloud.r);
  return (mix(skyLow,skyBody,body)+skyCrest*body*cloud.g*.45)
   *(1.-skyHow.z*cloud.g*.56)*mix(skyHow.w,1.,smoothstep(-.75,-.25,d.y));
 }
 // Big clouds bend the next smaller ones, and those the smallest: so they fold into each other.
 vec4 wide=texture2D(areaNoise,at+vec2(t*.0010,-t*.0006));
 vec2 bend=(wide.rg-.5)*.34;
 vec4 mid=texture2D(areaNoise,at*1.9+bend+vec2(-t*.0021,t*.0013)+.37);
 vec2 curl=bend*1.4+(mid.rg-.5)*.42;
 vec4 fold=texture2D(areaNoise,at*4.3+curl+vec2(t*.0026,t*.0034));
 vec4 fine=texture2D(areaNoise,at*11.-curl*1.8-vec2(t*.004,t*.0022)+.13);
 float wild=1.-skyHow.x;
 float murk=wide.r*.44+mid.g*.31+mix(.125,fold.r*.17+fine.r*.08,wild);
 float body=smoothstep(.33,.66,murk);
 // Crests of the folds, and torn bright edges where a cloud ends.
 float crest=1.-abs(fold.r*2.-1.);crest*=crest*crest;
 float torn=(murk-.51)/.05;torn=exp(-torn*torn)*(.25+.75*smoothstep(.35,.75,fine.g*.6+fold.b*.5));
 float hollow=smoothstep(.62,.26,mid.r*.62+wide.g*.38);
 float breath=.8+.2*sin(t*.19+wide.g*9.);
 torn*=mix(1.,.45,skyHow.x);
 vec3 c=mix(skyLow,skyBody,body);
 c+=skyCrest*crest*body*breath*mix(1.,.5,skyHow.x);
 c+=skyTorn*torn*breath;
 // Seen from above it is deep and dark while nothing strikes, from the helm it is a view.
 c*=(1.-skyHow.z*hollow)*mix(skyHow.w,1.,smoothstep(-.75,-.25,d.y));
 // Far glows that light a cloud from within: slow, and seldom.
 for(int i=0;i<3;i++){
  float k=float(i),n=t*(.043+k*.007)+k*.37,cell=floor(n),ph=n-cell;
  vec2 q=p-(vec2(areaHash(cell+k*17.),areaHash(cell*1.7+k*29.+5.))-.5)*2.2;
  float glow=smoothstep(0.,.03,ph)*exp(-ph*13.);
  c+=skyFlash*glow*areaBoltHow.y*exp(-dot(q,q)*7.)*(.10+1.2*body*(1.-.6*hollow)+.8*torn);
 }
 // A strike lights the clouds round it: their crests and edges, not a round patch.
 if(areaBolt.w>.001){
  float near=max(0.,dot(d,areaBolt.xyz));
  float shape=.01+.30*body*body+.95*crest*body+1.2*torn;
  c+=areaBoltHue*areaBolt.w*(areaBoltHow.x*.05+pow(near,11.)*.75)*shape*(1.-.7*hollow);
 }
 c=ceiling(c);
 // White-hot threads crawl along the folds, thick with light round them. Over the ceiling, or they would be dull.
 if(skyHow.y>.001){
  vec4 a=texture2D(areaNoise,at*3.1+curl*1.6+vec2(t*.0052,-t*.0041)+.71);
  float line=1.-abs(a.g*2.-1.),lit=smoothstep(.42,.72,mid.b*.55+wide.r*.45)*(.55+.45*sin(t*.7+wide.g*23.+a.r*9.));
  c+=(skyTorn*pow(line,9.)*.55+mix(skyTorn,vec3(1.),.72)*smoothstep(.955,.995,line)*.85)*max(0.,lit)*skyHow.y;
 }
 return c;
}
`;
export const AREA_SKY_UNIFORMS = [
  ...["skyMotion", "areaMove", "areaBolt", "areaBoltHow", "areaBoltHue"],
  ...["skyLow", "skyBody", "skyCrest", "skyTorn", "skyFlash", "skyHow"],
];
export const areaSkyFragment = /* glsl */ `
precision highp float;
varying vec3 vLocal;
uniform float share;
${AREA_SKY}
void main(){
 vec3 c=areaSky(normalize(vLocal));
 // Half a step of grain keeps the dark parts free of bands.
 float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 gl_FragColor=vec4(c+grain/255.,share);
}`;

export interface AreaSkyNow {
  /** Seconds. */
  readonly age: number;
  readonly still?: boolean;
  /** The ship in the system, metres. */
  readonly x: number;
  readonly y: number;
  readonly bolt?: {
    /** From the camera to it. */
    readonly direction: Vector3;
    /** 0 to 1. */
    readonly light: number;
    readonly hue: readonly [number, number, number];
  };
  /** 0 to 1: the dim flashes far away in the clouds. */
  readonly flashes?: number;
  readonly look: MovingSky;
}
/** Several moving skies at once are one between them. `weight` adds up to 1. */
export function mixSkies(
  of: readonly { sky: MovingSky; weight: number }[],
): MovingSky {
  const first = of[0]!.sky;
  if (of.length === 1) return first;
  const one = (key: "calm" | "threads" | "hollow" | "above" | "speed") =>
      of.reduce((sum, { sky, weight }) => sum + sky[key] * weight, 0),
    rgb = (key: "low" | "body" | "crest" | "torn" | "flash") => {
      const at = (i: 0 | 1 | 2) =>
        of.reduce((sum, { sky, weight }) => sum + sky[key][i] * weight, 0);
      return [at(0), at(1), at(2)] as const;
    };
  return {
    ...{ low: rgb("low"), body: rgb("body"), crest: rgb("crest") },
    ...{ torn: rgb("torn"), flash: rgb("flash"), calm: one("calm") },
    ...{ threads: one("threads"), hollow: one("hollow") },
    ...{ above: one("above"), speed: one("speed") },
  };
}
/** The ship's way goes round after this, so its place stays exact far out in a system. */
const TURN_M = 26_000;
/** Ten turns: each share of it that the shader reads (such as 4.3) is whole by then, so nothing jumps. */
const turn = (v: number) => (v / TURN_M) % 10;
const NONE = new Vector4();
/** Everything `AREA_SKY` reads, for any material that has it in its shader. */
export function bindAreaSky(
  m: ShaderMaterial,
  noise: BaseTexture,
  { age, x, y, bolt, flashes = 0, look, still }: AreaSkyNow,
) {
  m.setFloat("skyMotion", !still && qualityOf(m.getScene()).sky ? 1 : 0);
  m.setVector3("skyLow", Vector3.FromArray(look.low));
  m.setVector3("skyBody", Vector3.FromArray(look.body));
  m.setVector3("skyCrest", Vector3.FromArray(look.crest));
  m.setVector3("skyTorn", Vector3.FromArray(look.torn));
  m.setVector3("skyFlash", Vector3.FromArray(look.flash));
  m.setVector4(
    "skyHow",
    new Vector4(look.calm, look.threads, look.hollow, look.above),
  );
  m.setTexture("areaNoise", noise);
  m.setVector3("areaMove", new Vector3(age % 10_000, turn(x), -turn(y)));
  m.setVector2("areaBoltHow", new Vector2(1, flashes));
  if (!bolt || bolt.light <= 0) return void m.setVector4("areaBolt", NONE);
  const { x: a, y: b, z: c } = bolt.direction;
  m.setVector4("areaBolt", new Vector4(a, b, c, bolt.light));
  m.setVector3("areaBoltHue", Vector3.FromArray(bolt.hue));
}

/** Drawn over the stars and under everything else that is clear. */
export const AREA_SKY_ORDER = -2;
export function createAreaSky(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
) {
  const mesh = CreateSphere(
    "area-sky",
    { diameter: 1200, segments: 16, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  setMeshRole(mesh, "environment");
  showBehindIce(mesh);
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.alphaIndex = AREA_SKY_ORDER;
  const material = new ShaderMaterial(
    "area-sky",
    scene,
    useNativeShaders(scene)
      ? { vertexSource: wgsl.skyVertex, fragmentSource: areaSkyFragmentWGSL }
      : { vertexSource: skyVertex, fragmentSource: areaSkyFragment },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: ["world", "viewProjection", "share", ...AREA_SKY_UNIFORMS],
      samplers: ["areaNoise"],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  mesh.material = material;
  mesh.setEnabled(false);
  const look = SPACE_VISTAS.find((v) => v.moving)!.moving!;
  bindAreaSky(material, noise, { ...{ age: 0, x: 0, y: 0 }, look });
  material.setVector3("areaBoltHue", Vector3.Zero());
  material.setFloat("share", 0);
  let current: AreaSkyNow | undefined;
  let weight = 0;
  return {
    /** A lens sees exactly the same mix and clock as the sky sphere. */
    bindLens(lens: ShaderMaterial) {
      lens.setFloat("areaShare", weight);
      if (current) bindAreaSky(lens, noise, current);
      else lens.setTexture("areaNoise", noise);
    },
    mesh,
    ready: () => material.isReady(mesh),
    /** `share` 0 to 1. */
    update(share: number, camera: Vector3, now: AreaSkyNow) {
      current = share > 0.001 ? now : undefined;
      weight = current ? Math.min(1, share) : 0;
      mesh.setEnabled(share > 0.001);
      if (share <= 0.001) return;
      mesh.position.copyFrom(camera);
      material.setFloat("share", weight);
      bindAreaSky(material, noise, now);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}

const areaSkyFragmentWGSL = /* wgsl */ `
varying vLocal: vec3f;
uniform share: f32;
var areaNoiseSampler: sampler;
var areaNoise: texture_2d<f32>;
uniform skyMotion: f32;
uniform areaMove: vec3f;
uniform areaBolt: vec4f;
uniform areaBoltHow: vec2f;
uniform areaBoltHue: vec3f;
uniform skyLow: vec3f;
uniform skyBody: vec3f;
uniform skyCrest: vec3f;
uniform skyTorn: vec3f;
uniform skyFlash: vec3f;
uniform skyHow: vec4f;
fn ceiling(c: vec3f) -> vec3f {
  let m = max(c.r, max(c.g, c.b));
  return c / (1. + max(0., m - 0.42) * 1.50);
}
fn skyPlane(d: vec3f) -> vec2f {
  return d.xz * 2.34 * exp(1.2 * d.y);
}
fn areaHash(n: f32) -> f32 {
  return fract(sin(n * 127.1) * 43758.5453);
}
fn areaSky(d: vec3f) -> vec3f {
  let p = skyPlane(d);
  let t = uniforms.areaMove.x;
  let at = p * .23 + d.y * vec2f(.19, -.13) + uniforms.areaMove.yz;
  if (uniforms.skyMotion < .5) {
    let cloud = textureSample(areaNoise, areaNoiseSampler, at * 2.).rg;
    let body = smoothstep(.29, .71, cloud.r);
    return (mix(uniforms.skyLow, uniforms.skyBody, body) + uniforms.skyCrest * body * cloud.g * .45) * (1. - uniforms.skyHow.z * cloud.g * .56) * mix(uniforms.skyHow.w, 1., smoothstep(-.75, -.25, d.y));
  }
  let wide = textureSample(areaNoise, areaNoiseSampler, at + vec2f(t * .0010, -t * .0006));
  let bend = (wide.rg - .5) * .34;
  let mid = textureSample(areaNoise, areaNoiseSampler, at * 1.9 + bend + vec2f(-t * .0021, t * .0013) + .37);
  let curl = bend * 1.4 + (mid.rg - .5) * .42;
  let fold = textureSample(areaNoise, areaNoiseSampler, at * 4.3 + curl + vec2f(t * .0026, t * .0034));
  let fine = textureSample(areaNoise, areaNoiseSampler, at * 11. - curl * 1.8 - vec2f(t * .004, t * .0022) + .13);
  let wild = 1. - uniforms.skyHow.x;
  let murk = wide.r * .44 + mid.g * .31 + mix(.125, fold.r * .17 + fine.r * .08, wild);
  let body = smoothstep(.33, .66, murk);
  var crest: f32 = 1. - abs(fold.r * 2. - 1.);
  crest *= crest * crest;
  var torn: f32 = (murk - .51) / .05;
  torn = exp(-torn * torn) * (.25 + .75 * smoothstep(.35, .75, fine.g * .6 + fold.b * .5));
  let hollow = smoothstep(.62, .26, mid.r * .62 + wide.g * .38);
  let breath = .8 + .2 * sin(t * .19 + wide.g * 9.);
  torn *= mix(1., .45, uniforms.skyHow.x);
  var c: vec3f = mix(uniforms.skyLow, uniforms.skyBody, body);
  c += uniforms.skyCrest * crest * body * breath * mix(1., .5, uniforms.skyHow.x);
  c += uniforms.skyTorn * torn * breath;
  c *= (1. - uniforms.skyHow.z * hollow) * mix(uniforms.skyHow.w, 1., smoothstep(-.75, -.25, d.y));
  for (var i: i32 = 0; i < 3; i++) {
    let k = f32(i);
    let n = t * (.043 + k * .007) + k * .37;
    let cell = floor(n);
    let ph = n - cell;
    let q = p - (vec2f(areaHash(cell + k * 17.), areaHash(cell * 1.7 + k * 29. + 5.)) - .5) * 2.2;
    let glow = smoothstep(0., .03, ph) * exp(-ph * 13.);
    c += uniforms.skyFlash * glow * uniforms.areaBoltHow.y * exp(-dot(q, q) * 7.) * (.10 + 1.2 * body * (1. - .6 * hollow) + .8 * torn);
  }
  if (uniforms.areaBolt.w > .001) {
    let near = max(0., dot(d, uniforms.areaBolt.xyz));
    let shape = .01 + .30 * body * body + .95 * crest * body + 1.2 * torn;
    c += uniforms.areaBoltHue * uniforms.areaBolt.w * (uniforms.areaBoltHow.x * .05 + pow(near, 11.) * .75) * shape * (1. - .7 * hollow);
  }
  c = ceiling(c);
  if (uniforms.skyHow.y > .001) {
    let a = textureSample(areaNoise, areaNoiseSampler, at * 3.1 + curl * 1.6 + vec2f(t * .0052, -t * .0041) + .71);
    let line = 1. - abs(a.g * 2. - 1.);
    let lit = smoothstep(.42, .72, mid.b * .55 + wide.r * .45) * (.55 + .45 * sin(t * .7 + wide.g * 23. + a.r * 9.));
    c += (uniforms.skyTorn * pow(line, 9.) * .55 + mix(uniforms.skyTorn, vec3f(1.), .72) * smoothstep(.955, .995, line) * .85) * max(0., lit) * uniforms.skyHow.y;
  }
  return c;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let c = areaSky(normalize(fragmentInputs.vLocal));
  let grain = fract(52.9829189 * fract(dot(fragmentInputs.position.xy, vec2f(.06711056, .00583715)))) - .5;
  fragmentOutputs.color = vec4f(c + grain / 255., uniforms.share);
}
`;
