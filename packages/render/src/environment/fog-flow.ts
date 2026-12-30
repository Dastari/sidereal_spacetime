import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
/**
 * How the fog of an area moves: a small picture of the fog round the ship, 384 m across, in which it has a
 * speed, a shift and a thickness. The game is played on one plane, so one flat picture is enough. It keeps its
 * place in space: when the ship flies on it moves by whole points, so nothing swims.
 *
 * It takes a fixed step of a thirtieth of a second. Sources (`fog-stir.ts`) push and carry the fog, thick fog
 * spreads, whirls keep turning, and all of it closes again in the time the field asks for. What is drawn
 * reads the shift to bend its pattern and the thickness to open and heap it (`area-fog.ts`, `fog-stream.ts`).
 */
import { shaderBudget } from "../shader-budget";
import { Constants } from "@babylonjs/core/Engines/constants";
import {
  EffectRenderer,
  EffectWrapper,
} from "@babylonjs/core/Materials/effectRenderer";
import { disablePrePassOnTarget } from "../prepass-target";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { FOG_SOURCES, type FogSource } from "./fog-stir";

export type { FogMotion } from "../render-quality";
/** After so many metres the gusts come again. */
const GUST_M = 72;
/** Metres from one side of the picture to the other. */
export const FLOW_M = 384;
const POINTS = { full: 256, low: 128 };
export const FLOW_STEP_S = 1 / 30;
/** Behind by more than this many steps it goes on from now. */
const MOST_STEPS = 2;

