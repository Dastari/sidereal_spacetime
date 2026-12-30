import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
import { quadVertexWGSL, nearestWGSL } from "./stellar-parts";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { StarLook } from "@sidereal/content/stars";
import { AREA_SKY, AREA_SKY_UNIFORMS } from "./area-sky";
import { noise, skyPlates } from "./shaders";
import {
  nearest,
  planeFor,
  quadVertex,
  type StarPart,
  type StarSky,
} from "./stellar-parts";

/** How far it bends the light, in radii of the dark disc. */
export const LENS_REACH = 5.4;
const REACH = LENS_REACH.toFixed(1);
/** Lengths in the shader are in horizons: the dark disc that is seen is 2.6 of them. */
const SEEN = "2.6";

/** The pictures of the sky, read without slopes: a browser refuses those after `discard`. */
const lensSky = skyPlates
  .replace("varying vec3 vLocal;", "")
  .replace(/texture2D\((\w+),([\w.]+)\)/g, "texture2DLodEXT($1,$2,0.)");
// Branches and discarded rays make implicit texture derivatives invalid on WebGPU.
const lensArea = AREA_SKY.replace(
  "vec3 areaSky(vec3 d){",
  `
vec4 lensSample(vec2 uv){return texture2DLodEXT(areaNoise,uv,0.);}
vec3 areaSky(vec3 d){`,
).replaceAll("texture2D(areaNoise,", "lensSample(");
const fragment = (sky: boolean, cube: boolean) => /* glsl */ `
${lensSky}
${sky ? "uniform float areaShare;\n" + lensArea : ""}
${cube ? "uniform samplerCube skyCube;" : ""}
varying vec3 vRel;
uniform vec3 eye;
uniform float time;
uniform vec3 axis;
uniform vec3 deep;
uniform vec3 body;
uniform vec3 core;
${noise}${nearest}
/** The sky in a direction, with stars of its own: those of the real sky lie behind this picture. */
vec3 behind(vec3 d){
 ${sky ? "" : "return vec3(0.);"}
 vec3 c=vec3(.005,.008,.028)+skyPictures(d);
 ${cube ? "c+=textureCubeLodEXT(skyCube,d,0.).rgb*gasStrength;" : ""}
 ${sky ? "if(areaShare>.001)c=mix(c,areaSky(d),areaShare);" : ""}
 vec3 g=d*46.,i=floor(g);
 float h=hash31(i+3.1);
 if(h>.72){
  vec3 at=normalize(i+.3+.4*vec3(hash31(i+11.7),hash31(i+23.9),hash31(i+41.3)));
  float r=length(d-at)/(.0007+.0012*pow(hash31(i+57.),3.));
  c+=mix(vec3(1.,.8,.6),vec3(.7,.83,1.),hash31(i+71.))*exp(-r*r*1.4)*(.5+.7*hash31(i+83.));
 }
 return c;
}
/** The matter that turns round it: r from the middle, p in the plane, v the way the light goes. */
vec4 ring(vec3 p,float r,vec3 v){
 float in_=smoothstep(2.7,3.5,r),out_=1.-smoothstep(5.8,9.6,r);
 // Closer in it turns faster. Two pictures of it take turns, so that it never winds up.
 float speed=2.3/(r*sqrt(r));
 vec3 u=normalize(cross(axis,vec3(.31,.17,.94)));vec3 w=cross(axis,u);
 float a=atan(dot(p,w),dot(p,u));
 float t=time*.22,f=fract(t),streaks=0.;
 for(int k=0;k<2;k++){
  float part=k==0?f:fract(t+.5),seed=floor(k==0?t:t+.5)*7.3+float(k)*31.;
  float b=a-speed*(part-.5)*9.;
  vec3 q=vec3(cos(b)*r*.42,sin(b)*r*.42,r*2.1+seed);
  float s=noise3(q)*.5+noise3(q*vec3(2.1,2.1,3.7)+5.)*.32+noise3(q*vec3(4.3,4.3,9.)+9.)*.18;
  streaks+=s*(1.-abs(part*2.-1.));
 }
 float gap=smoothstep(.22,.62,streaks);
 float heat=pow(3.2/r,1.5);
 // What comes towards the eye is brighter, what goes away is darker.
 vec3 way=normalize(cross(axis,p));
 float beam=1./(1.-.52*sqrt(3./max(r,3.))*dot(way,-v));
 beam=beam*beam*beam*.52;
 float light=heat*beam*(.1+1.7*gap);
 // The bright side keeps its streaks.
 light/=1.+light*.42;
 vec3 c=mix(deep,body,smoothstep(.05,.55,light));
 c=mix(c,core,smoothstep(.62,1.55,light)*.85);
 return vec4(c*min(.42+light*1.1,1.5),in_*out_*clamp(.24+gap*.95,0.,1.));
}
void main(){
 vec4 n=nearest(eye,vRel);
 if(n.w>${REACH})discard;
 vec3 d=normalize(vRel-eye),o=eye*${SEEN};
 float far=${REACH}*${SEEN};
 if(n.w>3.9){
  // Beside the ring the way is hardly bent and can be written down: half of the picture costs nothing.
  float wide=n.w*${SEEN};
  float turn=(2./wide+2.95/(wide*wide))*sqrt(max(0.,1.-wide*wide/(far*far)));
  vec3 off=normalize(d-n.xyz*turn);
  gl_FragColor=vec4(behind(normalize(mix(off,d,smoothstep(${REACH}*.45,${REACH}*.97,n.w)))),1.);
  return;
 }
 // From the edge of the space that it bends, or from the camera inside it.
 float b=dot(o,d),k=b*b-dot(o,o)+far*far;
 vec3 p=o+d*max(0.,-b-sqrt(max(k,0.))),v=d;
 vec3 h=cross(p,v);float h2=dot(h,h);
 vec3 light=vec3(0.);float through=1.;bool gone=false;
 float side=dot(p,axis);
 for(int i=0;i<72;i++){
  float r2=dot(p,p),r=sqrt(r2);
  if(r<1.02){gone=true;break;}
  if(r>far*1.02&&dot(p,v)>0.)break;
  float step_=clamp(r*.16,.07,1.3);
  // Thin steps where the ring is crossed.
  step_=min(step_,max(.09,abs(side)*.55+.05));
  v+=-1.5*h2*p/(r2*r2*r)*step_;
  vec3 to=p+v*step_;
  float now=dot(to,axis);
  if(side*now<0.){
   vec3 hit=mix(p,to,side/(side-now));float hr=length(hit);
   if(hr>2.6&&hr<9.8){vec4 m=ring(hit,hr,normalize(v));light+=m.rgb*m.a*through;through*=1.-m.a;}
  }
  side=now;p=to;
  if(through<.02)break;
 }
 // Towards the edge of the picture the light bends less and less, so that it meets the real sky.
 vec3 out_=normalize(mix(d,normalize(v),1.-smoothstep(${REACH}*.45,${REACH}*.97,n.w)));
 vec3 c=light+(gone?vec3(0.):behind(out_)*through);
 // The thin ring of light that went round it once.
 c+=mix(body,core,.5)*exp(-pow((n.w-1.02)*22.,2.))*.6*through;
 gl_FragColor=vec4(c,1.);
}`;

