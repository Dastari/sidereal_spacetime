import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import type { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { SerializationHelper } from "@babylonjs/core/Misc/decorators.serialization";
import { setupCrewMaterials } from "./crew-material-setup";
import "@babylonjs/loaders/glTF";

// A GPU buffer belongs to its engine. Retain only the common body GLB
// (mesh data and embedded textures) across the stage and world engines.
let bodyBytes: Promise<Uint8Array> | undefined;
function sourceFor(url: string): string | Promise<Uint8Array> {
  if (
    url !== crewStudyUrl(CREW_STUDY.body.file) ||
    typeof window === "undefined"
  )
    return url;
  return (bodyBytes ??= fetch(url)
    .then(async (response) => {
      if (!response.ok) throw new Error("Crew model unavailable");
      return new Uint8Array(await response.arrayBuffer());
    })
    .catch((error) => {
      bodyBytes = undefined;
      throw error;
    }));
}
const caches = new WeakMap<Scene, Map<string, Promise<AssetContainer>>>();

/**
 * The pinned body uses only KHR_materials_clearcoat. Copy its factors and
 * independent texture transforms, leaving the other plugins as constructed
 * for this scene. Babylon's general clone serializes, parses and copies every
 * plugin, including those that have no authored state on the body.
 */
function cloneBodyMaterial(
  this: PBRMaterial,
  name: string,
  cloneTexturesOnlyOnce = true,
) {
  const copy = new PBRMaterial(name, this.getScene());
  setupCrewMaterials([copy], () => {
    SerializationHelper.Clone(() => copy, this, { cloneTexturesOnlyOnce });
    copy.id = copy.name = name;
    this.stencil.copyTo(copy.stencil);
    this.clearCoat.copyTo(copy.clearCoat);
  });
  return copy;
}

/**
 * One parsed GLB per scene and URL, never added to the scene itself: callers instantiate copies.
 * Every crew body (the local character and each visible crewmate) clones its meshes from this
 * source, so the vertex and index buffers are uploaded once. Released with the scene.
 */
export function sharedCrewContainer(
  scene: Scene,
  url: string,
): Promise<AssetContainer> {
  let cache = caches.get(scene);
  if (!cache) {
    const owned = new Map<string, Promise<AssetContainer>>();
    cache = owned;
    caches.set(scene, owned);
    scene.onDisposeObservable.addOnce(() => {
      for (const pending of owned.values())
        pending.then((c) => c.dispose()).catch(() => undefined);
      owned.clear();
    });
  }
  let pending = cache.get(url);
  if (!pending) {
    const loading = Promise.resolve(sourceFor(url)).then(async (source) => {
      const container = await SceneLoader.LoadAssetContainerAsync(
        "",
        source,
        scene,
        undefined,
        ".glb",
      );
      // Only specialize the private templates. Keep Babylon's per-instance
      // material map: cloneMaterials=false would add the originals to the scene.
      if (url === crewStudyUrl(CREW_STUDY.body.file))
        for (const material of container.materials)
          if (material instanceof PBRMaterial)
            material.clone = cloneBodyMaterial;
      return container;
    });
    pending = loading;
    cache.set(url, loading);
    // A failed load may be retried by the next caller.
    loading.catch(() => {
      if (cache.get(url) === loading) cache.delete(url);
      if (url === crewStudyUrl(CREW_STUDY.body.file)) bodyBytes = undefined;
    });
  }
  return pending;
}

/** The parts of an asset container a crew body uses, whether owned or instantiated. */
export interface CrewBodyAssets {
  meshes: AbstractMesh[];
  materials: Material[];
  transformNodes: TransformNode[];
  rootNodes: TransformNode[];
  animationGroups: AnimationGroup[];
  skeletons: Skeleton[];
  dispose(): void;
}

function canFastCloneCrew(source: AssetContainer): boolean {
  for (const m of source.meshes) {
    if (
      !(m instanceof Mesh) ||
      m.isAnInstance ||
      m.morphTargetManager ||
      m.thinInstanceCount > 0 ||
      m.material instanceof MultiMaterial ||
      (m as unknown as { _ranges?: Record<string, unknown> })._ranges
    )
      return false;
  }
  return true;
}

function fastInstantiateCrew(
  scene: Scene,
  source: AssetContainer,
): CrewBodyAssets {
  const nodeMap = new Map<number, TransformNode>();
  const matMap = new Map<Material, Material>();
  const rootNodes: TransformNode[] = [];
  const meshes: AbstractMesh[] = [];
  const transformNodes: TransformNode[] = [];
  const materials: Material[] = [];
  const skeletons: Skeleton[] = [];
  const animationGroups: AnimationGroup[] = [];

  // Order parents before children across both transformNodes and meshes.
  const ordered: TransformNode[] = [];
  const seen = new Set<number>();
  const visit = (node: TransformNode) => {
    if (seen.has(node.uniqueId)) return;
    if (node.parent && node.parent instanceof TransformNode) {
      visit(node.parent);
    }
    seen.add(node.uniqueId);
    ordered.push(node);
  };
  for (const tn of source.transformNodes) visit(tn);
  for (const m of source.meshes) visit(m);

  const prevBlock = scene.blockfreeActiveMeshesAndRenderingGroups;
  scene.blockfreeActiveMeshesAndRenderingGroups = true;
  try {
    for (const src of ordered) {
      const parent =
        src.parent && nodeMap.get(src.parent.uniqueId)
          ? nodeMap.get(src.parent.uniqueId)!
          : null;
      let copy: TransformNode;
      if (src instanceof Mesh) {
        const mesh = new Mesh(src.name, scene, parent);
        if (src.geometry) {
          src.geometry.applyToMesh(mesh);
        }
        mesh.isVisible = src.isVisible;
        mesh.visibility = src.visibility;
        mesh.sideOrientation = src.sideOrientation;
        mesh.overrideMaterialSideOrientation =
          src.overrideMaterialSideOrientation;
        mesh.hasVertexAlpha = src.hasVertexAlpha;
        mesh.isPickable = src.isPickable;
        mesh.billboardMode = src.billboardMode;
        mesh.layerMask = src.layerMask;
        mesh.renderingGroupId = src.renderingGroupId;
        mesh.receiveShadows = src.receiveShadows;
        mesh.checkCollisions = src.checkCollisions;
        if (src.material) {
          let mat = matMap.get(src.material);
          if (!mat) {
            mat = src.material.clone(src.material.name) ?? src.material;
            matMap.set(src.material, mat);
            materials.push(mat);
          }
          mesh.material = mat;
        }
        meshes.push(mesh);
        copy = mesh;
      } else {
        const tn = new TransformNode(src.name, scene);
        if (parent) tn.parent = parent;
        transformNodes.push(tn);
        copy = tn;
      }
      copy.position.copyFrom(src.position);
      if (src.rotationQuaternion) {
        copy.rotationQuaternion = src.rotationQuaternion.clone();
      } else {
        copy.rotation.copyFrom(src.rotation);
      }
      copy.scaling.copyFrom(src.scaling);
      if (src.metadata !== undefined && src.metadata !== null) {
        copy.metadata =
          typeof src.metadata === "object" ? { ...src.metadata } : src.metadata;
      }
      if (!src.isEnabled(false)) copy.setEnabled(false);
      nodeMap.set(src.uniqueId, copy);
      if (!parent) rootNodes.push(copy);
    }

    for (const s of source.skeletons) {
      const cloned = s.clone(s.name);
      for (const bone of cloned.bones) {
        const linked = (
          bone as unknown as { _linkedTransformNode?: TransformNode | null }
        )._linkedTransformNode;
        if (linked) {
          const mapped = nodeMap.get(linked.uniqueId);
          if (mapped) {
            (
              bone as unknown as { _linkedTransformNode?: TransformNode | null }
            )._linkedTransformNode = mapped;
          }
        }
      }
      for (const srcMesh of source.meshes) {
        if (srcMesh.skeleton === s) {
          const copied = nodeMap.get(srcMesh.uniqueId);
          if (copied instanceof Mesh) copied.skeleton = cloned;
        }
      }
      skeletons.push(cloned);
    }

    for (const g of source.animationGroups) {
      const cloned = g.clone(g.name, (target: { uniqueId?: number }) => {
        if (target && typeof target.uniqueId === "number") {
          return nodeMap.get(target.uniqueId) ?? target;
        }
        return target;
      });
      animationGroups.push(cloned);
    }
  } finally {
    scene.blockfreeActiveMeshesAndRenderingGroups = prevBlock;
  }

  const shared = new Set(source.textures);
  const clonedTextures = new Set(
    materials
      .flatMap((m) => m.getActiveTextures())
      .filter((t) => !shared.has(t)),
  );

  return {
    meshes,
    materials,
    transformNodes,
    rootNodes,
    animationGroups,
    skeletons,
    dispose() {
      for (const g of animationGroups) g.dispose();
      for (const s of skeletons) s.dispose();
      for (const m of meshes) if (!m.isDisposed()) m.dispose(true, false);
      for (const tn of transformNodes) if (!tn.isDisposed()) tn.dispose(true);
      for (const material of materials) material.dispose(false, false);
      for (const texture of clonedTextures) texture.dispose();
    },
  };
}

/**
 * Instantiate a shared crew body: meshes are clones that share the source geometry, skeletons and
 * animation groups are per body, and materials are cloned (appearance tints each body's slots).
 * Node names are kept, so name-based lookups (bones, sockets, `crew.face`) work unchanged.
 */
export async function instantiateSharedCrewBody(
  scene: Scene,
  url: string,
): Promise<CrewBodyAssets> {
  const source = await sharedCrewContainer(scene, url);
  if (canFastCloneCrew(source)) {
    return fastInstantiateCrew(scene, source);
  }
  const entries = source.instantiateModelsToScene((name) => name, true, {
    doNotInstantiate: true,
  });
  const rootNodes = entries.rootNodes as TransformNode[];
  const nodes = rootNodes.flatMap((root) => [
    root,
    ...root.getDescendants(false),
  ]);
  const meshes = nodes.filter(
    (n): n is AbstractMesh => n instanceof AbstractMesh,
  );
  const transformNodes = nodes.filter(
    (n): n is TransformNode =>
      n instanceof TransformNode && !(n instanceof AbstractMesh),
  );
  const materials = [
    ...new Set(
      meshes.flatMap((m) =>
        m.material instanceof MultiMaterial
          ? [m.material, ...m.material.subMaterials]
          : [m.material],
      ),
    ),
  ].filter((m): m is Material => !!m);
  // Record ownership at clone time. Outfit changes can later bind a shared
  // studio reflection used by every hull and crew member in this scene.
  const shared = new Set(source.textures);
  const clonedTextures = new Set(
    materials
      .flatMap((m) => m.getActiveTextures())
      .filter((t) => !shared.has(t)),
  );
  return {
    meshes,
    materials,
    transformNodes,
    rootNodes,
    animationGroups: entries.animationGroups,
    skeletons: entries.skeletons,
    dispose() {
      entries.dispose();
      for (const material of materials) material.dispose(false, false);
      for (const texture of clonedTextures) texture.dispose();
    },
  };
}
