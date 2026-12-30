import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import { placementTriangleIndices } from "./structural-batches";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { disablePrePassOnTarget } from "./prepass-target";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Color4 } from "@babylonjs/core/Maths/math.color";

const vertexWGSL = /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`;
const fragmentWGSL = /* wgsl */ `
uniform selected: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  fragmentOutputs.color = vec4f(uniforms.selected, uniforms.selected, uniforms.selected, 1.0);
}`;
const vertexSource = `precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
void main() { gl_Position = worldViewProjection * vec4(position, 1.0); }`;
const fragmentSource = `precision highp float;
uniform float selected;
void main() { gl_FragColor = vec4(selected, selected, selected, 1.0); }`;
ShaderStore.ShadersStore.siderealSelectionEdgeFragmentShader = `precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D selectionMask;
uniform vec2 texel;
void main() {
  vec4 sceneColor = texture2D(textureSampler, vUV);
  float center = texture2D(selectionMask, vUV).r;
  float nearby = center;
  // A circular three-pixel dilation, minus the union mask itself. No normal
  // expansion, material seams or main-scene stencil dependency.
  for (int x = -3; x <= 3; x++) {
    for (int y = -3; y <= 3; y++) {
      if (x*x + y*y <= 10) nearby = max(nearby,
        texture2D(selectionMask, vUV + vec2(float(x), float(y))*texel).r);
    }
  }
  float edge = clamp(nearby - center, 0.0, 1.0);
  gl_FragColor = vec4(mix(sceneColor.rgb, vec3(0.494, 0.937, 1.0), edge), sceneColor.a);
}`;
ShaderStore.ShadersStoreWGSL.siderealSelectionEdgeFragmentShader = /* wgsl */ `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
var selectionMaskSampler: sampler;
var selectionMask: texture_2d<f32>;
uniform texel: vec2f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let sceneColor = textureSample(textureSampler, textureSamplerSampler, fragmentInputs.vUV);
  let centerValue = textureSample(selectionMask, selectionMaskSampler, fragmentInputs.vUV).r;
  var nearby: f32 = centerValue;
  for (var x: i32 = -3; x <= 3; x++) {
    for (var y: i32 = -3; y <= 3; y++) {
      if (x * x + y * y <= 10) { nearby = max(nearby, textureSample(selectionMask, selectionMaskSampler, fragmentInputs.vUV + vec2f(f32(x), f32(y)) * uniforms.texel).r); }
    }
  }
  let edge = clamp(nearby - centerValue, 0.0, 1.0);
  fragmentOutputs.color = vec4f(mix(sceneColor.rgb, vec3f(0.494, 0.937, 1.0), edge), sceneColor.a);
}`;

/** One cached union mask; no selection render passes while inactive. */
export function createSelectionSilhouette(
  scene: Scene,
  meshes: AbstractMesh[],
  placementId: string,
) {
  const engine = scene.getEngine();
  const size = () => ({
    width: engine.getRenderWidth(),
    height: engine.getRenderHeight(),
  });
  const mask = disablePrePassOnTarget(
    new RenderTargetTexture(
      "object-selection-mask",
      size(),
      scene,
      false,
      true,
      undefined,
      false,
      Texture.NEAREST_SAMPLINGMODE,
    ),
  );
  mask.clearColor = new Color4(0, 0, 0, 1);
  mask.renderParticles = false;
  // Each selected instance needs its own black/white mask state. Offscreen
  // geometry-sharing proxies avoid per-instance material overrides on a shared
  // source and keep the authored material untouched.
  const proxies: { source: InstancedMesh; mesh: Mesh }[] = [];
  const maskMeshes = meshes.map((source) => {
    if (!(source instanceof InstancedMesh)) return source;
    const mesh = new Mesh("selection-instance-mask", scene);
    source.sourceMesh.geometry?.applyToMesh(mesh);
    mesh.parent = source;
    mesh.layerMask = 0;
    mesh.isPickable = false;
    mesh.metadata = { role: "proxy", partId: source.metadata?.partId };
    proxies.push({ source, mesh });
    return mesh;
  });
  const batchProxies: { source: Mesh; mesh: Mesh }[] = [];
  for (const source of meshes) {
    if (
      !(source instanceof Mesh) ||
      !source.metadata?.trianglePlacements ||
      source.metadata?.partId
    )
      continue;
    const mesh = new Mesh("selection-placement-mask", scene);
    source.geometry?.applyToMesh(mesh);
    mesh.makeGeometryUnique();
    mesh.parent = source;
    mesh.layerMask = 0;
    mesh.isPickable = false;
    mesh.renderingGroupId = source.renderingGroupId;
    mesh.metadata = { role: "proxy" };
    batchProxies.push({ source, mesh });
    maskMeshes.push(mesh);
  }
  mask.renderList = maskMeshes;
  const allProxies = [...proxies, ...batchProxies];
  const syncInstances = scene.onBeforeRenderObservable.add(() => {
    for (const { source, mesh } of allProxies) {
      mesh.isVisible = !source.isDisposed() && source.isVisible;
      mesh.visibility = source.visibility;
    }
  });
  mask.activeCamera = scene.activeCamera;
  const materials = [0, 1].map((selected) => {
    const native = useNativeShaders(scene);
    const material = new ShaderMaterial(
      `selection-mask-${selected}`,
      scene,
      native
        ? { vertexSource: vertexWGSL, fragmentSource: fragmentWGSL }
        : { vertexSource, fragmentSource },
      {
        shaderLanguage: native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
        attributes: ["position"],
        uniforms: ["worldViewProjection", "selected"],
      },
    );
    material.setFloat("selected", selected);
    material.backFaceCulling = false;
    return material;
  });
  const camera = scene.activeCamera;
  let selected: string | undefined,
    attached = false,
    maskRendered = false;
  // Overrides are confined to this render pass. Visible fading walls still
  // block the mask; disabled cutaway meshes disappear normally. Never include
  // the invisible shadow proxies, which intentionally survive roof cutaway.
  const edge = new PostProcess(
    "object-selection-silhouette",
    "siderealSelectionEdge",
    {
      uniforms: ["texel"],
      samplers: ["selectionMask"],
      samplingMode: Texture.NEAREST_SAMPLINGMODE,
      engine,
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
    },
  );
  edge.onApply = (effect) => {
    effect.setTexture("selectionMask", mask);
    effect.setFloat2(
      "texel",
      1 / mask.getSize().width,
      1 / mask.getSize().height,
    );
  };
  const resize = engine.onResizeObservable.add(() => {
    mask.resize(size());
    maskRendered = false;
  });
  mask.onAfterRenderObservable.add(() => {
    maskRendered = true;
  });
  function select(id?: string) {
    selected = id;
    for (const { source, mesh } of batchProxies) {
      const indices = id ? placementTriangleIndices(source, id) : [];
      mesh.setEnabled(indices.length > 0);
      if (indices.length) mesh.setIndices(indices);
      mesh.metadata.partId = id;
    }
    for (const mesh of maskMeshes)
      mask.setMaterialForRendering(
        mesh,
        id ? materials[mesh.metadata?.partId === id ? 1 : 0] : undefined,
      );
    if (id) {
      if (!scene.customRenderTargets.includes(mask))
        scene.customRenderTargets.push(mask);
    } else {
      camera?.detachPostProcess(edge);
      attached = false;
      const index = scene.customRenderTargets.indexOf(mask);
      if (index >= 0) scene.customRenderTargets.splice(index, 1);
    }
  }
  // Compiling a new postprocess while it is already attached can blank the
  // camera for a frame. Warm both effects first, then attach on a frame boundary.
  const ready = scene.onBeforeRenderObservable.add(() => {
    if (!selected || attached || !camera || !maskRendered || !edge.isReady())
      return;
    const sample = maskMeshes.find(
      (mesh) => mesh.metadata?.partId === selected,
    );
    if (!sample || !materials.every((material) => material.isReady(sample)))
      return;
    camera.attachPostProcess(edge);
    attached = true;
  });
  select(placementId);
  return {
    select,
    dispose() {
      select(undefined);
      scene.onBeforeRenderObservable.remove(ready);
      scene.onBeforeRenderObservable.remove(syncInstances);
      engine.onResizeObservable.remove(resize);
      edge.dispose(camera ?? undefined);
      const index = scene.customRenderTargets.indexOf(mask);
      if (index >= 0) scene.customRenderTargets.splice(index, 1);
      for (const mesh of maskMeshes) mask.setMaterialForRendering(mesh);
      mask.dispose();
      for (const { mesh } of [...proxies, ...batchProxies])
        mesh.dispose(false, false);
      for (const material of materials) material.dispose();
    },
  };
}
