import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { PING_FOG_WGSL } from "../sensor-ping/fog";
import { qualityOf } from "../quality-presets";
/**
 * The upper side of the fog under the ships, where it is seen how it moves: wakes, whirls, tunnels and rings.
 * One sheet a few metres below them, so nothing that flies is ever covered. Its pattern is that of the fog
 * (`area-fog.ts`) with finer threads; the flow carries it, opens it and heaps it. Only there while the flow is.
 */
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { AmbienceFog } from "@sidereal/content/ambience";
import { setMeshRole } from "../mesh-roles";
import {
  bindPingFog,
  PING_FOG_GLSL,
  PING_FOG_UNIFORMS,
} from "../sensor-ping/fog";
import { AREA_FOG_ORDER, FOG_LIGHTS, type FogLight } from "./area-fog";
import { fromHigh } from "./area-far";
import { softCeiling } from "./area-sky";
import { FLOW_M, type FogFlow } from "./fog-flow";

const HEIGHT_M = -7,
  REACH_M = 178;
const vertexSource = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec2 at;
void main(){
 at=position.xz;
 gl_Position=worldViewProjection*vec4(position,1.);
}`;
const fragmentSource = /* glsl */ `
precision highp float;
varying vec2 at;
uniform sampler2D sheet;
uniform vec4 flowAt;
uniform float point; // a third of a point of the picture, in turns of the sheet, and 0 from near
void main(){
 vec2 uv=(at+flowAt.xy)/flowAt.z+.5;
 // From far above a point of the picture holds several of the sheet: a mean of them, or thin lines break into combs.
 if(point<=0.){gl_FragColor=texture2DLodEXT(sheet,uv,0.);return;}
 vec2 a=vec2(point,point*.4),b=vec2(-a.y,a.x);
 gl_FragColor=.25*(texture2DLodEXT(sheet,uv+a,0.)+texture2DLodEXT(sheet,uv-a,0.)+texture2DLodEXT(sheet,uv+b,0.)+texture2DLodEXT(sheet,uv-b,0.));
}`;

// Shade the bank on its own world grid. The depth-tested sheet above only
// composites it, regardless of window resolution or camera distance.
const paintSource = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D areaNoise;
uniform sampler2D flowSpeed;
uniform sampler2D flowBody;
uniform vec3 eye;
uniform vec4 place;    // where the ship is in the banks, and how far they have drifted, in turns
uniform vec4 flowAt;   // where the ship is in the flow, metres across, seconds since its last step
uniform vec4 how;      // turns a metre, how much is seen, lanes, light of a strike on all of it
uniform vec3 color;
uniform vec3 glow;
uniform vec4 strike;   // place from the ship, how bright
uniform vec3 strikeHue;
uniform float lights;
uniform float smoke;
uniform float wide;    // 0 from near, 1 from far above: there only its large shapes are left
uniform vec4 lightAt[${FOG_LIGHTS}];
uniform vec4 lightHue[${FOG_LIGHTS}];
${softCeiling(0.34, 1.9)}
${PING_FOG_GLSL}
void main(){
 vec2 at=(vUV-.5)*flowAt.z-flowAt.xy;
 float len=length(at);
 float there=(1.-smoothstep(${(REACH_M * 0.55).toFixed(1)},${REACH_M.toFixed(1)},len))*how.y;
 // Along the sheet it would be a hard line, and a wavy one across the lower half of a window.
 vec3 ray=normalize(vec3(at.x,${HEIGHT_M.toFixed(1)},at.y)-eye);
 there*=smoothstep(.40,.78,abs(ray.y));
 if(there<.004){gl_FragColor=vec4(0.);return;}
 vec2 uv=vUV;
 vec4 speed=texture2DLodEXT(flowSpeed,uv,0.);
 vec4 body=texture2DLodEXT(flowBody,uv,0.);
 float cell=2.5/flowAt.z;
 float east=texture2DLodEXT(flowBody,uv+vec2(cell,0.),0.).z;
 float south=texture2DLodEXT(flowBody,uv+vec2(0.,cell),0.).z;
 vec2 rise=vec2(east,south)-body.z;
 // Smoke folds over the lip of a hollow. Compress the longest displacements
 // so that fast jets turn into broad curls instead of stretched ribbons.
 vec2 shift=body.xy/(1.+max(smoke,wide)*.025*length(body.xy));
 vec3 ping=pingHue.w>.5?pingFog(at):vec3(0.);
 vec2 q=place.xy+(at-shift-ping.yz+smoke*rise*4.)*how.x;
 vec4 big=texture2DLodEXT(areaNoise,q+place.zw,0.);
 vec2 bend=(big.rg-.5)*.17;
 vec4 mid=texture2DLodEXT(areaNoise,q*4.+bend-place.zw*2.6,0.);
 // Its end is as torn as the banks and begins nearer to the ship the higher one looks from, so it goes over
 // into the fog out there without a ring.
 if(wide>0.)there*=1.-wide*smoothstep(${(REACH_M * 0.2).toFixed(1)},${REACH_M.toFixed(1)},len+110.*clamp(.4+(big.g-.5)*1.3+(mid.r-.5)*.8,0.,1.));
 // Each octave repeats after a whole turn, even as two area looks blend.
 vec2 threads=q*15.+(mid.rg-.5)*.62+place.zw*4.;
 vec2 puffs=q*7.+(mid.gr-.5)*.24+(big.rg-.5)*.20+place.wz*2.;
 // At the default scale a 0.5-0.75 m cell spans up to two texels at 15x before
 // the bend. Filter the folds before shading the narrow rim, or the sheet
 // magnifies single bright cells into steps. Puffs turn about half as fast.
 vec4 fine;
 if(smoke<=.001)fine=texture2DLodEXT(areaNoise,threads,2.);
 else if(smoke>=.999)fine=texture2DLodEXT(areaNoise,puffs,1.);
 else fine=mix(texture2DLodEXT(areaNoise,threads,2.),texture2DLodEXT(areaNoise,puffs,1.),smoke);
 float cloud=big.r*.42+mid.g*.36+fine.g*.22;
 float lane=smoothstep(.36,.68,cloud);
 // Widen the crest but keep its integral over the red channel near .18.
 float thread=smoothstep(.22,1.,1.-abs(fine.r*2.-1.))*.46+fine.b*.4;
 float hole=clamp(-body.z,0.,1.);
 float heap=smoothstep(0.,1.1,body.z);
 float stir=clamp(body.w,0.,1.);
 // Thin bright rims are for a look from near.
 thread=mix(thread,.35,.85*wide);heap*=1.-.94*wide;stir*=1.-.85*wide;hole*=1.-.35*wide;
 // The slope of a heap catches the light on one side: that is what makes it look round.
 float slope=clamp(.5+dot(rise,vec2(-.62,-.78))*1.6,0.,1.);
 float puff=smoothstep(.22,.83,.20*big.g+.32*mid.r+.48*fine.g);
 float quiet=mix(1.,lane,how.z);
 float a=.20*quiet*(1.-.9*hole*hole);
 a+=heap*(.10+.42*thread*(.4+.6*lane));
 a+=stir*(.02+.45*thread*thread*(.35+.65*lane))*(1.-.45*hole);
 float rolls=(.12+.26*puff)*quiet+.46*heap*(.4+.6*puff)+stir*(.12+.42*puff);
 a=mix(a,rolls*(1.-.94*hole*hole),smoke);
 a=min(.62,a)*there;
 if(a<.003){gl_FragColor=vec4(0.);return;}
 vec3 c=color*(.5+1.2*cloud*cloud);
 c+=glow*(.10+.34*cloud*thread+heap*(.10+.55*slope*slope)*(.4+.8*thread)+stir*.30*thread);
 float billow=.05+1.5*cloud*cloud*(.4+thread)+heap*slope*.8;
 vec3 soft=color*(.28+.94*puff)+glow*(.06+.24*cloud+.34*heap*slope+.24*stir*puff);
 c=mix(c,soft,smoke);
 billow=mix(billow,.08+.82*puff*puff+.62*heap*slope,smoke);
 c+=glow*speed.w*billow*1.1;
 c+=strikeHue*how.w*.10*billow;
 vec3 p=vec3(at.x,${HEIGHT_M.toFixed(1)},at.y);
 if(strike.w>.001){
  vec3 d=p-strike.xyz;
  c+=strikeHue*strike.w*.9*exp(-dot(d,d)/2600.)*billow;
 }
 for(int i=0;i<${FOG_LIGHTS};i++){
  if(float(i)>=lights)break;
  vec3 d=p-lightAt[i].xyz;
  float reach=lightAt[i].w;
  float near=1.-min(1.,dot(d,d)/(reach*reach));
  c+=lightHue[i].rgb*near*near*near*(.15+.8*billow);
 }
 if(ping.x>.001)c+=pingHue.rgb*ping.x*(.05+.9*billow+.25*thread);
 gl_FragColor=vec4(ceiling(c)*a,a);
}`;

