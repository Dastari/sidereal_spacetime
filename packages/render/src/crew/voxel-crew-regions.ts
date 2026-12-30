import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { setMeshRole } from "../mesh-roles";

export const CREW_CLOTH_REGIONS = [
  "neck",
  "torso",
  "hips",
  "upperArms",
  "forearms",
  "legs",
  "feet",
] as const;
export type CrewClothRegion = (typeof CREW_CLOTH_REGIONS)[number];
type Region = CrewClothRegion | "unclassified";

export function crewBoneRegion(bone: string): Region {
  if (bone === "neck") return "neck";
  if (/^(spine|chest)$/.test(bone)) return "torso";
  if (bone === "pelvis") return "hips";
  if (/^(shoulder|upper_arm)\./.test(bone)) return "upperArms";
  if (/^forearm\./.test(bone)) return "forearms";
  if (/^(thigh|shin)\./.test(bone)) return "legs";
  if (/^(foot|toe)\./.test(bone)) return "feet";
  return "unclassified";
}

/** Rigid skins only: mixed/missing weights remain base geometry instead of becoming a hole. */
export function partitionCrewTriangles(
  mesh: Mesh,
  clothBlend = false,
): Map<Region, number[]> {
  const indices = mesh.getIndices() ?? [];
  const bones = mesh.skeleton?.bones ?? [];
  const joints = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
  const weights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
  const regionOf = (vertex: number): Region => {
    if (!joints || !weights) return "unclassified";
    for (let component = 0; component < 4; component++)
      if (weights[vertex * 4 + component] > 0.999)
        return crewBoneRegion(
          bones[joints[vertex * 4 + component]]?.name ?? "",
        );
    return "unclassified";
  };
  const out = new Map<Region, number[]>();
  for (let i = 0; i < indices.length; i += 3) {
    const a = regionOf(indices[i]);
    let region =
      a === regionOf(indices[i + 1]) && a === regionOf(indices[i + 2])
        ? a
        : "unclassified";
    // Authored coat panels bend across the waist and upper thighs. Filtering a
    // role's chest/legs must retain the whole panel, including its mixed vertices.
    // This opt-in is for study wearables; base-body coverage keeps rigid semantics.
    if (clothBlend && region === "unclassified" && joints && weights) {
      const regions = new Set<Region>();
      for (const vertex of indices.slice(i, i + 3))
        for (let c = 0; c < 4; c++)
          if (weights[vertex * 4 + c] > 0.0001)
            regions.add(
              crewBoneRegion(bones[joints[vertex * 4 + c]]?.name ?? ""),
            );
      if (regions.size && [...regions].every((r) => r === "torso"))
        region = "torso";
      else if (
        regions.has("hips") &&
        [...regions].every((r) => r === "torso" || r === "hips" || r === "legs")
      )
        region = "hips";
    }
    const bucket = out.get(region) ?? [];
    bucket.push(indices[i], indices[i + 1], indices[i + 2]);
    out.set(region, bucket);
  }
  return out;
}

type Pool = { buckets: Map<Region, number[]>; subsets: Map<number, Geometry> };
const pools = new WeakMap<Geometry, Pool>();
const ALL_REGIONS: readonly Region[] = [...CREW_CLOTH_REGIONS, "unclassified"];
function poolFor(source: Mesh): Pool | undefined {
  if (source.isDisposed()) return undefined;
  const geometry = source.geometry;
  if (!geometry || geometry.isDisposed()) return undefined;
  let pool = pools.get(geometry);
  if (!pool) {
    pool = { buckets: partitionCrewTriangles(source), subsets: new Map() };
    pools.set(geometry, pool);
  }
  return pool;
}

/** Index subsets share immutable native vertex buffers through independent ref-counted wrappers.
 * Up to 256 masks per original primitive; unused subset GPU buffers are released immediately. */