/** A black hole: a dark disc, the ring of hot matter round it, bent over and under the disc, and the
 * bent sky. One plane whose shader follows the light backwards. */
export function createBlackHole(
  scene: Scene,
  name: string,
  look: StarLook,
  options: { radius: number; sky?: StarSky },
): StarPart {
  const root = new TransformNode(`${name}:turns`, scene),
    plane = CreatePlane(`${name}:lens`, { size: LENS_REACH * 2 }, scene),
    cube = options.sky?.cube?.();
  plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
  const material = new ShaderMaterial(
    `${name}:lens-material`,
    scene,
    useNativeShaders(scene)
      ? { vertexSource: quadVertexWGSL, fragmentSource: fragmentWGSL }
      : {
          vertexSource: quadVertex,
          fragmentSource: fragment(!!options.sky, !!cube),
        },
    {
      defines: useNativeShaders(scene)
        ? [
            ...(options.sky ? ["#define LENS_SKY"] : []),
            ...(cube ? ["#define LENS_CUBE"] : []),
          ]
        : [],
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: [
        ...["world", "viewProjection", "radius", "eye", "time", "axis"],
        "planeDepth",
        ...(options.sky ? ["areaShare", ...AREA_SKY_UNIFORMS] : []),
        ...["deep", "body", "core", "tint", "tint2", "gasStrength"],
      ],
      samplers: [
        "nebula",
        "nebula2",
        ...(options.sky ? ["areaNoise"] : []),
        ...(cube ? ["skyCube"] : []),
      ],
    },
  );
  // Seen from above, where the ships fly, the ring is nearly on edge: that is where it shows its arch.
  material.setVector3("axis", new Vector3(-0.35, 0.27, 0.9).normalize());
  material.setFloat("radius", options.radius);
  material.backFaceCulling = false;
  for (const c of ["deep", "body", "core"] as const)
    material.setVector3(c, Vector3.FromArray(look[c]));
  if (cube) material.setTexture("skyCube", cube);
  options.sky?.bind(material);
  plane.material = material;
  return {
    root,
    meshes: [plane],
    materials: [material],
    update(time, eye) {
      plane.scaling.setAll(planeFor(LENS_REACH, eye));
      // It paints the sky anew. A station or a ship beside the hole stays in front of that.
      material.setFloat(
        "planeDepth",
        1 + LENS_REACH / Math.max(1, eye.length()),
      );
      options.sky?.bind(material);
      material.setFloat("time", time);
      material.setVector3("eye", eye);
    },
  };
}