const shared = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform vec4 field;   // metres across, seconds, size of a point, 0 to forget what was
uniform vec4 moved;   // how far the picture went, sources
uniform vec4 sources[${FOG_SOURCES * 3}]; // line, shape, velocity
float along(vec2 p,vec4 line){
 vec2 way=line.zw-line.xy;
 return clamp(dot(p-line.xy,way)/max(.001,dot(way,way)),0.,1.);
}
float inside(vec2 uv){
 vec2 edge=min(uv,1.-uv);
 return step(0.,min(edge.x,edge.y));
}
`;
/** The speed: red and green, metres a second. Blue: how it turns. Alpha: glow of engines and blasts. */
export const flowSpeedFragment = /* glsl */ `${shared}
uniform sampler2D speedWas;
uniform sampler2D bodyWas;
uniform sampler2D areaNoise;
uniform vec4 gusts;   // where the picture lies in the gusts and how far they have moved, how strong
uniform vec4 ways;    // how fast it spreads (squared), what is left of the speed, whirls, what is left of the glow
float press(float d){
 // Heaped fog runs apart, a hole fills only slowly.
 return d>0.?d:d*.2;
}
void main(){
 vec2 at=vUV+moved.xy;
 float t=field.z,m=field.x*t,dt=field.y;
 vec4 e=texture2DLodEXT(speedWas,at+vec2(t,0.),0.);
 vec4 w=texture2DLodEXT(speedWas,at-vec2(t,0.),0.);
 vec4 n=texture2DLodEXT(speedWas,at+vec2(0.,t),0.);
 vec4 s=texture2DLodEXT(speedWas,at-vec2(0.,t),0.);
 vec4 here=texture2DLodEXT(speedWas,at,0.);
 vec2 back=at-here.xy*dt/field.x;
 vec4 was=texture2DLodEXT(speedWas,back,0.)*inside(back)*field.w;
 vec2 v=was.xy;
 float turn=(e.y-w.y-n.x+s.x)*.5/m;
 float dx=press(texture2DLodEXT(bodyWas,at+vec2(t,0.),0.).z)-press(texture2DLodEXT(bodyWas,at-vec2(t,0.),0.).z);
 float dz=press(texture2DLodEXT(bodyWas,at+vec2(0.,t),0.).z)-press(texture2DLodEXT(bodyWas,at-vec2(0.,t),0.).z);
 v-=ways.x*vec2(dx,dz)*.5/m*dt*field.w;
 vec2 most=vec2(abs(e.z)-abs(w.z),abs(n.z)-abs(s.z));
 most/=length(most)+.02;
 v+=ways.z*m*turn*vec2(most.y,-most.x)*dt*field.w;
 // Fast fog tears into whirls of its own. Fog at rest stays at rest.
 vec4 gust=texture2DLodEXT(areaNoise,vUV*field.x/${GUST_M.toFixed(1)}+gusts.xy,0.);
 v+=(gust.rg-.5)*2.*gusts.z*length(v)*dt;
 v*=ways.y;
 float glow=was.w*ways.w;
 vec2 p=(vUV-.5)*field.x;
 for(int i=0;i<${FOG_SOURCES};i++){
  if(float(i)>=moved.z)break;
  vec4 line=sources[3*i];
  vec4 how=sources[3*i+1];
  vec4 go=sources[3*i+2];
  vec2 off=p-mix(line.xy,line.zw,along(p,line));
  float far=length(off);
  if(far>how.x*3.+4.)continue;
  float core=1.-smoothstep(how.x*.55,how.x*1.25,far);
  float edge=(far-how.x)/(how.x*.55+1.2);
  float rim=exp(-edge*edge);
  vec2 arm=p-(line.xy+line.zw)*.5;
  vec2 to=go.xy+go.z*vec2(-arm.y,arm.x);
  v=mix(v,to,core*go.w);
  v+=off/max(.3,far)*how.y*rim*dt*9.;
  glow=max(glow,how.z*core);
 }
 float fast=length(v);
 v*=min(1.,55./max(.001,fast));
 gl_FragColor=vec4(v,turn,glow);
}`;
/** The fog itself. Red and green: metres it was carried. Blue: thicker or thinner than it was. Alpha: stirred. */
export const flowBodyFragment = /* glsl */ `${shared}
uniform sampler2D speedNow;
uniform sampler2D bodyWas;
uniform vec4 heals;   // what is left of the shift, of the thickness, of the stir
void main(){
 float t=field.z,m=field.x*t,dt=field.y;
 vec4 now=texture2DLodEXT(speedNow,vUV,0.);
 vec2 back=vUV+moved.xy-now.xy*dt/field.x;
 vec4 was=texture2DLodEXT(bodyWas,back,0.)*inside(back)*field.w;
 float spread=(texture2DLodEXT(speedNow,vUV+vec2(t,0.),0.).x-texture2DLodEXT(speedNow,vUV-vec2(t,0.),0.).x
  +texture2DLodEXT(speedNow,vUV+vec2(0.,t),0.).y-texture2DLodEXT(speedNow,vUV-vec2(0.,t),0.).y)*.5/m;
 vec2 shift=(was.xy+now.xy*dt)*heals.x;
 // Its edges soften.
 float soft=(texture2DLodEXT(bodyWas,back+vec2(t,0.),0.).z+texture2DLodEXT(bodyWas,back-vec2(t,0.),0.).z
  +texture2DLodEXT(bodyWas,back+vec2(0.,t),0.).z+texture2DLodEXT(bodyWas,back-vec2(0.,t),0.).z)*.25*inside(back)*field.w;
 float body=mix(was.z,soft,.4)*heals.y-spread*dt*(1.+was.z);
 float stir=max(was.w*heals.z,smoothstep(.6,14.,length(now.xy)));
 vec2 p=(vUV-.5)*field.x;
 for(int i=0;i<${FOG_SOURCES};i++){
  if(float(i)>=moved.z)break;
  vec4 line=sources[3*i];
  vec4 how=sources[3*i+1];
  float far=length(p-mix(line.xy,line.zw,along(p,line)));
  if(far>how.x*1.5)continue;
  float core=1.-smoothstep(how.x*.5,how.x*1.15,far);
  body=mix(body,-1.,core*how.w*.5);
  stir=max(stir,core*how.w);
 }
 float edge=min(min(vUV.x,1.-vUV.x),min(vUV.y,1.-vUV.y));
 float held=smoothstep(0.,.06,edge);
 gl_FragColor=vec4(shift*held,clamp(body,-1.,1.1)*held,stir*held);
}`;

/** Interpolate in world space once, not in every slice and wisp. The old grid may have
 * moved by several cells. After a jump the previous picture belongs to another field. */
export const flowBlendFragment = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D bodyWas;
uniform sampler2D bodyNow;
uniform vec4 blendAt;
void main(){
 // Each point with those round it: where the shift changes at once from one point to the next, a bank would have
 // steps as large as the points of this picture.
 vec2 q=vec2(.75,-.75)*blendAt.w,at=vUV+blendAt.xy;
 vec4 a=(texture2DLodEXT(bodyWas,at+q.xx,0.)+texture2DLodEXT(bodyWas,at+q.xy,0.)
  +texture2DLodEXT(bodyWas,at+q.yx,0.)+texture2DLodEXT(bodyWas,at+q.yy,0.))*.25;
 vec4 b=(texture2DLodEXT(bodyNow,vUV+q.xx,0.)+texture2DLodEXT(bodyNow,vUV+q.xy,0.)
  +texture2DLodEXT(bodyNow,vUV+q.yx,0.)+texture2DLodEXT(bodyNow,vUV+q.yy,0.))*.25;
 // A zero border lets every depth sample clamp, even as the grid moves.
 vec2 edge=min(vUV,1.-vUV);
 gl_FragColor=mix(a,b,blendAt.z)*step(blendAt.w,min(edge.x,edge.y));
}`;

