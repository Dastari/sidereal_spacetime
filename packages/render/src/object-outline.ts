import "@babylonjs/core/ShadersWGSL/ShadersInclude/bonesDeclaration";
import "@babylonjs/core/ShadersWGSL/ShadersInclude/bonesVertex";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import { prepareOutline } from "./outline-preparation";
/** A single silhouette shared by selected objects and all parts of a moving
 * furnishing. The mask has its own colour target, independent of the scene's
 * WebGPU pre-pass attachments. No extra passes while inactive. */
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Shaders/ShadersInclude/bonesDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/bonesVertex";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { disablePrePassOnTarget } from "./prepass-target";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

// People are drawn with a skeleton, and their outline follows it.
const vertexWGSL = /* wgsl */ `
attribute position: vec3f;
#include<bonesDeclaration>
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform nearer: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  var finalWorld = uniforms.world;
#include<bonesVertex>
  vertexOutputs.position = uniforms.viewProjection * finalWorld * vec4f(vertexInputs.position, 1.0);
  if (uniforms.nearer.z > 0.0 && vertexOutputs.position.w > uniforms.nearer.z * 2.0) { vertexOutputs.position.z = (uniforms.nearer.x + uniforms.nearer.y / (vertexOutputs.position.w - uniforms.nearer.z)) * vertexOutputs.position.w; }
  if (uniforms.world[3][3] != 1.0) { vertexOutputs.position = vec4f(2.0, 2.0, 2.0, 1.0); }
}`;
const OUTLINE_MASK_SHADER = "objectOutlineMask";
const fragmentWGSL = /* wgsl */ `
uniform maskValue: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  fragmentOutputs.color = vec4f(vec3f(uniforms.maskValue), 1.0);
}`;
const vertexSource = `precision highp float;
attribute vec3 position;
#include<bonesDeclaration>
uniform mat4 world;
uniform mat4 viewProjection;
uniform vec3 nearer;
void main() {
  mat4 finalWorld = world;
#include<bonesVertex>
  gl_Position = viewProjection * finalWorld * vec4(position, 1.0);
  // As if it stood a little nearer: its own surface does not cover it.
  if (nearer.z > 0.0 && gl_Position.w > nearer.z * 2.0)
    gl_Position.z = (nearer.x + nearer.y / (gl_Position.w - nearer.z)) * gl_Position.w;
  // Only a thing that is all there has a line round it (appear-fade.ts).
  if (world[3][3] != 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const fragmentSource = `precision highp float;
