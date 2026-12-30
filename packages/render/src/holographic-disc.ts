import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import { setMeshRole } from "./mesh-roles";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { disablePrePassOnTarget } from "./prepass-target";
import { MirrorTexture } from "@babylonjs/core/Materials/Textures/mirrorTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Plane } from "@babylonjs/core/Maths/math.plane";

const vertexSource = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUV;
varying vec4 vClip;
void main() {
  vUV = uv;
  vClip = worldViewProjection * vec4(position, 1.0);
  gl_Position = vClip;
}`;

const fragmentSource = `precision highp float;
varying vec2 vUV;
varying vec4 vClip;
uniform float time;
uniform float motion;
uniform float reflectionEnabled;
uniform sampler2D reflectionSampler;
const float PI = 3.14159265359;
const float TAU = 6.28318530718;
float ring(float r, float radius, float width) {
  float d = abs(r-radius);
  return 1.0-smoothstep(width*.4, width*1.7, d);
}
float arc(float angle, float start, float span) {
  float a = mod(angle-start+TAU*4.0, TAU);
  return smoothstep(0.0,.024,a)*(1.0-smoothstep(span-.024,span,a));
}
void main() {
  vec2 p = (vUV-.5)*2.0;
  float r = length(p), a = atan(p.y,p.x);
  if (r>1.0) discard;
  float t = time*motion;
  float thin = ring(r,.752,.0035)*.5 + ring(r,.78,.0038)*.8;
  thin += ring(r,.61,.0028)*.55 + ring(r,.405,.0027)*.4;
  float broken = arc(a,t*.085,.9)+arc(a,t*.085+2.12,1.15)+arc(a,t*.085+4.35,.8);
  float bright = ring(r,.704,.007)*broken;
  bright += ring(r,.535,.006)*(arc(a,-t*.12+.25,.84)+arc(a,-t*.12+3.2,.84));
  bright += ring(r,.817,.004)*(arc(a,.25,1.25)+arc(a,PI+.25,1.25));
  float tickAngle = abs(fract((a+PI)/TAU*72.0)-.5);
  float ticks = (1.0-smoothstep(.075,.15,tickAngle))*smoothstep(.835,.84,r)*(1.0-smoothstep(.864,.87,r));
  float majorAngle = abs(fract((a+PI)/TAU*12.0)-.5);
  ticks += (1.0-smoothstep(.017,.037,majorAngle))*smoothstep(.79,.795,r)*(1.0-smoothstep(.888,.894,r));
  float sweepAngle = mod(a-t*.18+TAU*4.0,TAU);
  float sweep = exp(-sweepAngle*9.0)*smoothstep(.3,.4,r)*(1.0-smoothstep(.7,.76,r))*.16;
  // Short, softly gated electrical filaments crawl around a ring. The gate
  // is smooth (no strobe); reduced motion fixes both the time and amplitude.
  float filamentRadius = .66 + .008*sin(a*41.0-t*2.2)+.004*sin(a*97.0+t*.8);
  float gate = arc(a,t*.21+1.7,.58)*(motion*.7+.3);
  float filament = ring(r,filamentRadius,.0023)*gate;
  float glow = exp(-pow((r-.714)/.065,2.0))*.13;
  glow += exp(-pow((r-.54)/.038,2.0))*.07;
  float surface = exp(-r*r*5.4)*.065;
  float ink = clamp(thin+bright+ticks*.7+filament*.9,0.0,1.0);
  float alpha = clamp(ink*.88+glow+surface+sweep,0.0,.95);
  vec3 blue = vec3(.025,.42,.95);
  vec3 cyan = vec3(.13,.88,1.0);
  vec3 color = mix(blue,cyan,clamp(ink*.8+filament*.4,0.0,1.0));
  // The real actor reflection is faint and fades before the outer rings.
  vec2 reflectionUV = vClip.xy/vClip.w*.5+.5;
  vec4 reflected = vec4(0.0);
  if(reflectionEnabled>0.0)reflected=texture2D(reflectionSampler,reflectionUV);
  float reflection = reflected.a*(1.0-smoothstep(.28,.7,r))*.13*reflectionEnabled;
  color = mix(color,reflected.rgb*vec3(.3,.72,1.0),reflection/(alpha+reflection+.001));
  alpha = clamp(alpha+reflection,0.0,.95);
  if (alpha<.001) discard;
  gl_FragColor = vec4(color,alpha);
}`;

/** A two-triangle light projection, never a solid pedestal or gameplay collider.
 * The caller advances it only while visible and owns the surrounding scene. */
export function createHolographicDisc(
  scene: Scene,
  options: {
    radius?: number;
    reflections?: boolean;
    bloom?: boolean;
  } = {},
) {
  const radius = Math.max(0.35, Math.min(2, options.radius ?? 1.08));
  const mesh = CreateGround(
    "portrait-holographic-projection",
    { width: radius * 2, height: radius * 2 },
    scene,
  );
  setMeshRole(mesh, "effect");
  mesh.position.y = 0.004;
  mesh.isPickable = false;
  mesh.metadata = {
    presentationOnly: true,
    holographicDisc: true,
    role: "effect",
  };
  const mirror =
    options.reflections === false
      ? undefined
      : disablePrePassOnTarget(
          new MirrorTexture("portrait-floor-reflection", 256, scene, false),
        );
  if (mirror) {
    mirror.mirrorPlane = new Plane(0, -1, 0, 0.003);
    mirror.clearColor = new Color4(0, 0, 0, 0);
    mirror.renderParticles = false;
    mirror.renderList = [];
    mirror.wrapU = mirror.wrapV = Texture.CLAMP_ADDRESSMODE;
    mirror.activeCamera = scene.activeCamera;
    scene.customRenderTargets.push(mirror);
  }
  const material = new ShaderMaterial(
    "portrait-holographic-light",
    scene,
    useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "time", "motion", "reflectionEnabled"],
      samplers: ["reflectionSampler"],
      needAlphaBlending: true,
    },
  );
  if (mirror) material.setTexture("reflectionSampler", mirror);
  material.setFloat("reflectionEnabled", mirror ? 1 : 0);
  material.setFloat("time", 0);
  material.setFloat("motion", 1);
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.alphaMode = Constants.ALPHA_COMBINE;
  mesh.material = material;

  const light = new PointLight(
    "portrait-projector-boot-light",
    new Vector3(0, 0.12, 0),
    scene,
  );
  light.diffuse = new Color3(0.02, 0.62, 1);
  light.specular = new Color3(0.02, 0.5, 0.95);
  light.intensity = 1.1;
  light.range = 1.1;
  const glow =
    options.bloom === false
      ? undefined
      : new GlowLayer("portrait-projection-bloom", scene, {
          mainTextureRatio: 0.5,
          blurKernelSize: 22,
          excludeByDefault: true,
          // Default additive glow preserves zero background alpha, which vanishes
          // when the canvas is composited into the HUD. Accumulate the bloom alpha.
          alphaBlendingMode: Constants.ALPHA_SCREENMODE,
        });
  glow?.addIncludedOnlyMesh(mesh);
  glow?.referenceMeshToUseItsOwnMaterial(mesh);
  if (glow) {
    glow.intensity = 0.94;
    glow.neutralColor = new Color4(0, 0, 0, 0);
    // Opaque subjects write depth into the mask without adding a dark alpha
    // silhouette to the blurred transparent output. The disc uses its shader.
    glow.customEmissiveColorSelector = (_mesh, _subMesh, _material, result) =>
      result.set(0, 0, 0, 0);
  }
  let occluders: Mesh[] = [];
  let disposed = false;
  return {
    mesh,
    light,
    setSubjects(meshes: readonly AbstractMesh[]) {
      if (disposed) return;
      const subjects = meshes.filter(
        (item) => !item.isDisposed() && item.getTotalVertices() > 0,
      );
      if (mirror) mirror.renderList = subjects;
      light.includedOnlyMeshes = [...subjects];
      if (glow) {
        for (const item of occluders) glow.removeIncludedOnlyMesh(item);
        occluders = meshes.filter(
          (item): item is Mesh =>
            item instanceof Mesh &&
            !item.isDisposed() &&
            item.getTotalVertices() > 0 &&
            !!item.material &&
            !item.material.needAlphaBlending(),
        );
        for (const item of occluders) glow.addIncludedOnlyMesh(item);
      }
    },
    update(timeSeconds: number, reducedMotion = false) {
      if (disposed) return;
      const t = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
      material.setFloat("time", reducedMotion ? 0 : t % 86400);
      material.setFloat("motion", reducedMotion ? 0 : 1);
      light.intensity = reducedMotion ? 1.1 : 1.1 + Math.sin(t * 0.65) * 0.055;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      occluders = [];
      glow?.dispose();
      if (mirror) {
        const index = scene.customRenderTargets.indexOf(mirror);
        if (index >= 0) scene.customRenderTargets.splice(index, 1);
        mirror.dispose();
      }
      mesh.dispose();
      material.dispose();
      light.dispose();
    },
  };
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
uniform worldViewProjection: mat4x4f;
varying vUV: vec2f;
varying vClip: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vUV = vertexInputs.uv;
  vertexOutputs.vClip = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
  vertexOutputs.position = vertexOutputs.vClip;
}`,
  fragmentSource: /* wgsl */ `
varying vUV: vec2f;
varying vClip: vec4f;
uniform time: f32;
uniform motion: f32;
uniform reflectionEnabled: f32;
var reflectionSamplerSampler: sampler;
var reflectionSampler: texture_2d<f32>;
const PI: f32 = 3.14159265359;
const TAU: f32 = 6.28318530718;
fn ring(r: f32, radius: f32, width: f32) -> f32 {
  let d = abs(r - radius);
  return 1.0 - smoothstep(width * .4, width * 1.7, d);
}
fn arc(angle: f32, start: f32, span: f32) -> f32 {
  let a = ((angle - start + TAU * 4.0) - (TAU) * floor((angle - start + TAU * 4.0) / (TAU)));
  return smoothstep(0.0, .024, a) * (1.0 - smoothstep(span - .024, span, a));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = (fragmentInputs.vUV - .5) * 2.0;
  let r = length(p);
  let a = atan2(p.y, p.x);
  if (r > 1.0) { discard; }
  let t = uniforms.time * uniforms.motion;
  var thin: f32 = ring(r, .752, .0035) * .5 + ring(r, .78, .0038) * .8;
  thin += ring(r, .61, .0028) * .55 + ring(r, .405, .0027) * .4;
  let broken = arc(a, t * .085, .9) + arc(a, t * .085 + 2.12, 1.15) + arc(a, t * .085 + 4.35, .8);
  var bright: f32 = ring(r, .704, .007) * broken;
  bright += ring(r, .535, .006) * (arc(a, -t * .12 + .25, .84) + arc(a, -t * .12 + 3.2, .84));
  bright += ring(r, .817, .004) * (arc(a, .25, 1.25) + arc(a, PI + .25, 1.25));
  let tickAngle = abs(fract((a + PI) / TAU * 72.0) - .5);
  var ticks: f32 = (1.0 - smoothstep(.075, .15, tickAngle)) * smoothstep(.835, .84, r) * (1.0 - smoothstep(.864, .87, r));
  let majorAngle = abs(fract((a + PI) / TAU * 12.0) - .5);
  ticks += (1.0 - smoothstep(.017, .037, majorAngle)) * smoothstep(.79, .795, r) * (1.0 - smoothstep(.888, .894, r));
  let sweepAngle = ((a - t * .18 + TAU * 4.0) - (TAU) * floor((a - t * .18 + TAU * 4.0) / (TAU)));
  let sweep = exp(-sweepAngle * 9.0) * smoothstep(.3, .4, r) * (1.0 - smoothstep(.7, .76, r)) * .16;
  let filamentRadius = .66 + .008 * sin(a * 41.0 - t * 2.2) + .004 * sin(a * 97.0 + t * .8);
  let gate = arc(a, t * .21 + 1.7, .58) * (uniforms.motion * .7 + .3);
  let filament = ring(r, filamentRadius, .0023) * gate;
  var glow: f32 = exp(-pow((r - .714) / .065, 2.0)) * .13;
  glow += exp(-pow((r - .54) / .038, 2.0)) * .07;
  let surface = exp(-r * r * 5.4) * .065;
  let ink = clamp(thin + bright + ticks * .7 + filament * .9, 0.0, 1.0);
  var alpha: f32 = clamp(ink * .88 + glow + surface + sweep, 0.0, .95);
  let blue = vec3f(.025, .42, .95);
  let cyan = vec3f(.13, .88, 1.0);
  var color: vec3f = mix(blue, cyan, clamp(ink * .8 + filament * .4, 0.0, 1.0));
  let reflectionUV = fragmentInputs.vClip.xy / fragmentInputs.vClip.w * .5 + .5;
  var reflected: vec4f = vec4f(0.0);
  if (uniforms.reflectionEnabled > 0.0) { reflected = textureSample(reflectionSampler, reflectionSamplerSampler, reflectionUV); }
  let reflection = reflected.a * (1.0 - smoothstep(.28, .7, r)) * .13 * uniforms.reflectionEnabled;
  color = mix(color, reflected.rgb * vec3f(.3, .72, 1.0), reflection / (alpha + reflection + .001));
  alpha = clamp(alpha + reflection, 0.0, .95);
  if (alpha < .001) { discard; }
  fragmentOutputs.color = vec4f(color, alpha);
}`,
};