/** What is left after `dt` when it is gone (to a twentieth) after `seconds`. */
export const leftAfter = (dt: number, seconds: number) =>
  Math.exp((-3 * dt) / Math.max(0.05, seconds));

/** Where the picture lies: whole points of space, so that it never slides over the fog. */
export function flowPlace(x: number, y: number, points: number) {
  const m = FLOW_M / points;
  return { cx: Math.round(x / m), cz: Math.round(-y / m) };
}
export interface FogFlowNow {
  /** The ship in the system, metres. */
  readonly x: number;
  readonly y: number;
  readonly dt: number;
  /** 0 light and quick, 1 slow and heavy. */
  readonly weight: number;
  /** Seconds until a hole has closed. */
  readonly healS: number;
  /** Asked for each step that is taken: the middle of the picture in the system. */
  sources(dt: number, middle: { x: number; y: number }): readonly FogSource[];
}
export type FogFlow = NonNullable<ReturnType<typeof createFogFlow>>;

/** Undefined when the card cannot do it: the fog then stands still as before. */
export function createFogFlow(
  scene: Scene,
  motion: "full" | "low",
  noise: BaseTexture,
) {
  const engine = scene.getEngine(),
    caps = engine.getCaps();
  if (!caps.textureHalfFloatRender || !caps.textureHalfFloatLinearFiltering)
    return;
  const points = POINTS[motion],
    m = FLOW_M / points;
  const picture = (name: string, size = points) => {
    const target = disablePrePassOnTarget(
      new RenderTargetTexture(
        `fog-flow-${name}`,
        size,
        scene,
        ...([false, false, Constants.TEXTURETYPE_HALF_FLOAT, false] as const),
        ...([Texture.BILINEAR_SAMPLINGMODE, false, false] as const),
      ),
    );
    target.wrapU = target.wrapV = Texture.CLAMP_ADDRESSMODE;
    return target;
  };
  let speed = [picture("speed-a"), picture("speed-b")] as const,
    body = [picture("body-a"), picture("body-b")] as const;
  const blended = picture("blended"),
    // An integer multiple of the grid keeps fine threads fixed as the grid scrolls.
    sheet = picture("sheet", motion === "full" ? 768 : 512);
  let failed = false;
  const budget = shaderBudget(scene);
  const wrap = (
    name: string,
    fragmentShader: string,
    uniforms: string[],
    samplers: string[],
    apply: (effect: EffectWrapper["effect"]) => void,
  ) => {
    let pass: EffectWrapper | undefined;
    return {
      ready() {
        if (pass) return pass.isReady();
        if (budget.due()) return false;
        // A wrapper also installs context restore and disposal hooks. Create
        // it with its program so a cancelled arrival can always release it.
        const started = performance.now();
        const wrapper = new EffectWrapper({
          shaderLanguage: useNativeShaders(scene)
            ? ShaderLanguage.WGSL
            : ShaderLanguage.GLSL,
          engine,
          name,
          fragmentShader,
          uniforms,
          samplers,
          onError: (_effect, errors) => {
            failed = true;
            console.warn(`The fog stands still: ${name}`, errors);
          },
        });
        wrapper.onApplyObservable.add(() => apply(wrapper.effect));
        pass = wrapper;
        budget.charge(started);
        return false;
      },
      render(target: ReturnType<typeof picture>) {
        if (pass) renderer.render(pass, target);
      },
      dispose() {
        pass?.dispose();
      },
    };
  };
  const renderer = new EffectRenderer(engine),
    speeds = wrap(
      ...([
        "fogFlowSpeed",
        useNativeShaders(scene) ? flowSpeedFragmentWGSL : flowSpeedFragment,
      ] as const),
      ["field", "moved", "sources", "ways", "gusts"],
      ["speedWas", "bodyWas", "areaNoise"],
      (effect) => {
        share(effect);
        effect.setVector4("ways", ways);
        effect.setVector4("gusts", gusts);
        effect.setTexture("areaNoise", noise);
        effect.setTexture("speedWas", speed[0]);
        effect.setTexture("bodyWas", body[0]);
      },
    ),
    bodies = wrap(
      ...([
        "fogFlowBody",
        useNativeShaders(scene) ? flowBodyFragmentWGSL : flowBodyFragment,
      ] as const),
      ["field", "moved", "sources", "heals"],
      ["speedNow", "bodyWas"],
      (effect) => {
        share(effect);
        effect.setVector4("heals", heals);
        effect.setTexture("speedNow", speed[1]);
        effect.setTexture("bodyWas", body[0]);
      },
    ),
    blend = wrap(
      "fogFlowBlend",
      useNativeShaders(scene) ? flowBlendFragmentWGSL : flowBlendFragment,
      ["blendAt"],
      ["bodyWas", "bodyNow"],
      (effect) => {
        effect.setVector4("blendAt", blendAt);
        effect.setTexture("bodyWas", body[1]);
        effect.setTexture("bodyNow", body[0]);
      },
    );
  const packed = new Float32Array(FOG_SOURCES * 12),
    blendAt = new Vector4(),
    field = new Vector4(FLOW_M, FLOW_STEP_S, 1 / points, 0),
    moved = new Vector4(),
    ways = new Vector4(),
    gusts = new Vector4(),
    heals = new Vector4(),
    /** For the shaders of the fog: where the ship is in the picture, metres across, seconds since the step. */
    place = new Vector4(0, 0, FLOW_M, 0);
  let cx = 0,
    cz = 0,
    seconds = 0,
    owed = 0,
    fresh = true;
  const share = (effect: EffectWrapper["effect"]) => {
    effect.setVector4("field", field);
    effect.setVector4("moved", moved);
    effect.setFloatArray4("sources", packed);
  };
  // The first cloud used to start all three programs together.
  const ready = () =>
    !failed && speeds.ready() && bodies.ready() && blend.ready();
  function step(now: FogFlowNow) {
    const next = flowPlace(now.x, now.y, points);
    moved.x = (next.cx - cx) / points;
    moved.y = (next.cz - cz) / points;
    // A jump, or the first time: nothing of the old place is left.
    if (Math.abs(moved.x) >= 1 || Math.abs(moved.y) >= 1) fresh = true;
    if (fresh) moved.x = moved.y = 0;
    ({ cx, cz } = next);
    const sources = now.sources(FLOW_STEP_S, { x: cx * m, y: -cz * m });
    moved.z = Math.min(FOG_SOURCES, sources.length);
    for (let i = 0; i < moved.z; i++) {
      const s = sources[i]!,
        j = i * 12;
      packed[j] = s.ax;
      packed[j + 1] = s.az;
      packed[j + 2] = s.bx;
      packed[j + 3] = s.bz;
      packed[j + 4] = Math.max(m * 1.2, s.radius);
      packed[j + 5] = s.push;
      packed[j + 6] = s.heat;
      packed[j + 7] = s.sink;
      packed[j + 8] = s.vx;
      packed[j + 9] = s.vz;
      packed[j + 10] = s.spin;
      packed[j + 11] = s.grip;
    }
    field.w = fresh ? 0 : 1;
    fresh = false;
    const heavy = Math.min(1, Math.max(0, now.weight)),
      heal = Math.max(1, now.healS);
    ways.set(
      (12.5 - 6.4 * heavy) ** 2,
      leftAfter(FLOW_STEP_S, 1.3 + heal * 0.35),
      7 - 3.6 * heavy,
      leftAfter(FLOW_STEP_S, 1.8),
    );
    seconds = (seconds + FLOW_STEP_S) % 1000;
    gusts.set(
      ((cx * m) / GUST_M + seconds * 0.02) % 1,
      ((cz * m) / GUST_M - seconds * 0.013) % 1,
      6.5 - 3.6 * heavy,
      0,
    );
    heals.set(
      leftAfter(FLOW_STEP_S, heal * 1.3),
      leftAfter(FLOW_STEP_S, heal * 0.8),
      leftAfter(FLOW_STEP_S, heal * 0.8),
      0,
    );
    speeds.render(speed[1]);
    bodies.render(body[1]);
    speed = [speed[1], speed[0]];
    body = [body[1], body[0]];
  }
  return {
    motion,
    ready,
    get failed() {
      return failed;
    },
    update(now: FogFlowNow) {
      if (!ready()) return false;
      owed = Math.min(owed + now.dt, FLOW_STEP_S * MOST_STEPS + 1e-6);
      while (owed >= FLOW_STEP_S - 1e-6) {
        step(now);
        owed -= FLOW_STEP_S;
      }
      owed = Math.max(0, owed);
      place.set(now.x - cx * m, -now.y - cz * m, FLOW_M, owed);
      if (fresh) return false;
      blendAt.set(
        moved.x,
        moved.y,
        field.w ? owed / FLOW_STEP_S : 1,
        1 / points,
      );
      blend.render(blended);
      return true;
    },
    /** Out of the fog: the next one begins at rest. */
    forget() {
      fresh = true;
      owed = 0;
    },
    /** Speed and glow, shift and thickness of now. */
    get speed(): BaseTexture {
      return speed[0];
    },
    get body(): BaseTexture {
      return blended;
    },
    sheet,
    paint(effect: EffectWrapper) {
      renderer.render(effect, sheet);
    },
    place: place as Readonly<Vector4>,
    dispose() {
      for (const t of [...speed, ...body, blended, sheet]) t.dispose();
      speeds.dispose();
      bodies.dispose();
      blend.dispose();
      renderer.dispose();
    },
  };
}