function selectSubset(
  mesh: Mesh,
  source: Mesh,
  regions: ReadonlySet<Region>,
): boolean {
  if (mesh.isDisposed() || source.isDisposed()) return false;
  const original = source.geometry;
  if (!original || original.isDisposed()) return false;
  const pool = poolFor(source);
  if (!pool) return false;
  const selected = [...pool.buckets].filter(([region]) => regions.has(region));
  const names = selected.map(([region]) => region);
  mesh.metadata = { ...source.metadata, crewClothRegions: names };
  if (!selected.length) return false;
  let geometry = original;
  if (selected.length !== pool.buckets.size) {
    const mask = names.reduce(
      (value, region) => value | (1 << ALL_REGIONS.indexOf(region)),
      0,
    );
    const cached = pool.subsets.get(mask);
    if (cached && !cached.isDisposed()) geometry = cached;
    else {
      geometry = new Geometry(
        `${original.id}-coverage-${mask}`,
        source.getScene(),
      );
      for (const kind of original.getVerticesDataKinds()) {
        const buffer = original.getVertexBuffer(kind)!;
        geometry.setVerticesBuffer(
          new VertexBuffer(
            source.getScene().getEngine(),
            buffer.getWrapperBuffer(),
            kind,
            {
              takeBufferOwnership: true,
              useBytes: true,
              stride: buffer.byteStride,
              offset: buffer.byteOffset,
              size: buffer.getSize(),
              type: buffer.type,
              normalized: buffer.normalized,
              updatable: false,
            },
          ),
          source.getTotalVertices(),
        );
      }
      geometry.setIndices(selected.flatMap(([, indices]) => indices));
      pool.subsets.set(mask, geometry);
    }
  }
  const previous = mesh.geometry;
  geometry.applyToMesh(mesh);
  // Babylon keeps a still-valid shorter SubMesh when a subset grows. Draw the entire new union.
  const count = geometry.getTotalIndices();
  if (
    mesh.subMeshes.length !== 1 ||
    mesh.subMeshes[0].indexStart !== 0 ||
    mesh.subMeshes[0].indexCount !== count
  ) {
    mesh.releaseSubMeshes();
    new SubMesh(0, 0, source.getTotalVertices(), 0, count, mesh);
  }
  if (
    previous &&
    previous !== original &&
    previous !== geometry &&
    !previous.meshes.length
  )
    previous.dispose();
  return true;
}

/** Release an unused mask without altering the donor source or another wearer. */
function resetSubset(mesh: Mesh, source: Mesh) {
  if (mesh.isDisposed() || source.isDisposed()) return;
  const original = source.geometry;
  if (!original || original.isDisposed()) return;
  const previous = mesh.geometry;
  original.applyToMesh(mesh);
  if (previous && previous !== original && !previous.meshes.length)
    previous.dispose();
}

/** Study bodies have no built-in suit donor: loaded authored parts own exact base coverage. */
export function createStudyBaseCoverage(meshes: readonly AbstractMesh[]) {
  const layers = meshes
    .filter(
      (m): m is Mesh =>
        m instanceof Mesh &&
        !!m.geometry &&
        /^GEO-crew-base-(male|female)/.test(m.name),
    )
    .map((source) => {
      const mesh = source.clone(
        `${source.name}-study-coverage`,
        source.parent,
        true,
      );
      setMeshRole(mesh, "crew");
      mesh.setEnabled(false);
      return {
        source,
        mesh,
        variant: /GEO-crew-base-(male|female)/.exec(source.name)![1],
      };
    });
  return {
    refresh(variant: string, covered: ReadonlySet<string>) {
      for (const layer of layers) {
        if (
          layer.source.isDisposed() ||
          layer.mesh.isDisposed() ||
          !layer.source.geometry ||
          layer.source.geometry.isDisposed()
        ) {
          continue;
        }
        const active = layer.variant === variant;
        layer.source.setEnabled(active && !covered.size);
        const selected = new Set(
          ALL_REGIONS.filter((region) => !covered.has(region)),
        );
        layer.mesh.setEnabled(
          active &&
            covered.size > 0 &&
            selectSubset(layer.mesh, layer.source, selected),
        );
      }
    },
    dispose() {
      for (const { mesh, source } of layers) {
        // Leaving a station room may already have disposed the whole actor tree.
        if (mesh.isDisposed()) continue;
        if (source.geometry) resetSubset(mesh, source);
        mesh.dispose(false, false);
      }
    },
  };
}

/** Keep only these regions of a garment. False when nothing of it is left. */
export function cutToRegions(
  meshes: readonly AbstractMesh[],
  regions: readonly string[],
) {
  for (const mesh of meshes)
    if (mesh instanceof Mesh) {
      const indices = [...partitionCrewTriangles(mesh, true)]
        .filter(([region]) => regions.includes(region))
        .flatMap(([, bucket]) => bucket);
      mesh.makeGeometryUnique();
      if (!indices.length) mesh.setEnabled(false);
      else mesh.setIndices(indices);
    }
  return meshes.some((mesh) => mesh.isEnabled(false) && mesh.getTotalIndices());
}