export interface FogStreamNow {
  readonly fog: AmbienceFog;
  readonly place: Readonly<Vector4>;
  readonly lights?: readonly FogLight[];
  readonly strike?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly light: number;
    readonly hue: readonly [number, number, number];
    readonly near: boolean;
  };
}
export function createFogStream(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
) {
  const mesh = setMeshRole(new Mesh("fog-stream", scene), "environment"),
    r = Math.min(REACH_M, FLOW_M / 2);
  mesh.setVerticesData("position", [-r, 0, -r, r, 0, -r, r, 0, r, -r, 0, r]);
  mesh.setIndices([0, 1, 2, 0, 2, 3]);
  mesh.parent = parent;
  mesh.position.y = HEIGHT_M;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.alphaIndex = AREA_FOG_ORDER + 0.1;
  const material = new ShaderMaterial(
    "fog-stream",
    scene,
    useNativeShaders(scene)
      ? { vertexSource: vertexSourceWGSL, fragmentSource: fragmentSourceWGSL }
      : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: ["worldViewProjection", "flowAt", "point"],
      samplers: ["sheet"],
      needAlphaBlending: true,
    },
  );
  const paint = new EffectWrapper({
    shaderLanguage: useNativeShaders(scene)
      ? ShaderLanguage.WGSL
      : ShaderLanguage.GLSL,
    engine: scene.getEngine(),
    name: "fogStreamPaint",
    fragmentShader: useNativeShaders(scene) ? paintSourceWGSL : paintSource,
    uniforms: [
      "eye",
      "place",
      "flowAt",
      "how",
      "color",
      "glow",
      "strike",
      "strikeHue",
      "lights",
      "smoke",
      "wide",
      "lightAt",
      "lightHue",
      ...PING_FOG_UNIFORMS,
    ],
    samplers: ["areaNoise", "flowSpeed", "flowBody"],
  });
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.setTexture("sheet", noise);
  mesh.material = material;
  mesh.setEnabled(false);
  const how = new Vector4(),
    strikeAt = new Vector4(),
    color = new Vector3(),
    at = new Array<number>(FOG_LIGHTS * 4).fill(0),
    hue = new Array<number>(FOG_LIGHTS * 4).fill(0);
  let frame:
    | { flow: FogFlow; camera: Camera; now: FogStreamNow; much: number }
    | undefined;
  paint.onApplyObservable.add(() => {
    const { flow, camera, now, much } = frame!;
    const { fog, strike } = now;
    const effect = paint.effect;
    effect.setTexture("areaNoise", noise);
    effect.setTexture("flowSpeed", flow.speed);
    effect.setTexture("flowBody", flow.body);
    effect.setVector4("flowAt", flow.place as Vector4);
    effect.setVector4("place", now.place as Vector4);
    effect.setVector3("eye", camera.globalPosition);
    effect.setVector4(
      "how",
      how.set(1 / (fog.scaleM * 4), much, fog.lanes, strike?.light ?? 0),
    );
    effect.setVector3("color", color.set(...fog.color));
    effect.setVector3("glow", color.set(...fog.glow));
    effect.setVector4(
      "strike",
      strikeAt.set(
        ...([strike?.x ?? 0, strike?.y ?? 0, strike?.z ?? 0] as const),
        strike?.near ? strike.light : 0,
      ),
    );
    effect.setVector3("strikeHue", color.set(...(strike?.hue ?? [0, 0, 0])));
    const lights = now.lights ?? [],
      n = Math.min(FOG_LIGHTS, lights.length);
    for (let i = 0; i < n; i++) {
      const l = lights[i]!;
      at.splice(i * 4, 4, l.x, l.y, l.z, l.reach);
      hue.splice(i * 4, 4, ...l.color, 0);
    }
    const kind = qualityOf(scene).fogKind;
    effect.setFloat(
      "smoke",
      kind === "auto" ? (fog.smoke ?? 0) : kind === "smoke" ? 1 : 0,
    );
    effect.setFloat("lights", n);
    effect.setFloat("wide", fromHigh(camera.globalPosition.y));
    bindPingFog(effect, scene, (...hue) => effect.setFloat4("pingHue", ...hue));

    effect.setArray4("lightAt", at);
    effect.setArray4("lightHue", hue);
  });
  return {
    mesh,
    ready: () => material.isReady(mesh) && paint.isReady(),
    /** `shown` 0 to 1. */
    update(
      shown: number,
      camera: Camera | null,
      flow: FogFlow | undefined,
      now: FogStreamNow,
    ) {
      const much = shown * Math.min(1, now.fog.density * 1.25);
      if (!camera || !flow || much <= 0.004) {
        mesh.setEnabled(false);
        material.setTexture("sheet", noise);
        return;
      }
      frame = { flow, camera, now, much };
      flow.paint(paint);
      frame = undefined;
      material.setTexture("sheet", flow.sheet);
      material.setVector4("flowAt", flow.place as Vector4);
      // Metres of a point of the picture on the sheet, against those of the sheet itself.
      const high = Math.max(1, camera.globalPosition.y - HEIGHT_M),
        metres =
          (2 * Math.tan(camera.fov / 2) * high) /
          scene.getEngine().getRenderHeight();
      material.setFloat(
        "point",
        metres > (1.2 * FLOW_M) / flow.sheet.getSize().width
          ? (0.34 * metres) / FLOW_M
          : 0,
      );
      mesh.setEnabled(true);
    },
    dispose() {
      paint.dispose();
      mesh.dispose();
      material.dispose();
    },
  };
}