const sharedWGSL = /* wgsl */ `
varying vUV: vec2f;
uniform field: vec4f;
uniform moved: vec4f;
uniform sources: array<vec4f, ${FOG_SOURCES * 3}>;
fn along(p: vec2f, line: vec4f) -> f32 {
  let way = line.zw - line.xy;
  return clamp(dot(p - line.xy, way) / max(.001, dot(way, way)), 0., 1.);
}
fn inside(uv: vec2f) -> f32 {
  let edge = min(uv, 1. - uv);
  return step(0., min(edge.x, edge.y));
}
`;

export const flowSpeedFragmentWGSL = /* wgsl */ `
${sharedWGSL}
var speedWasSampler: sampler;
var speedWas: texture_2d<f32>;
var bodyWasSampler: sampler;
var bodyWas: texture_2d<f32>;
var areaNoiseSampler: sampler;
var areaNoise: texture_2d<f32>;
uniform gusts: vec4f;
uniform ways: vec4f;
fn press(d: f32) -> f32 {
  return select(d * .2, d, d > 0.);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let at = fragmentInputs.vUV + uniforms.moved.xy;
  let t = uniforms.field.z;
  let m = uniforms.field.x * t;
  let dt = uniforms.field.y;
  let e = textureSampleLevel(speedWas, speedWasSampler, at + vec2f(t, 0.), 0.);
  let w = textureSampleLevel(speedWas, speedWasSampler, at - vec2f(t, 0.), 0.);
  let n = textureSampleLevel(speedWas, speedWasSampler, at + vec2f(0., t), 0.);
  let s = textureSampleLevel(speedWas, speedWasSampler, at - vec2f(0., t), 0.);
  let here = textureSampleLevel(speedWas, speedWasSampler, at, 0.);
  let back = at - here.xy * dt / uniforms.field.x;
  let was = textureSampleLevel(speedWas, speedWasSampler, back, 0.) * inside(back) * uniforms.field.w;
  var v: vec2f = was.xy;
  let turn = (e.y - w.y - n.x + s.x) * .5 / m;
  let dx = press(textureSampleLevel(bodyWas, bodyWasSampler, at + vec2f(t, 0.), 0.).z) - press(textureSampleLevel(bodyWas, bodyWasSampler, at - vec2f(t, 0.), 0.).z);
  let dz = press(textureSampleLevel(bodyWas, bodyWasSampler, at + vec2f(0., t), 0.).z) - press(textureSampleLevel(bodyWas, bodyWasSampler, at - vec2f(0., t), 0.).z);
  v -= uniforms.ways.x * vec2f(dx, dz) * .5 / m * dt * uniforms.field.w;
  var most: vec2f = vec2f(abs(e.z) - abs(w.z), abs(n.z) - abs(s.z));
  most /= length(most) + .02;
  v += uniforms.ways.z * m * turn * vec2f(most.y, -most.x) * dt * uniforms.field.w;
  let gust = textureSampleLevel(areaNoise, areaNoiseSampler, fragmentInputs.vUV * uniforms.field.x / ${GUST_M.toFixed(1)} + uniforms.gusts.xy, 0.);
  v += (gust.rg - .5) * 2. * uniforms.gusts.z * length(v) * dt;
  v *= uniforms.ways.y;
  var glow: f32 = was.w * uniforms.ways.w;
  let p = (fragmentInputs.vUV - .5) * uniforms.field.x;
  for (var i: i32 = 0; i < ${FOG_SOURCES}; i++) {
    if (f32(i) >= uniforms.moved.z) { break; }
    let line = uniforms.sources[3 * i];
    let how = uniforms.sources[3 * i + 1];
    let go = uniforms.sources[3 * i + 2];
    let off = p - mix(line.xy, line.zw, along(p, line));
    let far = length(off);
    if (far > how.x * 3. + 4.) { continue; }
    let core = 1. - smoothstep(how.x * .55, how.x * 1.25, far);
    let edge = (far - how.x) / (how.x * .55 + 1.2);
    let rim = exp(-edge * edge);
    let arm = p - (line.xy + line.zw) * .5;
    let to = go.xy + go.z * vec2f(-arm.y, arm.x);
    v = mix(v, to, core * go.w);
    v += off / max(.3, far) * how.y * rim * dt * 9.;
    glow = max(glow, how.z * core);
  }
  let fast = length(v);
  v *= min(1., 55. / max(.001, fast));
  fragmentOutputs.color = vec4f(v, turn, glow);
}
`;

