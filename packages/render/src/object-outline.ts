/** A single silhouette shared by selected objects and all parts of a moving
 * furnishing. The mask has its own colour target, independent of the scene's
 * WebGPU pre-pass attachments. No extra passes while inactive. */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Shaders/ShadersInclude/bonesDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/bonesVertex";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Color4 } from "@babylonjs/core/Maths/math.color";

// People are drawn with a skeleton, and their outline follows it.
const vertexSource = `precision highp float;
attribute vec3 position;
#include<bonesDeclaration>
uniform mat4 world;
uniform mat4 viewProjection;
void main() {
  mat4 finalWorld = world;
#include<bonesVertex>
  gl_Position = viewProjection * finalWorld * vec4(position, 1.0);
}`;
const fragmentSource = `precision highp float;
void main() { gl_FragColor = vec4(1.0); }`;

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

export function createObjectOutline(scene: Scene) {
  const engine = scene.getEngine();
  const size = () => ({
    width: Math.max(1, engine.getRenderWidth()),
    height: Math.max(1, engine.getRenderHeight()),
  });
  const mask = new RenderTargetTexture(
    "object-outline-mask",
    size(),
    scene,
    false,
    true,
    undefined,
    false,
    Texture.BILINEAR_SAMPLINGMODE,
  );
  mask.clearColor = new Color4(0, 0, 0, 1);
  mask.renderParticles = false;
  mask.renderSprites = false;
  mask.renderList = [];
  const material = new ShaderMaterial(
    "object-outline-selected",
    scene,
    { vertexSource, fragmentSource },
    { attributes: ["position"], uniforms: ["world", "viewProjection"] },
  );
  material.backFaceCulling = false;
  let selected: readonly Mesh[] = [];
  let preview: readonly Mesh[] | undefined;
  let meshes: readonly Mesh[] = [];
  let valid = true;
  const edge = new PostProcess(
    "object-outline",
    "siderealObjectOutline",
    ["texel", "edgeColor"],
    ["outlineMask"],
    1,
    null,
    Texture.NEAREST_SAMPLINGMODE,
    engine,
  );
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
    mask.resize(size());
    maskRendered = false;
  });
  const active = () => meshes.length > 0;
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
    if (!active()) return;
    if (scene.activeCamera !== camera) {
      if (attached) camera?.detachPostProcess(edge);
      attached = false;
      camera = scene.activeCamera;
    }
    mask.activeCamera = camera;
    if (attached || !camera || !maskRendered || !edge.isReady()) return;
    if (!meshes.every((mesh) => material.isReady(mesh))) return;
    camera.attachPostProcess(edge);
    attached = true;
  });
  function sync() {
    for (const mesh of meshes) mask.setMaterialForRendering(mesh);
    meshes = preview ?? selected;
    mask.renderList = [...meshes];
    if (!active()) return detach();
    for (const mesh of meshes) mask.setMaterialForRendering(mesh, material);
    if (!scene.customRenderTargets.includes(mask))
      scene.customRenderTargets.push(mask);
  }
  return {
    /** One mesh, or all the meshes of one thing. */
    select(mesh?: Mesh | readonly Mesh[]) {
      const next = !mesh ? [] : mesh instanceof Mesh ? [mesh] : mesh;
      if (
        next.length === selected.length &&
        next.every((part, i) => part === selected[i])
      )
        return;
      selected = next;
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
      selected = [];
      preview = undefined;
      sync();
      detach();
      scene.onBeforeRenderObservable.remove(frame);
      engine.onResizeObservable.remove(resize);
      edge.dispose(camera ?? undefined);
      mask.dispose();
      material.dispose();
    },
  };
}
export type ObjectOutline = ReturnType<typeof createObjectOutline>;
