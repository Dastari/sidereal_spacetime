/**
 * Collapse repeated identical rigid-rotation `solid` joints (`fan*`, `louver*`)
 * into one thin-instanced mesh per canonical local geometry, sharing the ship's
 * existing `ShipFinishes` material. Presentation only.
 */
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { hasShipFinishes } from "./ship-finishes";
import type { PaintSpan } from "./ship-palette";
import type { AuthoredRange } from "./wayfarer-authored-study";
import { setMeshRole } from "../mesh-roles";

export interface InstancedJointSlot {
  object: string;
  piece: string;
  tag: string;
  kind: "fan" | "louver";
  index: number;
  baseMatrix: Matrix;
}

const GEOMETRY_EPS = 1e-3;

function sameNumberArray(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  eps: number,
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++)
    if (Math.abs(a[i] - b[i]) > eps) return false;
  return true;
}

function sameExactArray(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function paintSignature(
  spans: readonly PaintSpan[] | undefined,
): string | null {
  if (!spans?.length) return null;
  return JSON.stringify(
    spans.map((s) => [
      s.start,
      s.name.replace(/~[^~]+$/, ""),
      s.piece ?? "",
      s.finish ?? 0,
      s.colour.map((c) => Math.round(c * 1e4)),
    ]),
  );
}

interface Candidate {
  mesh: Mesh;
  kind: "fan" | "louver";
  tag: string;
  index: number;
  object: string;
  piece: string;
  material: PBRMaterial;
  baseMatrix: Matrix;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  paintSig: string;
  paintSpans: PaintSpan[];
  ranges: AuthoredRange[];
  bucketKey: string;
}

function extractCandidate(
  mesh: Mesh,
  parent: TransformNode,
  scope: "ship" | "mount" | ((x: number, z: number) => string | undefined),
  jointCounts: ReadonlyMap<string, number>,
): Candidate | undefined {
  if (
    mesh.parent !== parent ||
    !mesh.getTotalVertices() ||
    !mesh.getTotalIndices() ||
    mesh.hasVertexAlpha ||
    mesh.hasThinInstances
  )
    return;
  const tag = mesh.metadata?.orbitalJoint as string | undefined;
  if (!tag) return;
  const kind: "fan" | "louver" | undefined = tag.startsWith("fan")
    ? "fan"
    : tag.startsWith("louver")
      ? "louver"
      : undefined;
  if (!kind) return;
  const ranges = mesh.metadata?.authoredStudy?.placementRanges as
    AuthoredRange[] | undefined;
  if (!ranges?.length) return;
  const object = ranges[0].object;
  const piece = ranges[0].piece;
  if (ranges.some((r) => r.object !== object || r.piece !== piece)) return;
  if ((jointCounts.get(JSON.stringify([object, tag])) ?? 0) !== 1) return;
  const material = mesh.material;
  if (!(material instanceof PBRMaterial) || !hasShipFinishes(material)) return;
  const frame = mesh.metadata?.orbitalFrame;
  if (!(frame instanceof Matrix)) return;
  const paintSpans = mesh.metadata?.paintSpans as PaintSpan[] | undefined;
  const paintSig = paintSignature(paintSpans);
  if (!paintSig || !paintSpans) return;

  const srcPos = mesh.getVerticesData("position");
  const srcNorm = mesh.getVerticesData("normal");
  const srcIdx = mesh.getIndices();
  if (!srcPos || !srcNorm || !srcIdx) return;

  const ex = Vector3.TransformNormal(Vector3.Right(), frame).normalize();
  const ey = Vector3.TransformNormal(Vector3.Up(), frame).normalize();
  const ez = Vector3.TransformNormal(Vector3.Forward(), frame).normalize();
  // Require a pure right-handed orthonormal frame so rigid local rotation maps
  // cleanly to ship-space axis rotation without shear or handedness inversion.
  if (
    Math.abs(Vector3.Dot(ex, ey)) > 1e-4 ||
    Math.abs(Vector3.Dot(ey, ez)) > 1e-4 ||
    Math.abs(Vector3.Dot(ex, ez)) > 1e-4 ||
    Vector3.Dot(Vector3.Cross(ex, ey), ez) < 0.999
  )
    return;

  const box = mesh.getBoundingInfo().boundingBox;
  const centre = Vector3.Center(box.minimum, box.maximum);
  const baseMatrix = Matrix.FromValues(
    ex.x,
    ex.y,
    ex.z,
    0,
    ey.x,
    ey.y,
    ey.z,
    0,
    ez.x,
    ez.y,
    ez.z,
    0,
    centre.x,
    centre.y,
    centre.z,
    1,
  );

  const vertCount = srcPos.length / 3;
  const positions = new Float32Array(srcPos.length);
  const normals = new Float32Array(srcNorm.length);
  for (let i = 0; i < vertCount; i++) {
    const j = i * 3;
    const dx = srcPos[j] - centre.x;
    const dy = srcPos[j + 1] - centre.y;
    const dz = srcPos[j + 2] - centre.z;
    positions[j] = dx * ex.x + dy * ex.y + dz * ex.z;
    positions[j + 1] = dx * ey.x + dy * ey.y + dz * ey.z;
    positions[j + 2] = dx * ez.x + dy * ez.y + dz * ez.z;

    const nx = srcNorm[j];
    const ny = srcNorm[j + 1];
    const nz = srcNorm[j + 2];
    normals[j] = nx * ex.x + ny * ex.y + nz * ex.z;
    normals[j + 1] = nx * ey.x + ny * ey.y + nz * ey.z;
    normals[j + 2] = nx * ez.x + ny * ez.y + nz * ez.z;
  }

  const index = Number(tag.match(/\d+$/)?.[0] ?? 0);
  const scopeKey =
    typeof scope === "function"
      ? (scope(centre.x, centre.z) ?? `mount:${object}`)
      : scope === "mount"
        ? object
        : "";
  const bucketKey = JSON.stringify([
    kind,
    scopeKey,
    material.uniqueId,
    !!mesh.metadata?.sheltered,
    mesh.sideOrientation,
    mesh.receiveShadows,
    mesh.renderingGroupId,
    srcIdx.length,
    vertCount,
    paintSig,
  ]);

  return {
    mesh,
    kind,
    tag,
    index,
    object,
    piece,
    material,
    baseMatrix,
    positions,
    normals,
    indices: Uint32Array.from(srcIdx),
    paintSig,
    paintSpans,
    ranges,
    bucketKey,
  };
}

/**
 * Replaces groups of >= 2 geometrically identical single-mesh `solid` `fan*` or
 * `louver*` joints in `meshes` (in place) with one thin-instanced master mesh
 * per group. Disposes replaced individual meshes while keeping shared materials.
 */
export function instanceRepeatedJoints(
  meshes: Mesh[],
  parent: TransformNode,
  scope: "ship" | "mount" | ((x: number, z: number) => string | undefined),
): number {
  const jointCounts = new Map<string, number>();
  for (const mesh of meshes) {
    const tag = mesh.metadata?.orbitalJoint as string | undefined;
    const obj = mesh.metadata?.authoredStudy?.placementRanges?.[0]?.object as
      string | undefined;
    if (!tag || !obj) continue;
    const key = JSON.stringify([obj, tag]);
    jointCounts.set(key, (jointCounts.get(key) ?? 0) + 1);
  }

  const buckets = new Map<string, Candidate[]>();
  for (const mesh of meshes) {
    const candidate = extractCandidate(mesh, parent, scope, jointCounts);
    if (!candidate) continue;
    let list = buckets.get(candidate.bucketKey);
    if (!list) {
      list = [];
      buckets.set(candidate.bucketKey, list);
    }
    list.push(candidate);
  }

  const replaced = new Set<Mesh>();
  const added: Mesh[] = [];
  let groupId = 0;

  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    // Partition bucket by exact canonical geometry match within tolerance.
    const groups: Candidate[][] = [];
    for (const item of bucket) {
      const match = groups.find(
        (g) =>
          sameExactArray(g[0].indices, item.indices) &&
          sameNumberArray(g[0].positions, item.positions, GEOMETRY_EPS) &&
          sameNumberArray(g[0].normals, item.normals, GEOMETRY_EPS),
      );
      if (match) match.push(item);
      else groups.push([item]);
    }

    for (const group of groups) {
      if (group.length < 2) continue;
      const proto = group[0];
      const scene = proto.mesh.getScene();
      const master = new Mesh(
        `authored-study:instanced:${proto.kind}:${groupId++}`,
        scene,
      );
      const vd = new VertexData();
      vd.positions = proto.positions;
      vd.normals = proto.normals;
      vd.indices = proto.indices;
      vd.applyToMesh(master);
      master.parent = parent;
      master.material = proto.material;
      master.sideOrientation = proto.mesh.sideOrientation;
      master.receiveShadows = proto.mesh.receiveShadows;
      master.renderingGroupId = proto.mesh.renderingGroupId;
      master.isPickable = false;
      master.hasVertexAlpha = false;
      setMeshRole(master, "equipment");

      const slots: InstancedJointSlot[] = group.map((c) => ({
        object: c.object,
        piece: c.piece,
        tag: c.tag,
        kind: c.kind,
        index: c.index,
        baseMatrix: c.baseMatrix,
      }));
      const matrices = new Float32Array(slots.length * 16);
      for (let i = 0; i < slots.length; i++)
        slots[i].baseMatrix.copyToArray(matrices, i * 16);
      master.thinInstanceSetBuffer("matrix", matrices, 16, false);
      master.thinInstanceRefreshBoundingInfo(false);

      const receiverRegion = proto.mesh.metadata?.authoredStudy?.receiverRegion;
      master.metadata = {
        ...master.metadata,
        paintSpans: proto.paintSpans.map((s) => ({ ...s })),
        ...(proto.mesh.metadata?.sheltered ? { sheltered: true } : {}),
        ...(scope !== "ship" ? { roomCullWhole: true } : {}),
        instancedJoints: slots,
        instancedJointMatrices: matrices,
        authoredStudy: {
          materialKey: proto.mesh.metadata.authoredStudy.materialKey,
          placementRanges: group.flatMap((c) => c.ranges),
          equipmentOnly: true,
          ...(receiverRegion ? { receiverRegion } : {}),
        },
      };
      added.push(master);
      for (const c of group) replaced.add(c.mesh);
    }
  }

  if (!replaced.size) return 0;
  let write = 0;
  for (let i = 0; i < meshes.length; i++) {
    const mesh = meshes[i];
    if (replaced.has(mesh)) mesh.dispose(false, false);
    else meshes[write++] = mesh;
  }
  meshes.length = write;
  meshes.push(...added);
  return replaced.size - added.length;
}
