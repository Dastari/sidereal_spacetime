import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
/**
 * The light that bends round the ball of a jump drive (#248): one pass over the finished picture that moves
 * what is seen near the ball. The ball itself is a mesh, so what stands before it covers it. The pass is on
 * the camera only while such a ball is on the screen. Without it the drive still has its black ball.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";
import { optionalPass } from "../optional-pass";

ShaderStore.ShadersStore.siderealJumpLensFragmentShader = `precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec4 ball;   // middle on the screen, radius in heights of the screen, width by height
uniform vec4 look;   // bend from 0 to 1, edge of light, how far it reaches in radii, turn of the bright side
uniform vec4 body;   // a person before the ball: foot and head on the screen
uniform float bodyWide;
void main() {
  vec4 here = texture2D(textureSampler, vUV);
  vec2 wide = vec2(ball.w, 1.0);
  vec2 d = (vUV - ball.xy) * wide;
  float r = length(d), p = r / ball.z;
  if (p > look.z || p < 0.9) { gl_FragColor = here; return; }
  // Whoever stands before the ball is not bent.
  vec2 leg = (body.zw - body.xy) * wide, to = (vUV - body.xy) * wide;
  float along = clamp(dot(to, leg) / max(dot(leg, leg), 0.000001), 0.0, 1.0);
  float clear = bodyWide > 0.0 ? smoothstep(bodyWide * 0.8, bodyWide * 1.3, length(to - leg * along)) : 1.0;
  // Close to the ball one sees what stands near the glass, turned outside in; at the glass all is as it was.
  float close = (p - 1.0) / (0.42 * (look.z - 1.0));
  float k = 1.0 + look.x * clear * step(0.985, p) * (look.z - p) * exp(-close * close) / p;
  // A fixed level: after a return that not every pixel takes, a browser allows no other reading.
  vec3 c = texture2DLodEXT(textureSampler, ball.xy + d * k / wide, 0.0).rgb;
  float side = 0.62 + 0.38 * cos(atan(d.y, d.x) - look.w);
  float ring = (p - 1.035) / 0.03, haze = (p - 1.0) / 0.2;
  c += vec3(0.93, 0.97, 1.0) * look.y * side * clear * step(0.985, p) * (exp(-ring * ring) + 0.15 * exp(-haze * haze));
  gl_FragColor = vec4(c, here.a);
}`;
ShaderStore.ShadersStoreWGSL.siderealJumpLensFragmentShader = /* wgsl */ `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
uniform ball: vec4f;
uniform look: vec4f;
uniform body: vec4f;
uniform bodyWide: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let here = textureSample(textureSampler, textureSamplerSampler, fragmentInputs.vUV);
  let wide = vec2f(uniforms.ball.w, 1.0);
  let d = (fragmentInputs.vUV - uniforms.ball.xy) * wide;
  let r = length(d);
  let p = r / uniforms.ball.z;
  if (p > uniforms.look.z || p < 0.9) {
    fragmentOutputs.color = here;
    return fragmentOutputs;
  }
  let leg = (uniforms.body.zw - uniforms.body.xy) * wide;
  let to = (fragmentInputs.vUV - uniforms.body.xy) * wide;
  let along = clamp(dot(to, leg) / max(dot(leg, leg), 0.000001), 0.0, 1.0);
  let clear = select(1.0, smoothstep(uniforms.bodyWide * 0.8, uniforms.bodyWide * 1.3, length(to - leg * along)), uniforms.bodyWide > 0.0);
  let close = (p - 1.0) / (0.42 * (uniforms.look.z - 1.0));
  let k = 1.0 + uniforms.look.x * clear * step(0.985, p) * (uniforms.look.z - p) * exp(-close * close) / p;
  var c: vec3f = textureSampleLevel(textureSampler, textureSamplerSampler, uniforms.ball.xy + d * k / wide, 0.0).rgb;
  let side = 0.62 + 0.38 * cos(atan2(d.y, d.x) - uniforms.look.w);
  let ring = (p - 1.035) / 0.03;
  let haze = (p - 1.0) / 0.2;
  c += vec3f(0.93, 0.97, 1.0) * uniforms.look.y * side * clear * step(0.985, p) * (exp(-ring * ring) + 0.15 * exp(-haze * haze));
  fragmentOutputs.color = vec4f(c, here.a);
}`;

