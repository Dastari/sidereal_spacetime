import type { Scene } from "@babylonjs/core/scene";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent";
import { skyVertex } from "../environment/shaders";
import { createDistantStarfield } from "../environment/starfield";
import { setMeshRole } from "../mesh-roles";
import { moldedImageProcessing } from "../molded-plastic";

// The spiral and the dust lanes are anchored to world directions. Fade the edges
// of each tangent projection before it can stretch into the opposite hemisphere.
const nebulaFragment = /* glsl */ `
precision highp float;
varying vec3 vLocal;
uniform sampler2D orion;
vec3 plate(vec3 d, vec3 axis, vec2 offset, vec2 scale) {
  vec3 right = normalize(cross(axis, vec3(0.,1.,0.)));
  vec3 up = cross(right, axis);
  float depth = dot(d, axis);
  vec2 uv = offset + scale * vec2(dot(d, right), dot(d, up)) / max(depth, .1);
  vec2 edge = smoothstep(vec2(0.), vec2(.12), min(uv, 1.-uv));
  return vec3(clamp(uv, vec2(.001), vec2(.999)), edge.x * edge.y * smoothstep(.1,.4,depth));
}
void main() {
  vec3 d = normalize(vLocal);
  vec3 spiral = plate(d, normalize(vec3(.816,-.5,.289)), vec2(.60,.45), vec2(-.67,-1.005));
  vec3 dust = plate(d, normalize(vec3(-.78,-.46,.42)), vec2(.43,.56), vec2(.53,-.795));
  vec3 haze = plate(d, normalize(vec3(.864,-.46,-.25)), vec2(.84,.68), vec2(-.52,.78));
  vec3 a = texture2D(orion, spiral.xy).rgb * spiral.z;
  vec3 b = texture2D(orion, dust.xy).rgb * dust.z;
  vec3 c = texture2D(orion, haze.xy).rgb * haze.z * smoothstep(.25,.58,haze.x);
  vec3 color = vec3(.009,.014,.055) + a*vec3(1.12,.96,1.26) + b*vec3(1.48,.48,1.15);
  color += c*vec3(.80,.36,.74);
  #ifdef ORBITAL_HDR
    color = pow(color,vec3(2.2));
  #endif
  gl_FragColor = vec4(color,1.);
}
`;

/** Local kit review only. The existing scene lights still illuminate the hull. */
export function createOrbitalLighting(scene: Scene): { dispose(): void } {
  const camera = scene.activeCamera;
  if (!camera)
    throw new Error("Orbital lighting requires an active preview camera.");
  const previousClear = scene.autoClear;
  const processing = scene.imageProcessingConfiguration;
  const previousPost = processing.applyByPostProcess;
  const grading = moldedImageProcessing(scene);
  const previousGradingPost = grading.applyByPostProcess;
  const caps = scene.getEngine().getCaps();
  // A single screen-space pass extracts hot signals from the rendered image.
  // No duplicate hull draw or per-draft mesh list. Keep native AA on LDR-only devices.
  const pipeline =
    caps.textureHalfFloatRender && caps.textureHalfFloatLinearFiltering
      ? new DefaultRenderingPipeline(
          "orbital-bloom",
          true,
          scene,
          [camera],
          false,
        )
      : undefined;
  if (pipeline) {
    pipeline.bloomScale = 0.25;
    pipeline.bloomKernel = 54;
    pipeline.bloomThreshold = 1.1;
    pipeline.bloomWeight = 0.36;
    pipeline.bloomEnabled = true;
    pipeline.fxaaEnabled = true;
    pipeline.prepare();
    // The kit has its own KHR Neutral grade. Move that transform to the
    // HDR output so the hull is graded once, after extracting linear highlights.
    pipeline.imageProcessing.imageProcessingConfiguration = grading;
  }

  const sky = setMeshRole(
    CreateSphere(
      "orbital-nebula",
      {
        diameter: 1200,
        segments: 16,
        sideOrientation: Mesh.BACKSIDE,
      },
      scene,
    ),
    "environment",
  );
  const orion = new Texture(
    "/assets/environment/orion-veil-v1.png",
    scene,
    false,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  orion.wrapU = orion.wrapV = Texture.CLAMP_ADDRESSMODE;
  const material = new ShaderMaterial(
    "orbital-nebula-material",
    scene,
    {
      vertexSource: skyVertex,
      fragmentSource: nebulaFragment,
    },
    {
      attributes: ["position"],
      uniforms: ["world", "viewProjection"],
      samplers: ["orion"],
      defines: processing.applyByPostProcess ? ["#define ORBITAL_HDR"] : [],
    },
  );
  material.setTexture("orion", orion);
  material.disableDepthWrite = true;
  sky.material = material;
  sky.isPickable = false;
  sky.alwaysSelectAsActiveMesh = true;
  sky.infiniteDistance = true;
  const stars = createDistantStarfield(scene);
  stars.mesh.infiniteDistance = true;

  let disposed = false;
  const observer = scene.onDisposeObservable.addOnce(dispose);
  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.onDisposeObservable.remove(observer);
    stars.dispose();
    sky.dispose();
    material.dispose();
    orion.dispose();
    if (pipeline) {
      pipeline.dispose();
      grading.applyByPostProcess = previousGradingPost;
      processing.applyByPostProcess = previousPost;
      scene.autoClear = previousClear;
    }
  }
  return { dispose };
}