const fragmentWGSL = /* wgsl */ `
var nebulaSampler: sampler;
var nebula: texture_2d<f32>;
var nebula2Sampler: sampler;
var nebula2: texture_2d<f32>;
uniform tint2: vec3f;
uniform gasStrength: f32;
uniform tint: vec3f;
fn skyPlate(p: vec3f, core: vec3f) -> vec3f {
  let right = normalize(cross(core, vec3f(0., 1., 0.)));
  let up = cross(right, core);
  let forward = dot(p, core);
  var uv: vec2f = vec2f(dot(p, right), dot(p, up)) / max(.1, forward) * .78 + .5;
  uv = (floor(uv * vec2f(1536., 1024.)) + .5) / vec2f(1536., 1024.);
  let seam = smoothstep(0., .15, uv.x) * smoothstep(0., .15, 1. - uv.x) * smoothstep(.1, .5, forward);
  let poles = smoothstep(0., .15, uv.y) * smoothstep(0., .15, 1. - uv.y);
  return vec3f(clamp(uv, vec2f(.001), vec2f(.999)), seam * poles);
}
fn skyPictures(p: vec3f) -> vec3f {
  let rpgPlate = skyPlate(p, normalize(vec3f(.74, -.58, .355)));
  let downPlate = skyPlate(p, normalize(vec3f(-.20, -.96, -.18)));
  let rpg = vec4f(textureSampleLevel(nebula, nebulaSampler, rpgPlate.xy, 0.).rgb, rpgPlate.z);
  let downward = vec4f(textureSampleLevel(nebula, nebulaSampler, downPlate.xy, 0.).rgb, downPlate.z);
  let image = mix(rpg.rgb * rpg.a, downward.rgb * downward.a, smoothstep(.78, .97, -p.y));
  let rpg2 = vec4f(textureSampleLevel(nebula2, nebula2Sampler, rpgPlate.xy, 0.).rgb, rpgPlate.z);
  let downward2 = vec4f(textureSampleLevel(nebula2, nebula2Sampler, downPlate.xy, 0.).rgb, downPlate.z);
  let image2 = mix(rpg2.rgb * rpg2.a, downward2.rgb * downward2.a, smoothstep(.78, .97, -p.y));
  return (image * uniforms.tint + image2 * uniforms.tint2) * .65;
}
#ifdef LENS_SKY
uniform areaShare: f32;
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
fn lensSample(uv: vec2f) -> vec4f {
  return textureSampleLevel(areaNoise, areaNoiseSampler, uv, 0.);
}
fn areaSky(d: vec3f) -> vec3f {
  let p = skyPlane(d);
  let t = uniforms.areaMove.x;
  let at = p * .23 + d.y * vec2f(.19, -.13) + uniforms.areaMove.yz;
  if (uniforms.skyMotion < .5) {
    let cloud = lensSample(at * 2.).rg;
    let body = smoothstep(.29, .71, cloud.r);
    return (mix(uniforms.skyLow, uniforms.skyBody, body) + uniforms.skyCrest * body * cloud.g * .45) * (1. - uniforms.skyHow.z * cloud.g * .56) * mix(uniforms.skyHow.w, 1., smoothstep(-.75, -.25, d.y));
  }
  let wide = lensSample(at + vec2f(t * .0010, -t * .0006));
  let bend = (wide.rg - .5) * .34;
  let mid = lensSample(at * 1.9 + bend + vec2f(-t * .0021, t * .0013) + .37);
  let curl = bend * 1.4 + (mid.rg - .5) * .42;
  let fold = lensSample(at * 4.3 + curl + vec2f(t * .0026, t * .0034));
  let fine = lensSample(at * 11. - curl * 1.8 - vec2f(t * .004, t * .0022) + .13);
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
    let a = lensSample(at * 3.1 + curl * 1.6 + vec2f(t * .0052, -t * .0041) + .71);
    let line = 1. - abs(a.g * 2. - 1.);
    let lit = smoothstep(.42, .72, mid.b * .55 + wide.r * .45) * (.55 + .45 * sin(t * .7 + wide.g * 23. + a.r * 9.));
    c += (uniforms.skyTorn * pow(line, 9.) * .55 + mix(uniforms.skyTorn, vec3f(1.), .72) * smoothstep(.955, .995, line) * .85) * max(0., lit) * uniforms.skyHow.y;
  }
  return c;
}
#endif
#ifdef LENS_CUBE
var skyCubeSampler: sampler;
var skyCube: texture_cube<f32>;
#endif
varying vRel: vec3f;
uniform eye: vec3f;
uniform time: f32;
uniform axis: vec3f;
uniform deep: vec3f;
uniform body: vec3f;
uniform core: vec3f;
${wgsl.noise}
${nearestWGSL}
fn behind(d: vec3f) -> vec3f {
#ifndef LENS_SKY
  return vec3f(0.);
#endif
  var c: vec3f = vec3f(.005, .008, .028) + skyPictures(d);
#ifdef LENS_CUBE
  c += textureSampleLevel(skyCube, skyCubeSampler, d, 0.).rgb * uniforms.gasStrength;
#endif
#ifdef LENS_SKY
  if (uniforms.areaShare > .001) { c = mix(c, areaSky(d), uniforms.areaShare); }
#endif
  let g = d * 46.;
  let i = floor(g);
  let h = hash31(i + 3.1);
  if (h > .72) {
    let at = normalize(i + .3 + .4 * vec3f(hash31(i + 11.7), hash31(i + 23.9), hash31(i + 41.3)));
    let r = length(d - at) / (.0007 + .0012 * pow(hash31(i + 57.), 3.));
    c += mix(vec3f(1., .8, .6), vec3f(.7, .83, 1.), hash31(i + 71.)) * exp(-r * r * 1.4) * (.5 + .7 * hash31(i + 83.));
  }
  return c;
}
fn ring(p: vec3f, r: f32, v: vec3f) -> vec4f {
  let in_ = smoothstep(2.7, 3.5, r);
  let out_ = 1. - smoothstep(5.8, 9.6, r);
  let speed = 2.3 / (r * sqrt(r));
  let u = normalize(cross(uniforms.axis, vec3f(.31, .17, .94)));
  let w = cross(uniforms.axis, u);
  let a = atan2(dot(p, w), dot(p, u));
  let t = uniforms.time * .22;
  let f = fract(t);
  var streaks: f32 = 0.;
  for (var k: i32 = 0; k < 2; k++) {
    let part = select(fract(t + .5), f, k == 0);
    let seed = floor(select(t + .5, t, k == 0)) * 7.3 + f32(k) * 31.;
    let b = a - speed * (part - .5) * 9.;
    let q = vec3f(cos(b) * r * .42, sin(b) * r * .42, r * 2.1 + seed);
    let s = noise3(q) * .5 + noise3(q * vec3f(2.1, 2.1, 3.7) + 5.) * .32 + noise3(q * vec3f(4.3, 4.3, 9.) + 9.) * .18;
    streaks += s * (1. - abs(part * 2. - 1.));
  }
  let gap = smoothstep(.22, .62, streaks);
  let heat = pow(3.2 / r, 1.5);
  let way = normalize(cross(uniforms.axis, p));
  var beam: f32 = 1. / (1. - .52 * sqrt(3. / max(r, 3.)) * dot(way, -v));
  beam = beam * beam * beam * .52;
  var light: f32 = heat * beam * (.1 + 1.7 * gap);
  light /= 1. + light * .42;
  var c: vec3f = mix(uniforms.deep, uniforms.body, smoothstep(.05, .55, light));
  c = mix(c, uniforms.core, smoothstep(.62, 1.55, light) * .85);
  return vec4f(c * min(.42 + light * 1.1, 1.5), in_ * out_ * clamp(.24 + gap * .95, 0., 1.));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let n = nearest(uniforms.eye, fragmentInputs.vRel);
  if (n.w > ${REACH}) { discard; }
  let d = normalize(fragmentInputs.vRel - uniforms.eye);
  let o = uniforms.eye * ${SEEN};
  let far = ${REACH} * ${SEEN};
  if (n.w > 3.9) {
    let wide = n.w * ${SEEN};
    let turn = (2. / wide + 2.95 / (wide * wide)) * sqrt(max(0., 1. - wide * wide / (far * far)));
    let off = normalize(d - n.xyz * turn);
    fragmentOutputs.color = vec4f(behind(normalize(mix(off, d, smoothstep(${REACH} * .45, ${REACH} * .97, n.w)))), 1.);
    return fragmentOutputs;
  }
  let b = dot(o, d);
  let k = b * b - dot(o, o) + far * far;
  var p: vec3f = o + d * max(0., -b - sqrt(max(k, 0.)));
  var v: vec3f = d;
  let h = cross(p, v);
  let h2 = dot(h, h);
  var light: vec3f = vec3f(0.);
  var through: f32 = 1.;
  var gone: bool = false;
  var side: f32 = dot(p, uniforms.axis);
  for (var i: i32 = 0; i < 72; i++) {
    let r2 = dot(p, p);
    let r = sqrt(r2);
    if (r < 1.02) {
      gone = true;
      break;
    }
    if (r > far * 1.02 && dot(p, v) > 0.) { break; }
    var step_: f32 = clamp(r * .16, .07, 1.3);
    step_ = min(step_, max(.09, abs(side) * .55 + .05));
    v += -1.5 * h2 * p / (r2 * r2 * r) * step_;
    let to = p + v * step_;
    let now = dot(to, uniforms.axis);
    if (side * now < 0.) {
      let hit = mix(p, to, side / (side - now));
      let hr = length(hit);
      if (hr > 2.6 && hr < 9.8) {
        let m = ring(hit, hr, normalize(v));
        light += m.rgb * m.a * through;
        through *= 1. - m.a;
      }
    }
    side = now;
    p = to;
    if (through < .02) { break; }
  }
  let out_ = normalize(mix(d, normalize(v), 1. - smoothstep(${REACH} * .45, ${REACH} * .97, n.w)));
  var c: vec3f = light + (select(behind(out_) * through, vec3f(0.), gone));
  c += mix(uniforms.body, uniforms.core, .5) * exp(-pow((n.w - 1.02) * 22., 2.)) * .6 * through;
  fragmentOutputs.color = vec4f(c, 1.);
}
`;