export interface JumpLens {
  /** Middle and radius of the ball in the world, radius of its glass. */
  readonly at: Vector3;
  readonly radius: number;
  readonly reach: number;
  readonly bend: number;
  readonly rim: number;
  /** Where the brighter side of the edge is, radians. */
  readonly turn: number;
}
/** A ball smaller than this on the screen bends nothing that one could see. */
const LEAST_PX = 5;

export function createJumpLens(scene: Scene) {
  const engine = scene.getEngine(),
    middle = new Vector3(),
    edge = new Vector3(),
    foot = new Vector3(),
    head = new Vector3(),
    point = new Vector3(),
    up = new Vector3(0, 1, 0);
  let pass: PostProcess | undefined,
    usable: ReturnType<typeof optionalPass> | undefined,
    camera: Camera | null = null,
    attached = false,
    now: JumpLens | undefined,
    person: Vector3 | undefined;
  const project = (at: Vector3, out: Vector3) =>
    Vector3.ProjectToRef(
      at,
      Matrix.IdentityReadOnly,
      scene.getTransformMatrix(),
      camera!.viewport,
      out,
    );
  const detach = () => {
    if (attached && pass) camera?.detachPostProcess(pass);
    attached = false;
  };
  const make = () => {
    pass = new PostProcess("jump-lens", "siderealJumpLens", {
      uniforms: ["ball", "look", "body", "bodyWide"],
      samplingMode: Texture.BILINEAR_SAMPLINGMODE,
      engine,
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
    });
    usable = optionalPass(pass);
    pass.onApply = (effect) => {
      if (!now || !camera) return;
      const aspect = engine.getRenderWidth() / engine.getRenderHeight();
      project(now.at, middle);
      camera.getDirectionToRef(up, point);
      point.scaleInPlace(now.radius).addInPlace(now.at);
      project(point, edge);
      const radius = Math.max(
        1e-5,
        Math.hypot((edge.x - middle.x) * aspect, edge.y - middle.y),
      );
      effect.setFloat4("ball", middle.x, 1 - middle.y, radius, aspect);
      effect.setFloat4(
        "look",
        now.bend,
        now.rim,
        now.reach / now.radius,
        now.turn,
      );
      let wide = 0;
      if (person) {
        project(person, foot);
        project(point.set(person.x, person.y + 1.6, person.z), head);
        // Nearer to the eye than the ball.
        if (head.z < middle.z) wide = (radius * 0.4) / now.radius;
      }
      effect.setFloat4("body", foot.x, 1 - foot.y, head.x, 1 - head.y);
      effect.setFloat("bodyWide", wide);
    };
  };
  const frame = scene.onBeforeRenderObservable.add(() => {
    if (!now) return;
    if (scene.activeCamera !== camera) {
      detach();
      camera = scene.activeCamera;
    }
    if (!pass) make();
    // An attached pass that is still compiling can blank the picture.
    if (attached || !camera || !usable!.ready()) return;
    camera.attachPostProcess(pass!);
    attached = true;
  });
  return {
    /** Undefined when no such ball is seen. `before`: where somebody stands (feet, world). */
    update(lens: JumpLens | undefined, before?: Vector3) {
      now = undefined;
      person = before;
      const eye = scene.activeCamera;
      if (lens && lens.radius > 0.01 && lens.bend > 0.02 && eye) {
        const far = Math.max(
            0.1,
            Vector3.Distance(eye.globalPosition, lens.at),
          ),
          high = lens.radius / far / Math.tan(eye.fov / 2) / 2;
        camera ??= eye;
        project(lens.at, middle);
        // On the screen, with a margin as wide as the glass.
        const margin = (high * lens.reach) / lens.radius;
        if (
          high * engine.getRenderHeight() >= LEAST_PX &&
          middle.z > 0 &&
          middle.z < 1 &&
          Math.max(Math.abs(middle.x - 0.5), Math.abs(middle.y - 0.5)) <
            0.5 + margin
        )
          now = lens;
      }
      if (!now) detach();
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
