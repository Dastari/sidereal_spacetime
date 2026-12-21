import { StellarConvection } from "./stellar-convection";
import { stellarEruptionState } from "./stellar-eruption";
import { assetSha256 } from "../asset-digest";
import { createReviewedUploadLifetime } from "./reviewed-native/upload-lifetime";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { REVIEWED_YELLOW_STAR } from "./reviewed-star-catalog";
import { createStellarCorona } from "./stellar-corona";
import { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import "../gltf2-loader";

export const YELLOW_STAR_ASSET = REVIEWED_YELLOW_STAR.url;
/** The existing primary light remains the sole system sun and obeys scene/F3 lighting.
 * Coordinates supplied here are already camera-relative renderer coordinates. */
export function orientStellarLight(
  light: DirectionalLight,
  star: Vector3,
  target: Vector3,
) {
  const direction = target.subtract(star);
  if (direction.lengthSquared() > 1e-8)
    light.direction.copyFrom(direction.normalize());
  light.diffuse.copyFromFloats(1, 0.87, 0.61);
}
export async function createYellowStarRuntime(
  scene: Scene,
  options: {
    bodyId: string;
    radius: number;
    signal: AbortSignal;
    url?: string;
  },
) {
  const root = new TransformNode(`yellow-star:${options.bodyId}`, scene);
  root.metadata = {
    role: "environment",
    bodyId: options.bodyId,
    celestialKind: "star",
  };
  root.setEnabled(false);
  let container:
    Awaited<ReturnType<typeof SceneLoader.LoadAssetContainerAsync>> | undefined;
  let disposed = false;
  const lifetime = createReviewedUploadLifetime();
  let corona: ReturnType<typeof createStellarCorona> | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    options.signal.removeEventListener("abort", dispose);
    scene.onDisposeObservable.remove(onDispose);
    lifetime.dispose();
    corona?.dispose();
    container?.dispose();
    root.dispose();
  };
  const onDispose = scene.onDisposeObservable.add(dispose);
  options.signal.addEventListener("abort", dispose, { once: true });
  try {
    if (options.signal.aborted) throw new Error("Star load cancelled");
    const loading = (async () => {
      const response = await fetch(options.url ?? YELLOW_STAR_ASSET, {
        signal: options.signal,
      });
      if (!response.ok) throw new Error(`Star asset HTTP ${response.status}`);
      if (Number(response.headers.get("content-length") ?? 0) > 8 * 1024 * 1024)
        throw new Error("Star asset exceeds byte budget");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > 8 * 1024 * 1024)
        throw new Error("Star asset exceeds byte budget");
      if ((await assetSha256(bytes)) !== REVIEWED_YELLOW_STAR.sha256)
        throw new Error("Star asset hash mismatch");
      lifetime.check();
      const asset = await SceneLoader.LoadAssetContainerAsync(
        "",
        bytes,
        scene,
        undefined,
        ".glb",
      );
      if (disposed) asset.dispose();
      return asset;
    })();
    container = await lifetime.wait(loading);
    if (disposed || options.signal.aborted || scene.isDisposed) {
      container.dispose();
      throw new Error("Star load cancelled");
    }
    container.addAllToScene();
    for (const node of container.rootNodes) node.parent = root;
    root.scaling.setAll(options.radius);
    // The star's calibrated highlight response is shared by its native materials,
    // independent of the planet preview's scene settings. PBR channels stay intact.
    const processing = new ImageProcessingConfiguration();
    processing.toneMappingEnabled = true;
    processing.toneMappingType = 1;
    processing.exposure = 0.75;
    for (const material of container.materials)
      if (material instanceof PBRMaterial)
        material.imageProcessingConfiguration = processing;
    const convection: StellarConvection[] = [];
    for (const material of container.materials) {
      if (
        material instanceof PBRMaterial &&
        material.metadata?.gltf?.extras?.stellarSurface === true
      )
        convection.push(new StellarConvection(material, true));
    }
    let suppressedNativeEffects = 0;
    let activeFlares = 0;
    for (const node of [...container.transformNodes, ...container.meshes]) {
      const own = node.metadata?.gltf?.extras ?? {};
      let extra = own;
      for (
        let parent = node.parent;
        !extra.partId && parent;
        parent = parent.parent
      )
        extra = parent.metadata?.gltf?.extras ?? extra;
      const legacyEffect =
        Number.isFinite(extra.flarePhase) ||
        (typeof extra.partId === "string" &&
          extra.partId.startsWith("ejecta-"));
      // Preserve the native source and placement identity, but retire the
      // persistent whisker/cube VFX in favour of rare corona-rooted eruptions.
      if (legacyEffect) {
        node.setEnabled(false);
        suppressedNativeEffects++;
      }
      node.metadata = {
        ...node.metadata,
        role: legacyEffect ? "effect" : "environment",
        stellarLegacyEffect: legacyEffect,
        bodyId: options.bodyId,
        celestialKind: "star",
        stellarFlare: Number.isFinite(extra.flarePhase),
        partId: `${options.bodyId}:${extra.partId ?? "photosphere"}`,
      };
      if (node instanceof Mesh && node.getTotalIndices()) {
        node.metadata.trianglePlacementRanges = [
          {
            firstTriangle: 0,
            triangleCount: node.getTotalIndices() / 3,
            partId: node.metadata.partId,
          },
        ];
        node.isPickable = false;
        if (extra.stellarSurface === "hexagonal-convection-v1") {
          // Vertex displacement reaches at most .047 native radii. Expand
          // CPU culling bounds once; the GPU never writes geometry back.
          const bounds = node.getBoundingInfo(),
            padding = new Vector3(0.05, 0.05, 0.05);
          bounds.reConstruct(
            bounds.boundingBox.minimum.subtract(padding),
            bounds.boundingBox.maximum.add(padding),
          );
        }
        if (node.material && !legacyEffect) {
          await lifetime.wait(node.material.forceCompilationAsync(node));
          enqueueWebGPUPipelinePrewarm(scene, node, "planet-arrival");
        }
        if (disposed || options.signal.aborted)
          throw new Error("Star load cancelled");
      }
    }
    corona = createStellarCorona(scene, options.bodyId);
    corona.mesh.parent = root;
    await lifetime.wait(corona.material.forceCompilationAsync(corona.mesh));
    enqueueWebGPUPipelinePrewarm(scene, corona.mesh, "planet-arrival");
    if (disposed || options.signal.aborted)
      throw new Error("Star load cancelled");
    return {
      root,
      meshes: container.meshes,
      flareCount: 1,
      ejectaCount: 0,
      suppressedNativeEffects,
      get activeFlares() {
        return activeFlares;
      },
      convectionMaterials: convection.length,
      update(time: number) {
        if (!disposed) {
          corona?.update(time);
          for (const effect of convection) effect.time = time;
          activeFlares = stellarEruptionState(time).strength > 0 ? 1 : 0;
        }
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
