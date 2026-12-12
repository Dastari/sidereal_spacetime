import { createHullPaintBinding } from "./hull-paint";
import { canInstancePlacement } from "./placement-instance";
import { assetSha256, mapWithConcurrency } from "./asset-digest";
import { categoryMeshRole, setMeshRole, type MeshRole } from "./mesh-roles";
import { updateHullDecals } from "./hull-decals";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { PartAsset, PartPlacement } from "@sidereal/content/assembly";
import { createEquipmentLighting } from "./equipment-lighting";
import { batchStaticMaterials } from "./static-material-batches";
import { nativeMeshInGroup } from "./native-mesh-group";

type PrototypeLibrary = {
  sha256: string;
  meshes: Mesh[];
  groups: Map<string, Mesh[]>;
};
const sceneLibraries = new WeakMap<
  Scene,
  Map<string, { sha256: string; ready: Promise<PrototypeLibrary> }>
>();
const NATIVE_LIBRARY_FETCH_CONCURRENCY = 4;

async function fetchVerifiedNativeLibraryBytes(
  url: string,
  sha256: string,
): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Native visual unavailable: " + url);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if ((await assetSha256(bytes)) !== sha256)
    throw new Error("Native visual hash mismatch: " + url);
  return bytes;
}

function loadNativeLibraryWithBytes(
  scene: Scene,
  url: string,
  sha256: string,
  role: MeshRole,
  prefetchedBytes?: Uint8Array,
): Promise<PrototypeLibrary> {
  let libraries = sceneLibraries.get(scene);
  if (!libraries) {
    libraries = new Map();
    sceneLibraries.set(scene, libraries);
  }
  let cached = libraries.get(url);
  if (cached && cached.sha256 !== sha256)
    throw new Error("Conflicting visual revisions for shared GLB: " + url);
  if (!cached) {
    const ready = (async () => {
      const bytes =
        prefetchedBytes ?? (await fetchVerifiedNativeLibraryBytes(url, sha256));
      if (scene.isDisposed) throw Error("Native visual load cancelled");
      const imported = await SceneLoader.ImportMeshAsync(
        "",
        "",
        bytes,
        scene,
        undefined,
        ".glb",
      );
      if (scene.isDisposed) {
        for (const mesh of imported.meshes) mesh.dispose(false, true);
        throw Error("Native visual load cancelled");
      }
      for (const mesh of imported.meshes) setMeshRole(mesh, role);
      const meshes = imported.meshes.filter(
        (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
      );
      for (const mesh of meshes) {
        mesh.isVisible = false;
        mesh.isPickable = false;
      }
      return { sha256, meshes, groups: new Map<string, Mesh[]>() };
    })();
    cached = { sha256, ready };
    libraries.set(url, cached);
    void ready.catch(() => {
      if (libraries!.get(url)?.ready === ready) libraries!.delete(url);
    });
  }
  return cached.ready;
}

/** Immutable native source library; Scene owns its meshes, transforms and materials. */
export async function loadNativeLibrary(
  scene: Scene,
  url: string,
  sha256: string,
  role: MeshRole,
): Promise<PrototypeLibrary> {
  return loadNativeLibraryWithBytes(scene, url, sha256, role);
}
/** Load pinned native surfaces. Geometry/materials are shared, placement IDs are not. */
export async function loadEquipmentPrototypes(
  scene: Scene,
  assets: readonly PartAsset[],
) {
  // Snapshot visual pins up front so post-await mutation of asset metadata
  // cannot pair bytes verified against SHA A with SHA B.
  const entries: Array<{
    asset: PartAsset;
    url: string;
    sha256: string;
    nodePrefix?: string;
    designId?: string;
  }> = [];
  const existingLibraries = sceneLibraries.get(scene);
  const uniqueToPrefetch: Array<{ url: string; sha256: string }> = [];
  const seenUrls = new Map<string, string>();
  for (const asset of assets) {
    const visual = asset.visual;
    if (!visual) continue;
    const entry = {
      asset,
      url: visual.url,
      sha256: visual.sha256,
      nodePrefix: visual.nodePrefix,
      designId: visual.designId,
    };
    entries.push(entry);
    const cached = existingLibraries?.get(entry.url);
    if (cached) {
      if (cached.sha256 !== entry.sha256)
        throw new Error(
          "Conflicting visual revisions for shared GLB: " + entry.url,
        );
      continue;
    }
    const prev = seenUrls.get(entry.url);
    if (prev !== undefined) {
      if (prev !== entry.sha256)
        throw new Error(
          "Conflicting visual revisions for shared GLB: " + entry.url,
        );
      continue;
    }
    seenUrls.set(entry.url, entry.sha256);
    uniqueToPrefetch.push({ url: entry.url, sha256: entry.sha256 });
  }
  const prefetched = new Map<string, Uint8Array>();
  if (uniqueToPrefetch.length > 1) {
    const downloaded = await mapWithConcurrency(
      uniqueToPrefetch,
      NATIVE_LIBRARY_FETCH_CONCURRENCY,
      (entry) => fetchVerifiedNativeLibraryBytes(entry.url, entry.sha256),
      {
        cancelled: () => scene.isDisposed,
        cancelError: () => Error("Native visual load cancelled"),
      },
    );
    for (let i = 0; i < uniqueToPrefetch.length; i++) {
      prefetched.set(
        `${uniqueToPrefetch[i].url}\0${uniqueToPrefetch[i].sha256}`,
        downloaded[i],
      );
    }
  }
  const result = new Map<string, Mesh[]>();
  for (const entry of entries) {
    const { asset, url, sha256, nodePrefix, designId } = entry;
    const library = await loadNativeLibraryWithBytes(
      scene,
      url,
      sha256,
      categoryMeshRole(asset.category),
      prefetched.get(`${url}\0${sha256}`),
    );
    const groupKey = JSON.stringify([
      asset.id,
      asset.category,
      nodePrefix,
      designId,
    ]);
    const existing = library.groups.get(groupKey);
    if (existing) {
      result.set(asset.id, existing);
      continue;
    }
    const prefix = nodePrefix;
    let meshes = prefix
      ? library.meshes.filter((m) => nativeMeshInGroup(m.name, prefix))
      : library.meshes;
    if (!meshes.length)
      throw new Error(
        "Empty visual mesh group: " + asset.id + (prefix ? " / " + prefix : ""),
      );
    if (
      asset.category === "cargo" ||
      designId === "shipyard.hull.pilot-section"
    )
      meshes = batchStaticMaterials(
        meshes,
        categoryMeshRole(asset.category),
        false,
      );
    for (const mesh of meshes)
      setMeshRole(mesh, categoryMeshRole(asset.category));
    library.groups.set(groupKey, meshes);
    result.set(asset.id, meshes);
  }
  // Immutable hidden sources belong to the Scene, not an occupied private vessel.
  // Keep every library group available for later accepted decks; Scene.dispose owns cleanup.
  return result;
}
export function equipmentPlacement(
  scene: Scene,
  parent: TransformNode,
  asset: PartAsset,
  placement: PartPlacement,
  sources: Mesh[],
) {
  const node = new TransformNode("placement-" + placement.id, scene);
  node.parent = parent;
  node.metadata = {
    partId: placement.id,
    assetId: asset.id,
    designRevision: asset.visual?.revision,
    role: categoryMeshRole(asset.category),
  };
  node.position.set(
    placement.position[0],
    placement.position[2],
    -placement.position[1],
  );
  node.rotation.y = placement.rotation;
  node.scaling.x = placement.flipped ? -1 : 1;
  const painter = createHullPaintBinding(node, asset, placement.paint);
  const meshes: AbstractMesh[] = sources.map((source) => {
    const name = "GEO-" + placement.id + "--native--" + source.name;
    const instanceable = canInstancePlacement(asset, source);
    // Ship lighting uses the same receiver policy for these pinned opaque kits.
    // Babylon instances inherit this flag from the source.
    if (instanceable) {
      source.receiveShadows = true;
      source.metadata = {
        ...source.metadata,
        role: categoryMeshRole(asset.category),
        materialRole: "opaque",
      };
    }
    const mesh = painter
      ? painter.clone(source, name)
      : instanceable
        ? source.createInstance(name)
        : source.clone(name, node, true)!;
    mesh.parent = node;
    mesh.isVisible = true;
    mesh.isPickable = true;
    mesh.metadata = {
      partId: placement.id,
      assetId: asset.id,
      role: categoryMeshRole(asset.category),
      ...(instanceable ? { materialRole: "opaque" } : {}),
      ...(source.metadata?.prototypeBatch && !instanceable
        ? {
            trianglePlacements: [
              {
                start: 0,
                count: mesh.getTotalIndices() / 3,
                placementId: placement.id,
              },
            ],
          }
        : {}),
    };
    return mesh;
  });
  meshes.push(
    ...updateHullDecals(scene, node, placement.decals, placement.flipped),
  );
  const lighting = createEquipmentLighting(scene, node, asset.lights);
  lighting.setMeshes(meshes);
  const releaseLighting = lighting.dispose.bind(lighting);
  let lightsDisposed = false;
  lighting.dispose = () => {
    if (lightsDisposed) return;
    lightsDisposed = true;
    releaseLighting();
  };
  node.onDisposeObservable.addOnce(() => lighting.dispose());

  return { node, meshes, lighting };
}
/** One placed native part: its node, meshes and local light owner. */
export type InstalledPlacement = ReturnType<typeof equipmentPlacement>;
