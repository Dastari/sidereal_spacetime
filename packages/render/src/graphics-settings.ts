import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import type { Scene } from "@babylonjs/core/scene";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  GRAPHICS_DEFAULTS,
  GRAPHICS_RANGES,
  GRAPHICS_STORAGE_KEY,
  normalizeGraphics,
  transferGraphics,
  type GraphicsSettings,
} from "./graphics-settings-data";

export {
  GRAPHICS_DEFAULTS,
  GRAPHICS_RANGES,
  GRAPHICS_STORAGE_KEY,
  normalizeGraphics,
  transferGraphics,
  type GraphicsSettings,
};
ShaderStore.ShadersStore.siderealGraphicsFragmentShader = `precision highp float;
varying vec2 vUV;uniform sampler2D textureSampler;uniform vec4 adjustments;
void main(){vec4 pixel=texture2D(textureSampler,vUV);float l=dot(pixel.rgb,vec3(.2126,.7152,.0722));vec3 c=mix(vec3(l),pixel.rgb,adjustments.w);c=(c*adjustments.x-.5)*adjustments.y+.5;c=pow(clamp(c,0.,1.),vec3(1./adjustments.z));gl_FragColor=vec4(c,pixel.a);}`;
ShaderStore.ShadersStoreWGSL.siderealGraphicsFragmentShader = /* wgsl */ `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
uniform adjustments: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let pixel = textureSample(textureSampler, textureSamplerSampler, fragmentInputs.vUV);
  let l = dot(pixel.rgb, vec3f(.2126, .7152, .0722));
  var c: vec3f = mix(vec3f(l), pixel.rgb, uniforms.adjustments.w);
  c = (c * uniforms.adjustments.x - .5) * uniforms.adjustments.y + .5;
  c = pow(clamp(c, vec3f(0.), vec3f(1.)), vec3f(1. / uniforms.adjustments.z));
  fragmentOutputs.color = vec4f(c, pixel.a);
}`;
type Store = Pick<Storage, "getItem" | "setItem">;
export function createGraphicsSettings(scene: Scene, storage?: Store) {
  if (!storage)
    try {
      storage = globalThis.localStorage;
    } catch {
      /* storage denied: session preference still works */
    }
  let settings = { ...GRAPHICS_DEFAULTS };
  try {
    settings = normalizeGraphics(
      JSON.parse(storage?.getItem(GRAPHICS_STORAGE_KEY) ?? "null"),
    );
  } catch {
    /* malformed local preference */
  }
  const camera = scene.activeCamera;
  let pass: PostProcess | undefined,
    attached = false,
    disposed = false;
  function reconcile() {
    const active = Object.keys(GRAPHICS_DEFAULTS).some(
      (k) => settings[k as keyof GraphicsSettings] !== 1,
    );
    if (!active) {
      if (pass && attached) camera?.detachPostProcess(pass);
      attached = false;
      return;
    }
    if (!pass) {
      pass = new PostProcess(
        "graphics-display-adjustments",
        "siderealGraphics",
        {
          uniforms: ["adjustments"],
          samplers: [],
          samplingMode: Texture.BILINEAR_SAMPLINGMODE,
          engine: scene.getEngine(),
          shaderLanguage: useNativeShaders(scene)
            ? ShaderLanguage.WGSL
            : ShaderLanguage.GLSL,
        },
      );
      pass.onApply = (e) =>
        e.setFloat4(
          "adjustments",
          settings.brightness,
          settings.contrast,
          settings.gamma,
          settings.saturation,
        );
    }
  }
  // Never attach an uncompiled pass: settings must not blank the first changed frame.
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (
      !attached &&
      pass &&
      pass.isReady() &&
      Object.values(settings).some((v) => v !== 1)
    ) {
      camera?.attachPostProcess(pass);
      attached = true;
    }
  });
  reconcile();
  function set(patch: Partial<GraphicsSettings>) {
    if (disposed) return;
    settings = normalizeGraphics(patch, settings);
    reconcile();
    try {
      storage?.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(settings));
    } catch {}
  }
  return {
    snapshot: () => ({ ...settings }),
    set,
    reset: () => set({ ...GRAPHICS_DEFAULTS }),
    dispose() {
      disposed = true;
      scene.onBeforeRenderObservable.remove(observer);
      pass?.dispose(camera ?? undefined);
    },
  };
}
