import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "../environment/shaders-wgsl";
import type { Scene } from "@babylonjs/core/scene";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent";
import { skyVertex, orbitalSkyFragment } from "../environment/shaders";
import { createDistantStarfield } from "../environment/starfield";
import { setMeshRole } from "../mesh-roles";
import { moldedImageProcessing } from "../molded-plastic";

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
    "/assets/environment/orion-veil-v1.webp",
    scene,
    false,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  orion.wrapU = orion.wrapV = Texture.CLAMP_ADDRESSMODE;
  const material = new ShaderMaterial(
    "orbital-nebula-material",
    scene,
    useNativeShaders(scene)
      ? {
          vertexSource: wgsl.skyVertex,
          fragmentSource: wgsl.orbitalSkyFragment,
        }
      : {
          vertexSource: skyVertex,
          fragmentSource: orbitalSkyFragment,
        },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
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