uniform float maskValue;
void main() { gl_FragColor = vec4(maskValue, maskValue, maskValue, 1.0); }`;
/** What stands less than this before a thing does not cover its outline. */
export const OUTLINE_SLACK_M = 0.25;

const cyan = [0.494, 0.937, 1.0] as const;
const red = [1, 0.05, 0.03] as const;

ShaderStore.ShadersStore.siderealObjectOutlineFragmentShader = `precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D outlineMask;
uniform vec2 texel;
uniform vec3 edgeColor;
void main() {
  vec4 sceneColor = texture2D(textureSampler, vUV);
  float center = texture2D(outlineMask, vUV).r;
  float nearby = 0.0;
  // The binary mask is bilinear. Each half-texel tap covers a 2x2 block.
  // Four blocks per quadrant cover exactly the offsets with x*x+y*y <= 10.
  for (int x = -1; x <= 1; x += 2) {
    for (int y = -1; y <= 1; y += 2) {
      vec2 stepUV = texel * vec2(float(x), float(y));
      nearby = max(nearby, texture2D(outlineMask, vUV + stepUV * 0.5).r);
      nearby = max(nearby, texture2D(outlineMask, vUV + stepUV * vec2(2.5, 0.5)).r);
      nearby = max(nearby, texture2D(outlineMask, vUV + stepUV * vec2(0.5, 2.5)).r);
      nearby = max(nearby, texture2D(outlineMask, vUV + stepUV * 2.0).r);
    }
  }
  float edge = step(0.125, nearby) * (1.0 - step(0.5, center));
  gl_FragColor = vec4(mix(sceneColor.rgb, edgeColor, edge), sceneColor.a);
}`;
ShaderStore.ShadersStoreWGSL.siderealObjectOutlineFragmentShader = /* wgsl */ `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
var outlineMaskSampler: sampler;
var outlineMask: texture_2d<f32>;
uniform texel: vec2f;
uniform edgeColor: vec3f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let sceneColor = textureSample(textureSampler, textureSamplerSampler, fragmentInputs.vUV);
  let centerValue = textureSample(outlineMask, outlineMaskSampler, fragmentInputs.vUV).r;
  var nearby: f32 = 0.0;
  for (var x: i32 = -1; x <= 1; x += 2) {
    for (var y: i32 = -1; y <= 1; y += 2) {
      let stepUV = uniforms.texel * vec2f(f32(x), f32(y));
      nearby = max(nearby, textureSample(outlineMask, outlineMaskSampler, fragmentInputs.vUV + stepUV * 0.5).r);
      nearby = max(nearby, textureSample(outlineMask, outlineMaskSampler, fragmentInputs.vUV + stepUV * vec2f(2.5, 0.5)).r);
      nearby = max(nearby, textureSample(outlineMask, outlineMaskSampler, fragmentInputs.vUV + stepUV * vec2f(0.5, 2.5)).r);
      nearby = max(nearby, textureSample(outlineMask, outlineMaskSampler, fragmentInputs.vUV + stepUV * 2.0).r);
    }
  }
  let edge = step(0.125, nearby) * (1.0 - step(0.5, centerValue));
  fragmentOutputs.color = vec4f(mix(sceneColor.rgb, uniforms.edgeColor, edge), sceneColor.a);
}`;

const same = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((part, i) => part === b[i]);

const resting = new WeakSet<Scene>();
/** While the player reads a screen of the world no outline is drawn: that of the desk
 * would lie across the page. What is selected stays selected. */
export function restOutlines(scene: Scene, rest: boolean) {
  if (rest) resting.add(scene);
  else resting.delete(scene);
}

export function createObjectOutline(scene: Scene) {
  const engine = scene.getEngine();
  const size = () => ({
    width: Math.max(1, engine.getRenderWidth()),
    height: Math.max(1, engine.getRenderHeight()),
  });
  const mask = disablePrePassOnTarget(
    new RenderTargetTexture("object-outline-mask", size(), scene, {
      generateMipMaps: false,
      samplingMode: Texture.BILINEAR_SAMPLINGMODE,
      // Re-entering the ship creates a new picker, usually with no
      // selection. Allocate its full-size colour and depth only on use.
      delayAllocation: true,
    }),
  );
  mask.clearColor = new Color4(0, 0, 0, 1);
  mask.renderParticles = false;
  mask.renderSprites = false;
  mask.renderList = [];
  const native = useNativeShaders(scene);
  const shaderLanguage = native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL;
  Effect.RegisterShader(
    OUTLINE_MASK_SHADER,
    native ? fragmentWGSL : fragmentSource,
    native ? vertexWGSL : vertexSource,
    shaderLanguage,
  );
  // ShaderMaterial adds vertex/instance colour defines and attributes whenever
  // the source mesh carries them, even though the mask shader only reads
  // position (and skinning attributes when present). Strip them so selected,
  // cover, plain and coloured meshes all share one compiled effect and
  // WebGPU render pipeline.
  const resolveMask: ShaderMaterial["customShaderNameResolve"] = (
    _name,
    _uniforms,
    _buffers,
    _samplers,
    defines,
    attributes,
  ) => {
    if (Array.isArray(defines) && attributes) {
      for (const [flag, attr] of [
        ["#define VERTEXCOLOR", "color"],
        ["#define INSTANCESCOLOR", "instanceColor"],
      ] as const) {
        const flagIndex = defines.indexOf(flag);
        const attrIndex = attributes.indexOf(attr);
        if (flagIndex >= 0 && attrIndex >= 0) {
          defines.splice(flagIndex, 1);
          attributes.splice(attrIndex, 1);
        }
      }
    }
    return OUTLINE_MASK_SHADER;
  };
  const materialOf = (name: string, value: number) => {
    const made = new ShaderMaterial(name, scene, OUTLINE_MASK_SHADER, {
      shaderLanguage,
      attributes: ["position"],
      uniforms: ["world", "viewProjection", "nearer", "maskValue"],
    });
    made.customShaderNameResolve = resolveMask;
    made.backFaceCulling = false;
    made.setVector3("nearer", Vector3.Zero());
    made.setFloat("maskValue", value);
    return made;
  };
  const material = materialOf("object-outline-selected", 1),
    /** What stands in front, so the line is drawn only where the thing shows. */
    coverMaterial = materialOf("object-outline-cover", 0),
    nearer = Vector3.Zero();
  let covers: readonly AbstractMesh[] = [],
    covering: readonly AbstractMesh[] = [];
  let selected: readonly Mesh[] = [];
  let preview: readonly Mesh[] | undefined;
  let meshes: readonly Mesh[] = [];
  let valid = true;
  const edge = new PostProcess("object-outline", "siderealObjectOutline", {
    uniforms: ["texel", "edgeColor"],
    samplers: ["outlineMask"],
    samplingMode: Texture.NEAREST_SAMPLINGMODE,
    engine,
    shaderLanguage,
  });
  const stopPreparation = prepareOutline(scene, material, edge);
  edge.onApply = (effect) => {
    const color = preview && !valid ? red : cyan;
    effect.setFloat3("edgeColor", color[0], color[1], color[2]);
    effect.setTexture("outlineMask", mask);
    effect.setFloat2(
      "texel",
      1 / mask.getSize().width,
      1 / mask.getSize().height,
    );
  };
  let camera = scene.activeCamera;
  let attached = false;
  let maskRendered = false;
  mask.onAfterRenderObservable.add(() => {
    maskRendered = true;
  });
  const resize = engine.onResizeObservable.add(() => {
    if (mask.renderTarget) mask.resize(size());
    maskRendered = false;
  });
  let rests = false;
  const active = () => meshes.length > 0 && !rests;
  const detach = () => {
    if (attached) camera?.detachPostProcess(edge);
    attached = false;
    const index = scene.customRenderTargets.indexOf(mask);
    if (index >= 0) scene.customRenderTargets.splice(index, 1);
    maskRendered = false;
  };
  // Warm the mask and the edge effect first, then attach on a frame boundary (compiling an
  // attached post-process can blank the camera for a frame).
  const frame = scene.onBeforeRenderObservable.add(() => {
    if (rests !== resting.has(scene)) {
      rests = !rests;
      sync();
    }
    if (!active()) return;
    if (scene.activeCamera !== camera) {
      if (attached) camera?.detachPostProcess(edge);
      attached = false;
      camera = scene.activeCamera;
    }
    mask.activeCamera = camera;
    // Depth as the camera makes it from the distance: x + y / distance.
    const m = camera?.getProjectionMatrix().m;
    if (m?.[11] && covering.length)
      nearer.set(m[10]! / m[11]!, m[14]!, OUTLINE_SLACK_M);
    else nearer.setAll(0);
    material.setVector3("nearer", nearer);
    if (attached || !camera || !maskRendered || !edge.isReady()) return;
    if (!meshes.every((mesh) => material.isReady(mesh))) return;
    if (!covering.every((mesh) => coverMaterial.isReady(mesh))) return;
    camera.attachPostProcess(edge);
    attached = true;
  });
  function sync() {
    for (const mesh of [...meshes, ...covering])
      if (!mesh.isDisposed()) mask.setMaterialForRendering(mesh);
    meshes = preview ?? selected;
    const own = new Set<AbstractMesh>(meshes);
    covering = preview ? [] : covers.filter((mesh) => !own.has(mesh));
    mask.renderList = [...covering, ...meshes];
    if (!active()) return detach();
    if (!mask.renderTarget) mask.resize(size());
    for (const mesh of meshes) mask.setMaterialForRendering(mesh, material);
    for (const mesh of covering)
      mask.setMaterialForRendering(mesh, coverMaterial);
    if (!scene.customRenderTargets.includes(mask))
      scene.customRenderTargets.push(mask);
  }
  return {
    /** One mesh, or all the meshes of one thing. `before`: the meshes that
     * stand in front of a part of it. */
    select(
      mesh?: Mesh | readonly Mesh[],
      before: readonly AbstractMesh[] = [],
    ) {
      const next = !mesh ? [] : mesh instanceof Mesh ? [mesh] : mesh;
      if (same(next, selected) && same(before, covers)) return;
      selected = next;
      covers = before;
      if (!preview) sync();
    },
    preview(parts?: readonly Mesh[], allowed = true) {
      valid = allowed;
      if (preview === parts) return;
      preview = parts;
      sync();
    },
    /** Whether the outline pass is attached (diagnostics/tests). */
    get attached() {
      return attached;
    },
    get active() {
      return active();
    },
    dispose() {
      stopPreparation?.();
      selected = [];
      covers = [];
      preview = undefined;
      sync();
      detach();
      scene.onBeforeRenderObservable.remove(frame);
      engine.onResizeObservable.remove(resize);
      edge.dispose(camera ?? undefined);
      mask.dispose();
      material.dispose();
      coverMaterial.dispose();
    },
  };
}
export type ObjectOutline = ReturnType<typeof createObjectOutline>;
