import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { labelJumpShader } from "../jump-pipelines";
import type { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
/**
 * The pressure wave of a jump in the finished picture (#248): what is seen on the plane the ships fly in
 * moves with it, ships and gates and stars alike. No colour of its own, only a little light on the edge.
 * The pass is on the camera only while a wave is on the screen, for about two seconds.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  getWebGPUPipelinePrewarm,
  isWebGPUPipelineEngine,
} from "../webgpu-pipeline-prewarm";
import {
  canPrewarmIsolated,
  createIsolatedPipelinesAsync,
} from "../webgpu-pipeline-prewarm-mrt";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";
import { FREE_MS } from "@sidereal/sim/jump-gate";
import { optionalPass } from "../optional-pass";
import { jumpStretch } from "./jump-stretch";
import { JUMP_LAND_S, type JumpWave } from "./jump-wave";
import { jumpWaveLook, type JumpWaveLook } from "./jump-wave-look";

/** More of them at once never happen near one player. */
const MOST = 2;

ShaderStore.ShadersStore.siderealJumpWaveFragmentShader = `precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec3 eye;    // the camera
uniform vec3 ahead;  // its axes, of which right and up are as long as half the picture at one metre
uniform vec3 right;
uniform vec3 up;
uniform vec4 place0;uniform vec4 ring0;uniform vec4 pull0;uniform vec4 ship0;uniform vec4 hull0;
uniform vec4 place1;uniform vec4 ring1;uniform vec4 pull1;uniform vec4 ship1;uniform vec4 hull1;

/** 0 on the ship, 1 away from it: the ship itself stays as it is. */
float away(vec2 p,vec2 bow,vec4 hull){
  if(hull.z<=0.0)return 1.0;
  vec2 h=p-hull.xy;
  return smoothstep(1.35,2.1,length(vec2(dot(h,bow)/hull.z,dot(h,vec2(-bow.y,bow.x))/hull.w)));
}
/** What one wave does at a point: xy how far the picture comes from, z light, w shade. */
vec4 wave(vec2 p,vec4 place,vec4 ring,vec4 pull,vec4 ship,vec4 hull){
  if(ship.x<=0.0)return vec4(0.0);
  vec2 bow=place.zw,side=vec2(-bow.y,bow.x),d=p-place.xy;
  float free=away(p,bow,hull);
  // The ring runs round the middle of the ship, everything else happens at its stern.
  float r=max(length(d),0.01),x=(r-ring.x)/ring.y;
  float edge=exp(-x*x);
  vec2 moved=-d/r*ring.z*edge;
  // A thin bright front, and thinner space after it.
  float light=ring.w*exp(-x*x*5.0),shade=ring.w*0.35*exp(-(x+1.3)*(x+1.3)*1.6);
  vec2 s=d+bow*ship.x*0.8;
  float q=max(length(s),0.01),k=q/pull.y;
  // Stronger behind the ship than before it.
  float behind=smoothstep(-0.5,0.7,-dot(s,bow)/q);
  moved+=s/q*pull.x*k*exp(1.0-k)*(0.3+0.7*behind);
  if(pull.z>0.0){
    // The hollow: a drop with its round end at the ship, drawn together to a point behind.
    float along=-dot(s,bow)/pull.z,across=dot(s,side);
    float open=pull.w*sqrt(clamp(along*6.0,0.0,1.0))*pow(clamp(1.0-along,0.0,1.0),0.8);
    if(open>0.01){
      float a=abs(across)/open,inside=1.0-smoothstep(0.55,1.0,a);
      float rim=exp(-(a-1.0)*(a-1.0)*9.0)*smoothstep(0.0,0.15,along);
      moved+=side*sign(across)*open*(inside*0.6+rim*0.8);
      shade+=ship.z*inside;
      light+=ship.z*0.4*rim;
    }
  }
  return vec4(moved,light,shade)*vec4(free,free,free,free);
}
void main(){
  vec4 here=texture2D(textureSampler,vUV);
  vec2 at=vUV*2.0-1.0;
  vec3 ray=ahead+right*at.x+up*at.y;
  // The sky beside and above the plane is far away from any wave.
  if(ray.y*eye.y>-0.001){gl_FragColor=here;return;}
  vec3 ground=eye-ray*(eye.y/ray.y);
  vec4 sum=wave(ground.xz,place0,ring0,pull0,ship0,hull0)+wave(ground.xz,place1,ring1,pull1,ship1,hull1);
  if(dot(abs(sum),vec4(1.0))<0.002){gl_FragColor=here;return;}
  // Nor is the ship seen a second time beside itself.
  vec2 source=ground.xz+sum.xy;
  sum.xy*=away(source,place0.zw,hull0)*away(source,place1.zw,hull1);
  vec3 to=ground+vec3(sum.x,0.0,sum.y)-eye;
  float deep=max(0.01,dot(to,ahead));
  vec2 uv=0.5+0.5*vec2(dot(to,right)/dot(right,right),dot(to,up)/dot(up,up))/deep;
  // Beyond the edge of the picture nothing is known: the way there gets shorter and shorter.
  vec2 way=uv-vUV,room=max(mix(vUV,1.0-vUV,step(0.0,way)),0.001);
  uv=vUV+sign(way)*room*(1.0-exp(-abs(way)/room));
  // A fixed level: after a return that not every pixel takes, a browser allows no other reading.
  vec3 c=texture2DLodEXT(textureSampler,clamp(uv,0.001,0.999),0.0).rgb;
  c=c*(1.0+sum.z*0.9)*(1.0-min(0.92,sum.w))+vec3(0.78,0.88,1.0)*sum.z*0.24;
  gl_FragColor=vec4(c,here.a);
}`;
ShaderStore.ShadersStoreWGSL.siderealJumpWaveFragmentShader = /* wgsl */ `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
uniform eye: vec3f;
uniform ahead: vec3f;
uniform right: vec3f;
uniform up: vec3f;
uniform place0: vec4f;
uniform ring0: vec4f;
uniform pull0: vec4f;
uniform ship0: vec4f;
uniform hull0: vec4f;
uniform place1: vec4f;
uniform ring1: vec4f;
uniform pull1: vec4f;
uniform ship1: vec4f;
uniform hull1: vec4f;
fn away(p: vec2f, bow: vec2f, hull: vec4f) -> f32 {
  if (hull.z <= 0.0) { return 1.0; }
  let h = p - hull.xy;
  return smoothstep(1.35, 2.1, length(vec2f(dot(h, bow) / hull.z, dot(h, vec2f(-bow.y, bow.x)) / hull.w)));
}
fn wave(p: vec2f, place: vec4f, ring: vec4f, pull: vec4f, ship: vec4f, hull: vec4f) -> vec4f {
  if (ship.x <= 0.0) { return vec4f(0.0); }
  let bow = place.zw;
  let side = vec2f(-bow.y, bow.x);
  let d = p - place.xy;
  let free = away(p, bow, hull);
  let r = max(length(d), 0.01);
  let x = (r - ring.x) / ring.y;
  let edge = exp(-x * x);
  var moved: vec2f = -d / r * ring.z * edge;
  var light: f32 = ring.w * exp(-x * x * 5.0);
  var shade: f32 = ring.w * 0.35 * exp(-(x + 1.3) * (x + 1.3) * 1.6);
  let s = d + bow * ship.x * 0.8;
  let q = max(length(s), 0.01);
  let k = q / pull.y;
  let behind = smoothstep(-0.5, 0.7, -dot(s, bow) / q);
  moved += s / q * pull.x * k * exp(1.0 - k) * (0.3 + 0.7 * behind);
  if (pull.z > 0.0) {
    let along = -dot(s, bow) / pull.z;
    let across = dot(s, side);
    let open = pull.w * sqrt(clamp(along * 6.0, 0.0, 1.0)) * pow(clamp(1.0 - along, 0.0, 1.0), 0.8);
    if (open > 0.01) {
      let a = abs(across) / open;
      let inside = 1.0 - smoothstep(0.55, 1.0, a);
      let rim = exp(-(a - 1.0) * (a - 1.0) * 9.0) * smoothstep(0.0, 0.15, along);
      moved += side * sign(across) * open * (inside * 0.6 + rim * 0.8);
      shade += ship.z * inside;
      light += ship.z * 0.4 * rim;
    }
  }
  return vec4f(moved, light, shade) * vec4f(free, free, free, free);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let here = textureSample(textureSampler, textureSamplerSampler, fragmentInputs.vUV);
  let at = fragmentInputs.vUV * 2.0 - 1.0;
  let ray = uniforms.ahead + uniforms.right * at.x + uniforms.up * at.y;
  if (ray.y * uniforms.eye.y > -0.001) {
    fragmentOutputs.color = here;
    return fragmentOutputs;
  }
  let ground = uniforms.eye - ray * (uniforms.eye.y / ray.y);
  var sum: vec4f = wave(ground.xz, uniforms.place0, uniforms.ring0, uniforms.pull0, uniforms.ship0, uniforms.hull0) + wave(ground.xz, uniforms.place1, uniforms.ring1, uniforms.pull1, uniforms.ship1, uniforms.hull1);
  if (dot(abs(sum), vec4f(1.0)) < 0.002) {
    fragmentOutputs.color = here;
    return fragmentOutputs;
  }
  let source = ground.xz + sum.xy;
  sum = vec4f(sum.xy*(away(source, uniforms.place0.zw, uniforms.hull0) * away(source, uniforms.place1.zw, uniforms.hull1)), sum.zw);
  let to = ground + vec3f(sum.x, 0.0, sum.y) - uniforms.eye;
  let deep = max(0.01, dot(to, uniforms.ahead));
  var uv: vec2f = 0.5 + 0.5 * vec2f(dot(to, uniforms.right) / dot(uniforms.right, uniforms.right), dot(to, uniforms.up) / dot(uniforms.up, uniforms.up)) / deep;
  let way = uv - fragmentInputs.vUV;
  let room = max(mix(fragmentInputs.vUV, 1.0 - fragmentInputs.vUV, step(vec2f(0.0), way)), vec2f(0.001));
  uv = fragmentInputs.vUV + sign(way) * room * (1.0 - exp(-abs(way) / room));
  var c: vec3f = textureSampleLevel(textureSampler, textureSamplerSampler, clamp(uv, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
  c = c * (1.0 + sum.z * 0.9) * (1.0 - min(0.92, sum.w)) + vec3f(0.78, 0.88, 1.0) * sum.z * 0.24;
  fragmentOutputs.color = vec4f(c, here.a);
}`;

interface JumpWaveShown {
  /** Middle of the ship in the scene, and its bow. */
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** Half of the ship, metres. */
  readonly ship: { readonly length: number; readonly width: number };
  readonly look: JumpWaveLook;
  /** The ship as it is drawn now, which stays as it is: its middle and half its size. */
  readonly hull?: { x: number; z: number; length: number; width: number };
}

/** Where a camera looks and what is right and up in its picture, the last two as long as half the picture at
 * one metre. The game's scene is right-handed: its cameras look along -z. */
export function createViewAxes() {
  const ahead = new Vector3(),
    right = new Vector3(),
    up = new Vector3();
  return {
    of(camera: Camera, aspect: number) {
      const high = Math.tan(camera.fov / 2);
      camera.getDirectionToRef(
        camera.getScene().useRightHandedSystem
          ? Vector3.RightHandedForwardReadOnly
          : Vector3.LeftHandedForwardReadOnly,
        ahead,
      );
      camera.getDirectionToRef(Vector3.RightReadOnly, right);
      camera.getDirectionToRef(Vector3.UpReadOnly, up);
      right.scaleInPlace(high * aspect);
      up.scaleInPlace(high);
      return { ahead, right, up };
    },
  };
}

interface WaveTargets {
  readonly capture: PostProcess | undefined;
  readonly beforeFinalPass: boolean;
}

function createJumpWavePass(scene: Scene) {
  const engine = scene.getEngine(),
    axes = createViewAxes();
  let pass: PostProcess | undefined,
    usable: ReturnType<typeof optionalPass> | undefined,
    camera: Camera | null = null,
    attached = false,
    now: readonly JumpWaveShown[] = [];
  const detach = () => {
    if (attached && pass) camera?.detachPostProcess(pass);
    attached = false;
  };
  let wavePipeline = false,
    capturePipeline = false;
  function preparePipeline(targets?: WaveTargets) {
    if (
      wavePipeline ||
      !isWebGPUPipelineEngine(engine) ||
      !canPrewarmIsolated(engine) ||
      !getWebGPUPipelinePrewarm(scene)?.snapshot().prewarmEnabled
    )
      return true;
    // One pipeline per budget turn. Capture writes into the wave's input.
    // The wave writes into another RGBA8 input if scaling or FXAA follows.
    const capture = capturePipeline ? undefined : targets?.capture;
    const intermediate = !!capture || !!targets?.beforeFinalPass;
    const quad = new Mesh("jump-wave", scene);
    quad.setEnabled(false);
    if (capture) capturePipeline = true;
    else wavePipeline = true;
    try {
      // Mesh.setVerticesData ignores the stride when it creates the geometry.
      // Use the same float2 layout as PostProcessManager from the first upload.
      quad.setVerticesBuffer(
        new VertexBuffer(
          engine,
          [1, 1, -1, 1, -1, -1, 1, -1],
          VertexBuffer.PositionKind,
          false,
          false,
          2,
        ),
      );
      quad.setIndices([0, 1, 2, 0, 2, 3]);
      // Babylon falls back to the main depth format even for an undefined
      // option. Shadow that default only on the isolated engine. Move this
      // flag into createIsolatedPipelinesAsync when it supports depthless targets.
      const target = intermediate
        ? Object.create(engine, { _depthTextureFormat: { value: undefined } })
        : engine;
      const jobs = createIsolatedPipelinesAsync(
        target as WebGPUEngine,
        undefined,
        [
          {
            mesh: quad,
            effect: (capture ?? pass!).getEffect(),
            depthTest: false,
            // PostProcess.apply ends with setAlphaMode(0), which restores
            // the write mask even when the target has no depth attachment.
            depthWrite: true,
            cullEnabled: false,
            frontFace: intermediate ? 2 : 1,
            sampleCount: intermediate ? 1 : engine.currentSampleCount,
            ...(intermediate ? { colorFormat: "rgba8unorm" as const } : {}),
          },
        ],
      );
      // Optional preparation. A driver refusal still leaves the ordinary
      // first draw and the pass's shader approval check intact.
      void Promise.allSettled(jobs);
    } catch (error) {
      console.warn("Jump wave will build on first use", error);
    } finally {
      quad.dispose();
    }
    return false;
  }
  function make() {
    const each = ["place", "ring", "pull", "ship", "hull"];
    pass = new PostProcess("jump-wave", "siderealJumpWave", {
      uniforms: [
        ...["eye", "ahead", "right", "up"],
        ...Array.from({ length: MOST }, (_, i) =>
          each.map((name) => `${name}${i}`),
        ).flat(),
      ],
      samplingMode: Texture.BILINEAR_SAMPLINGMODE,
      engine,
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
    });
    labelJumpShader(pass.getEffect()?.name, "jump-wave");
    usable = optionalPass(pass);
    pass.onApply = (effect) => {
      if (!camera) return;
      const { ahead, right, up } = axes.of(
        camera,
        engine.getRenderWidth() / engine.getRenderHeight(),
      );
      effect.setVector3("eye", camera.globalPosition);
      effect.setVector3("ahead", ahead);
      effect.setVector3("right", right);
      effect.setVector3("up", up);
      for (let i = 0; i < MOST; i++) {
        const w = now[i];
        effect.setFloat4(
          `ship${i}`,
          ...(w
            ? ([w.ship.length, w.ship.width, w.look.dark, 0] as const)
            : ([0, 0, 0, 0] as const)),
        );
        const hull = w?.hull;
        effect.setFloat4(
          `hull${i}`,
          ...(hull
            ? ([hull.x, hull.z, hull.length, hull.width] as const)
            : ([0, 0, 0, 0] as const)),
        );
        if (!w) continue;
        const { look } = w;
        effect.setFloat4(
          `place${i}`,
          w.x,
          w.z,
          -Math.sin(w.heading),
          -Math.cos(w.heading),
        );
        effect.setFloat4(
          `ring${i}`,
          look.ring,
          look.thick,
          look.push,
          look.light,
        );
        effect.setFloat4(
          `pull${i}`,
          look.pull,
          look.reach,
          look.hollow,
          look.wide,
        );
      }
    };
  }
  const frame = scene.onBeforeRenderObservable.add(() => {
    if (!now.length) return;
    if (scene.activeCamera !== camera) {
      detach();
      camera = scene.activeCamera;
    }
    if (!pass) make();
    // An attached pass that is still compiling can blank the picture.
    if (attached || !camera || !usable!.ready()) return;
    if (camera.mode !== Camera.PERSPECTIVE_CAMERA) return;
    camera.attachPostProcess(pass!);
    attached = true;
  });
  return {
    /** Compiled before it is needed: the first jump of all is seen too. True when there is nothing to wait for. */
    prepare(targets?: WaveTargets): boolean {
      if (usable)
        return usable.ready() ? preparePipeline(targets) : usable.settled();
      make();
      return false;
    },
    show(waves: readonly JumpWaveShown[]) {
      now = waves.slice(0, MOST);
      if (!now.length) detach();
    },
    get attached() {
      return attached;
    },
    dispose() {
      detach();
      scene.onBeforeRenderObservable.remove(frame);
      pass?.dispose(camera ?? undefined);
    },
  };
}

/** Where the ship of a wave is drawn. Undefined: those who look on see nothing of it. */
function hullOf(wave: JumpWave, at: { x: number; z: number; heading: number }) {
  const { ship, own, kind } = wave;
  if (!own && (kind === "leave" ? wave.at >= 0 : wave.at < -JUMP_LAND_S))
    return;
  const { long, shift } = jumpStretch(wave, ship.length, wave.way) ?? {
    long: 1,
    shift: 0,
  };
  // After the landing it flies on.
  const ahead =
    shift + (kind === "arrive" ? FREE_MS * Math.max(0, wave.at) : 0);
  return {
    x: at.x - Math.sin(at.heading) * ahead,
    z: at.z - Math.cos(at.heading) * ahead,
    ...{ length: ship.length * long, width: ship.width },
  };
}

/** The waves of the jumps near the player. */
export function createJumpWaves(scene: Scene) {
  const pass = createJumpWavePass(scene);
  /** Where the own ship came out: the ring stays there and the ship flies on. */
  let out: { key: string; x: number; y: number } | undefined;
  return {
    /** Built before the first jump that is seen. True when it is there, or left out. */
    prepare: pass.prepare,
    update(
      waves: readonly JumpWave[],
      /** The own ship as it is drawn now: the middle of the scene. */
      own: { x: number; y: number; heading: number },
      { still = false, off = false } = {},
    ) {
      const shown: JumpWaveShown[] = [];
      for (const wave of off ? [] : waves) {
        const look = jumpWaveLook(wave, wave.ship, still);
        if (!look) continue;
        // At a gate the place is known; else it is where the ship is when it lands.
        let { x, y, heading } =
          wave.own && (wave.drive || wave.kind === "leave") ? own : wave;
        if (wave.own && wave.kind === "arrive" && wave.at >= 0) {
          if (out?.key !== wave.key) out = { key: wave.key, x, y };
          ({ x, y } = out);
        }
        const at = { x: x - own.x, z: own.y - y, heading };
        shown.push({ ...at, ship: wave.ship, look, hull: hullOf(wave, at) });
      }
      pass.show(shown);
    },
    /** Whether the pass is on the camera (review, tests). */
    get attached() {
      return pass.attached;
    },
    dispose: () => pass.dispose(),
  };
}
