import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import type { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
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
    const loading = Promise.resolve(sourceFor(url)).then((source) =>
      SceneLoader.LoadAssetContainerAsync("", source, scene, undefined, ".glb"),
    );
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