const vertexSourceWGSL = /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
varying at: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.at = vertexInputs.position.xz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.);
}
`;

const fragmentSourceWGSL = /* wgsl */ `
varying at: vec2f;
var sheetSampler: sampler;
var sheet: texture_2d<f32>;
uniform flowAt: vec4f;
uniform point: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let uv = (fragmentInputs.at + uniforms.flowAt.xy) / uniforms.flowAt.z + .5;
  if (uniforms.point <= 0.) {
    fragmentOutputs.color = textureSampleLevel(sheet, sheetSampler, uv, 0.);
    return fragmentOutputs;
  }
  let a = vec2f(uniforms.point, uniforms.point * .4);
  let b = vec2f(-a.y, a.x);
  fragmentOutputs.color = .25 * (textureSampleLevel(sheet, sheetSampler, uv + a, 0.) + textureSampleLevel(sheet, sheetSampler, uv - a, 0.) + textureSampleLevel(sheet, sheetSampler, uv + b, 0.) + textureSampleLevel(sheet, sheetSampler, uv - b, 0.));
}
`;

const paintSourceWGSL = /* wgsl */ `
varying vUV: vec2f;
var areaNoiseSampler: sampler;
var areaNoise: texture_2d<f32>;
var flowSpeedSampler: sampler;
var flowSpeed: texture_2d<f32>;
var flowBodySampler: sampler;
var flowBody: texture_2d<f32>;
uniform eye: vec3f;
uniform place: vec4f;
uniform flowAt: vec4f;
uniform how: vec4f;
uniform color: vec3f;
uniform glow: vec3f;
uniform strike: vec4f;
uniform strikeHue: vec3f;
uniform lights: f32;
uniform smoke: f32;
uniform wide: f32;
uniform lightAt: array<vec4f, ${FOG_LIGHTS}>;
uniform lightHue: array<vec4f, ${FOG_LIGHTS}>;
fn ceiling(c: vec3f) -> vec3f {
  let m = max(c.r, max(c.g, c.b));
  return c / (1. + max(0., m - 0.34) * 1.90);
}
${PING_FOG_WGSL}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let at = (fragmentInputs.vUV - .5) * uniforms.flowAt.z - uniforms.flowAt.xy;
  let len = length(at);
  var there: f32 = (1. - smoothstep(${(REACH_M * 0.55).toFixed(1)}, ${REACH_M.toFixed(1)}, len)) * uniforms.how.y;
  let ray = normalize(vec3f(at.x, ${HEIGHT_M.toFixed(1)}, at.y) - uniforms.eye);
  there *= smoothstep(.40, .78, abs(ray.y));
  if (there < .004) {
    fragmentOutputs.color = vec4f(0.);
    return fragmentOutputs;
  }
  let uv = fragmentInputs.vUV;
  let speed = textureSampleLevel(flowSpeed, flowSpeedSampler, uv, 0.);
  let body = textureSampleLevel(flowBody, flowBodySampler, uv, 0.);
  let cell = 2.5 / uniforms.flowAt.z;
  let east = textureSampleLevel(flowBody, flowBodySampler, uv + vec2f(cell, 0.), 0.).z;
  let south = textureSampleLevel(flowBody, flowBodySampler, uv + vec2f(0., cell), 0.).z;
  let rise = vec2f(east, south) - body.z;
  let shift = body.xy / (1. + max(uniforms.smoke, uniforms.wide) * .025 * length(body.xy));
  let ping = select(vec3f(0.), pingFog(at), uniforms.pingHue.w > .5);
  let q = uniforms.place.xy + (at - shift - ping.yz + uniforms.smoke * rise * 4.) * uniforms.how.x;
  let big = textureSampleLevel(areaNoise, areaNoiseSampler, q + uniforms.place.zw, 0.);
  let bend = (big.rg - .5) * .17;
  let mid = textureSampleLevel(areaNoise, areaNoiseSampler, q * 4. + bend - uniforms.place.zw * 2.6, 0.);
  if (uniforms.wide > 0.) { there *= 1. - uniforms.wide * smoothstep(${(REACH_M * 0.2).toFixed(1)}, ${REACH_M.toFixed(1)}, len + 110. * clamp(.4 + (big.g - .5) * 1.3 + (mid.r - .5) * .8, 0., 1.)); }
  let threads = q * 15. + (mid.rg - .5) * .62 + uniforms.place.zw * 4.;
  let puffs = q * 7. + (mid.gr - .5) * .24 + (big.rg - .5) * .20 + uniforms.place.wz * 2.;
  var fine: vec4f;
  if (uniforms.smoke <= .001) { fine = textureSampleLevel(areaNoise, areaNoiseSampler, threads, 2.); } else if (uniforms.smoke >= .999) { fine = textureSampleLevel(areaNoise, areaNoiseSampler, puffs, 1.); } else { fine = mix(textureSampleLevel(areaNoise, areaNoiseSampler, threads, 2.), textureSampleLevel(areaNoise, areaNoiseSampler, puffs, 1.), uniforms.smoke); }
  let cloud = big.r * .42 + mid.g * .36 + fine.g * .22;
  let lane = smoothstep(.36, .68, cloud);
  var threadValue: f32 = smoothstep(.22, 1., 1. - abs(fine.r * 2. - 1.)) * .46 + fine.b * .4;
  var hole: f32 = clamp(-body.z, 0., 1.);
  var heap: f32 = smoothstep(0., 1.1, body.z);
  var stir: f32 = clamp(body.w, 0., 1.);
  threadValue = mix(threadValue, .35, .85 * uniforms.wide);
  heap *= 1. - .94 * uniforms.wide;
  stir *= 1. - .85 * uniforms.wide;
  hole *= 1. - .35 * uniforms.wide;
  let slope = clamp(.5 + dot(rise, vec2f(-.62, -.78)) * 1.6, 0., 1.);
  let puff = smoothstep(.22, .83, .20 * big.g + .32 * mid.r + .48 * fine.g);
  let quiet = mix(1., lane, uniforms.how.z);
  var a: f32 = .20 * quiet * (1. - .9 * hole * hole);
  a += heap * (.10 + .42 * threadValue * (.4 + .6 * lane));
  a += stir * (.02 + .45 * threadValue * threadValue * (.35 + .65 * lane)) * (1. - .45 * hole);
  let rolls = (.12 + .26 * puff) * quiet + .46 * heap * (.4 + .6 * puff) + stir * (.12 + .42 * puff);
  a = mix(a, rolls * (1. - .94 * hole * hole), uniforms.smoke);
  a = min(.62, a) * there;
  if (a < .003) {
    fragmentOutputs.color = vec4f(0.);
    return fragmentOutputs;
  }
  var c: vec3f = uniforms.color * (.5 + 1.2 * cloud * cloud);
  c += uniforms.glow * (.10 + .34 * cloud * threadValue + heap * (.10 + .55 * slope * slope) * (.4 + .8 * threadValue) + stir * .30 * threadValue);
  var billow: f32 = .05 + 1.5 * cloud * cloud * (.4 + threadValue) + heap * slope * .8;
  let soft = uniforms.color * (.28 + .94 * puff) + uniforms.glow * (.06 + .24 * cloud + .34 * heap * slope + .24 * stir * puff);
  c = mix(c, soft, uniforms.smoke);
  billow = mix(billow, .08 + .82 * puff * puff + .62 * heap * slope, uniforms.smoke);
  c += uniforms.glow * speed.w * billow * 1.1;
  c += uniforms.strikeHue * uniforms.how.w * .10 * billow;
  let p = vec3f(at.x, ${HEIGHT_M.toFixed(1)}, at.y);
  if (uniforms.strike.w > .001) {
    let d = p - uniforms.strike.xyz;
    c += uniforms.strikeHue * uniforms.strike.w * .9 * exp(-dot(d, d) / 2600.) * billow;
  }
  for (var i: i32 = 0; i < ${FOG_LIGHTS}; i++) {
    if (f32(i) >= uniforms.lights) { break; }
    let d = p - uniforms.lightAt[i].xyz;
    let reach = uniforms.lightAt[i].w;
    let near = 1. - min(1., dot(d, d) / (reach * reach));
    c += uniforms.lightHue[i].rgb * near * near * near * (.15 + .8 * billow);
  }
  if (ping.x > .001) { c += uniforms.pingHue.rgb * ping.x * (.05 + .9 * billow + .25 * threadValue); }
  fragmentOutputs.color = vec4f(ceiling(c) * a, a);
}
`;