export const flowBodyFragmentWGSL = /* wgsl */ `
${sharedWGSL}
var speedNowSampler: sampler;
var speedNow: texture_2d<f32>;
var bodyWasSampler: sampler;
var bodyWas: texture_2d<f32>;
uniform heals: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let t = uniforms.field.z;
  let m = uniforms.field.x * t;
  let dt = uniforms.field.y;
  let now = textureSampleLevel(speedNow, speedNowSampler, fragmentInputs.vUV, 0.);
  let back = fragmentInputs.vUV + uniforms.moved.xy - now.xy * dt / uniforms.field.x;
  let was = textureSampleLevel(bodyWas, bodyWasSampler, back, 0.) * inside(back) * uniforms.field.w;
  let spread = (textureSampleLevel(speedNow, speedNowSampler, fragmentInputs.vUV + vec2f(t, 0.), 0.).x - textureSampleLevel(speedNow, speedNowSampler, fragmentInputs.vUV - vec2f(t, 0.), 0.).x + textureSampleLevel(speedNow, speedNowSampler, fragmentInputs.vUV + vec2f(0., t), 0.).y - textureSampleLevel(speedNow, speedNowSampler, fragmentInputs.vUV - vec2f(0., t), 0.).y) * .5 / m;
  let shift = (was.xy + now.xy * dt) * uniforms.heals.x;
  let soft = (textureSampleLevel(bodyWas, bodyWasSampler, back + vec2f(t, 0.), 0.).z + textureSampleLevel(bodyWas, bodyWasSampler, back - vec2f(t, 0.), 0.).z + textureSampleLevel(bodyWas, bodyWasSampler, back + vec2f(0., t), 0.).z + textureSampleLevel(bodyWas, bodyWasSampler, back - vec2f(0., t), 0.).z) * .25 * inside(back) * uniforms.field.w;
  var body: f32 = mix(was.z, soft, .4) * uniforms.heals.y - spread * dt * (1. + was.z);
  var stir: f32 = max(was.w * uniforms.heals.z, smoothstep(.6, 14., length(now.xy)));
  let p = (fragmentInputs.vUV - .5) * uniforms.field.x;
  for (var i: i32 = 0; i < ${FOG_SOURCES}; i++) {
    if (f32(i) >= uniforms.moved.z) { break; }
    let line = uniforms.sources[3 * i];
    let how = uniforms.sources[3 * i + 1];
    let far = length(p - mix(line.xy, line.zw, along(p, line)));
    if (far > how.x * 1.5) { continue; }
    let core = 1. - smoothstep(how.x * .5, how.x * 1.15, far);
    body = mix(body, -1., core * how.w * .5);
    stir = max(stir, core * how.w);
  }
  let edge = min(min(fragmentInputs.vUV.x, 1. - fragmentInputs.vUV.x), min(fragmentInputs.vUV.y, 1. - fragmentInputs.vUV.y));
  let held = smoothstep(0., .06, edge);
  fragmentOutputs.color = vec4f(shift * held, clamp(body, -1., 1.1) * held, stir * held);
}
`;

