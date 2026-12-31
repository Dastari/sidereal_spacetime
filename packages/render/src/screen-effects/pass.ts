import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
/**
 * One pass over the finished picture for every full screen effect. It is on the camera only while something
 * is to be painted, so open space without any reason for an effect costs nothing. The interface lies on its
 * own canvas above the picture and is never touched.
 */
import { Matrix, Vector2, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { stormInterference } from "./interference";
import type { RadiationNow } from "../environment/radiation-wind";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";
import type { ScreenEffect } from "@sidereal/content/screen-effects";
import {
  createPassPreparation,
  optionalPass,
  type PassTargets,
} from "../optional-pass";
import { createEffectMix, type EffectMixOptions } from "./mix";
import { SCREEN_EFFECTS_UNIFORMS } from "./shader";

export interface ScreenEffectOptions extends EffectMixOptions {
  /** Fewer flashes and shaking: no tears, no sway, only soft and slow changes. */
  readonly calm?: boolean;
  readonly storm?: ReturnType<typeof stormInterference>;
  /** The star whose rays hit the sensor: its colour, and where it is in the scene. */
  readonly rays?: Pick<RadiationNow, "colour" | "at">;
}
/** Torn lines change this often: no more than three times a second. */
const TICKS_PER_S = 3;

export function createScreenEffects(scene: Scene) {
  const engine = scene.getEngine(),
    mix = createEffectMix(),
    side = new Vector2(),
    preparePipeline = createPassPreparation(scene, "screen-effects");
  let pass: PostProcess | undefined,
    optional: ReturnType<typeof optionalPass> | undefined,
    camera: Camera | null = null,
    attached = false,
    wanted = false,
    calm = false,
    storm: ScreenEffectOptions["storm"],
    rays: ScreenEffectOptions["rays"],
    amount = 1,
    seconds = 0,
    picture = 0;
  const detach = () => {
    if (attached && pass) camera?.detachPostProcess(pass);
    attached = false;
  };
  function make() {
    pass = new PostProcess("screen-effects", "siderealScreenEffects", {
      uniforms: SCREEN_EFFECTS_UNIFORMS,
      samplingMode: Texture.BILINEAR_SAMPLINGMODE,
      engine,
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
    });
    // A card that refuses the shader plays on without the effects.
    optional = optionalPass(pass);
    pass.onApply = (effect) => {
      const { now } = mix,
        width = engine.getRenderWidth(),
        height = engine.getRenderHeight();
      picture = (picture + 1) % 61;
      effect.setFloat4(
        "body",
        now["low-air"],
        now.blackout,
        now.hurt,
        now.stun,
      );
      // The bolt is timed by the area clock. Smoothing it again would put the tear after the flash.
      const burst = calm ? 0 : (storm?.strength ?? 0) * amount,
        at =
          burst && storm?.at && camera
            ? Vector3.Project(
                storm.at,
                Matrix.IdentityReadOnly,
                scene.getTransformMatrix(),
                camera.viewport,
              )
            : undefined,
        tint =
          storm &&
          Math.max(burst, storm.base * amount) >=
            Math.max(now.interference, now.stun * 0.4)
            ? storm.color
            : undefined;
      effect.setFloat4(
        "storm",
        at?.x ?? 0.5,
        1 - (at?.y ?? 0.5),
        burst,
        (storm?.seed ?? 0) % 997,
      );
      effect.setFloat4(
        "hue",
        tint?.[0] ?? 1,
        tint?.[1] ?? 1,
        tint?.[2] ?? 1,
        0,
      );
      effect.setFloat4(
        "place",
        now.interference * 0.78,
        now.heat,
        now.cold,
        // The green of a sick body steps back while the light of the star itself fills the picture.
        now.poison * (1 - 0.65 * Math.min(1, now.radiation)),
      );
      effect.setFloat4(
        "look",
        now.dark,
        now["night-vision"],
        mix.breath,
        calm ? 0.3 : mix.beat,
      );
      effect.setFloat4(
        "clock",
        seconds,
        Math.floor(seconds * TICKS_PER_S) % 997,
        calm ? 0 : 1,
        width / height,
      );
      // Which side of the picture the star is on; nothing when it lies behind the middle.
      if (rays && camera) {
        const eye = camera.globalPosition,
          m = camera.getViewMatrix().m,
          dx = rays.at.x - eye.x,
          dy = rays.at.y - eye.y,
          dz = rays.at.z - eye.z,
          far = Math.max(1, Math.hypot(dx, dy, dz));
        side.set(
          (dx * m[0]! + dy * m[4]! + dz * m[8]!) / far,
          (dx * m[1]! + dy * m[5]! + dz * m[9]!) / far,
        );
      } else side.set(0, 0);
      effect.setFloat4(
        "rays",
        now.radiation,
        side.x,
        side.y,
        calm ? 0 : picture,
      );
      const [r, g, b] = rays?.colour ?? [1, 0.8, 0.55];
      effect.setFloat4("rayHue", r, g, b, 0);
      effect.setFloat4("pixel", 1 / width, 1 / height, picture, 0);
    };
  }
  const frame = scene.onBeforeRenderObservable.add(() => {
    if (!wanted) return;
    if (scene.activeCamera !== camera) {
      detach();
      camera = scene.activeCamera;
    }
    if (!pass) make();
    // An attached pass that is still compiling can blank the picture.
    if (attached || !camera || !optional!.ready()) return;
    camera.attachPostProcess(pass!);
    attached = true;
  });
  return {
    /** Built before it is needed: nobody waits for a shader while the air runs out. True when nothing is left. */
    prepare(targets?: PassTargets): boolean {
      if (!pass) make();
      return optional!.ready()
        ? preparePipeline(pass!, targets)
        : optional!.settled();
    },
    update(
      asked: readonly ScreenEffect[],
      dt: number,
      options: ScreenEffectOptions = {},
    ) {
      // The way out keeps the last colour and side.
      rays = options.rays ?? rays;
      calm = !!options.calm;
      storm = options.areas === false ? undefined : options.storm;
      amount = options.amount ?? 1;
      seconds = (seconds + Math.min(0.25, dt)) % 600;
      wanted = mix.step(asked, dt, options);
      if (!wanted) detach();
    },
    /** What is painted now (developer mode, sounds, tests). */
    get now() {
      return mix.now;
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