export const flowBlendFragmentWGSL = /* wgsl */ `
varying vUV: vec2f;
var bodyWasSampler: sampler;
var bodyWas: texture_2d<f32>;
var bodyNowSampler: sampler;
var bodyNow: texture_2d<f32>;
uniform blendAt: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let q = vec2f(.75, -.75) * uniforms.blendAt.w;
  let at = fragmentInputs.vUV + uniforms.blendAt.xy;
  let a = (textureSampleLevel(bodyWas, bodyWasSampler, at + q.xx, 0.) + textureSampleLevel(bodyWas, bodyWasSampler, at + q.xy, 0.) + textureSampleLevel(bodyWas, bodyWasSampler, at + q.yx, 0.) + textureSampleLevel(bodyWas, bodyWasSampler, at + q.yy, 0.)) * .25;
  let b = (textureSampleLevel(bodyNow, bodyNowSampler, fragmentInputs.vUV + q.xx, 0.) + textureSampleLevel(bodyNow, bodyNowSampler, fragmentInputs.vUV + q.xy, 0.) + textureSampleLevel(bodyNow, bodyNowSampler, fragmentInputs.vUV + q.yx, 0.) + textureSampleLevel(bodyNow, bodyNowSampler, fragmentInputs.vUV + q.yy, 0.)) * .25;
  let edge = min(fragmentInputs.vUV, 1. - fragmentInputs.vUV);
  fragmentOutputs.color = mix(a, b, uniforms.blendAt.z) * step(uniforms.blendAt.w, min(edge.x, edge.y));
}
`;
