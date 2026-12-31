import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import {
  createCompactMesh,
  hasPackedLight,
  meshOfChannels,
  pointChannel,
  type PointChannel,
  uploadGeometry,
} from "./compact-geometry";
import {
  joinedPoints,
  STEP_VERTICES,
  tilePoints,
  verticesOf,
  type Points,
  type PointsItem,
} from "./batch-points";
import { transformAuthoredVertices } from "./structural-batches";
import { insetNativeMaterialKey } from "./inset-native-materials";
import { finishSteps } from "./steps";
import { farOfJoined, watchDetail } from "./screen-detail";
const controls = new WeakMap<AbstractMesh, (visibility: number) => void>();
export function applyInsetBatchedVisibility(
  mesh: AbstractMesh,
  visibility: number,
) {
  const control = controls.get(mesh);
  if (!control) return false;
  control(visibility);
  return true;
}

export interface InsetNativeBatchOptions {
  /** Allow static room meshes that do not carry `metadata.partId`. */
  allowUnidentified?: boolean;
  /** Name prefix for generated batch meshes. */
  namePrefix?: string;
  /** Skip registering a per-frame `onBeforeRenderObservable`; caller drives `update()`. */
  manualUpdate?: boolean;
  /**
   * Split large material/role groups into floor tiles of roughly this size
   * (metres, parent XZ plane) so off-screen parts of large rooms stay
   * frustum-cullable. Small groups stay a single batch.
   */
  tileSizeM?: number;
  /**
   * Merged pieces leave the list of the scene, which many steps walk in every
   * frame. They stay below their parent, for picking, outlines and disposal.
   */
  leaveScene?: boolean;
  /**
   * Pieces of this one see-through material are merged too. Only for a thin
   * even glass, where it does not show which pane is drawn first.
   */
  seeThrough?: Material;
  /** Whether a piece will be shown once these batches are, for the choice of tiles. */
  shown?: (mesh: AbstractMesh) => boolean;
}

export interface InsetNativeBatches {
  meshes: Mesh[];
  update(): void;
  /** True for a piece that these batches draw. */
  holds(mesh: AbstractMesh): boolean;
  metrics: {
    fallbackMeshes: number;
    batchMeshes: number;
    unbatchedMeshes: number;
  };
  dispose(): void;
}

function sourceGeometryOf(mesh: AbstractMesh): Mesh | undefined {
  if (mesh instanceof InstancedMesh)
    return mesh.hasThinInstances ? undefined : mesh.sourceMesh;
  if (mesh instanceof Mesh)
    return mesh.hasThinInstances || mesh.hasInstances ? undefined : mesh;
  return undefined;
}

/** True when `mesh` and every ancestor up to and including `stop` are locally enabled. */
function isEnabledWithin(mesh: AbstractMesh, stop: TransformNode): boolean {
  for (
    let node: {
      isEnabled(checkAncestors?: boolean): boolean;
      parent: unknown;
    } | null = mesh;
    node;
    node = node.parent as typeof node
  ) {
    if (!node.isEnabled(false)) return false;
    if (node === stop) return true;
  }
  return mesh.isEnabled();
}
/** Compatibility for historical thin-instance batches. New material batches use
 * metadata.trianglePlacements and the standard placementAtFace helper. */
export function insetPlacementAtThinInstance(
  mesh: Pick<Mesh, "metadata">,
  index: number,
): string | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  return mesh.metadata?.thinInstancePartIds?.[index];
}
const supported = new Set([
  "position",
  "normal",
  "tangent",
  "uv",
  "uv2",
  "uv3",
  "uv4",
  "uv5",
  "uv6",
  "color",
]);
/** Per-instance matrix streams attached by Babylon after an InstancedMesh renders once. */
const instancingKinds = new Set(["world0", "world1", "world2", "world3"]);
const ATTR_FIELDS = [
  ["positions", 3],
  ["normals", 3],
  ["tangents", 4],
  ["uvs", 2],
  ["uvs2", 2],
  ["uvs3", 2],
  ["uvs4", 2],
  ["uvs5", 2],
  ["uvs6", 2],
  ["colors", 4],
] as const;

/** Pieces that a batch took out of the list of the scene. */
const offList = new WeakSet<AbstractMesh>();
function returnToScene(mesh: AbstractMesh) {
  if (offList.delete(mesh) && !mesh.isDisposed()) mesh.getScene().addMesh(mesh);
}

/** As the buffers hold them, for a piece that stands in the batch as it is. */
function rawPoints(geom: Mesh, kinds: readonly string[]): Points | undefined {
  const vertices = geom.getTotalVertices(),
    channels: PointChannel[] = [];
  for (const kind of kinds) {
    const channel = pointChannel(geom.getVertexBuffer(kind), vertices);
    if (!channel) return undefined;
    channels.push(channel);
  }
  const positions = channels.find(({ kind }) => kind === "position");
  if (positions?.stride !== 3) return undefined;
  return {
    channels,
    positions: positions.data,
    indices: geom.getIndices()!,
    vertices,
  };
}
function movedPoints(
  source: VertexData,
  matrix: Matrix,
  shared = false,
): Points {
  let data = source;
  if (!isStill(matrix)) {
    // Near points are already a private extraction. The same far shape can serve
    // many placements. Copy its streams before moving it, without serializing it.
    if (shared) {
      data = new VertexData();
      for (const [kind] of ATTR_FIELDS) {
        const values = source[kind];
        if (values) data[kind] = values.slice();
      }
      data.indices = source.indices!.slice();
    }
    transformAuthoredVertices(data, matrix);
  }
  // Slicing and joining only read these channels and write their own buffers.
  const channels: PointChannel[] = [];
  for (const [kind, stride] of ATTR_FIELDS) {
    const values = data[kind];
    if (values)
      channels.push({
        kind,
        stride,
        data:
          values instanceof Float32Array ? values : new Float32Array(values),
        format: "float",
      });
  }
  return {
    channels,
    positions: data.positions!,
    indices: data.indices!,
    vertices: data.positions!.length / 3,
  };
}
const formatOf = ({ channels }: Points) =>
  channels.map(({ kind, format }) => `${kind} ${format}`).join();

const isStill = (matrix: Matrix) =>
  matrix.equalsWithEpsilon(Matrix.IdentityReadOnly, 1e-9);

interface Item extends PointsItem {
  mesh: AbstractMesh;
  geom: Mesh;
}

/** View-scoped exact opaque material batches. Authored channels are baked once
 * into ship-local coordinates; only index ranges change for visibility. Faded
 * placements use original separately sorted meshes/materials. Sources, UVs,
 * textures, collision and native files are never edited. */
export function createInsetNativeBatches(
  scene: Scene,
  parent: TransformNode,
  sources: readonly AbstractMesh[],
  options: InsetNativeBatchOptions = {},
): InsetNativeBatches {
  return finishSteps(insetNativeBatchSteps(scene, parent, sources, options));
}
/**
 * The same in small steps, to spread them over frames. Until the last step
 * nothing in the picture changes, and `before` goes on drawing its pieces: the
 * last step puts the new batches in its place and disposes it.
 */
export function* insetNativeBatchSteps(
  scene: Scene,
  parent: TransformNode,
  sources: readonly AbstractMesh[],
  options: InsetNativeBatchOptions = {},
  before?: InsetNativeBatches,
): Generator<void, InsetNativeBatches> {
  if (sources.length > 32768 || parent.getScene() !== scene)
    throw Error("Inset batch scene or work budget invalid");
  const groups = new Map<string, { mesh: AbstractMesh; geom: Mesh }[]>(),
    materialKeys = new Map<Material, string>();
  const prefix = options.namePrefix ?? "inset-material-batch";
  for (const [i, mesh] of sources.entries()) {
    if (i && i % 16 === 0) yield;
    const geom = sourceGeometryOf(mesh);
    const material = mesh.material ?? geom?.material ?? null;
    const vertexKinds = geom
      ? geom
          .getVerticesDataKinds()
          .filter(
            (k) => !(mesh instanceof InstancedMesh && instancingKinds.has(k)),
          )
      : [];
    if (
      !geom ||
      mesh.getScene() !== scene ||
      !mesh.parent ||
      geom.skeleton ||
      geom.morphTargetManager ||
      !geom.geometry ||
      !geom.getTotalIndices() ||
      geom.subMeshes.length !== 1 ||
      !material ||
      material.getClassName() === "MultiMaterial" ||
      mesh.visibility !== 1 ||
      !(mesh.isVisible || before?.holds(mesh)) ||
      mesh.billboardMode ||
      mesh.scaling.x * mesh.scaling.y * mesh.scaling.z <= 0 ||
      geom.hasVertexAlpha ||
      (!options.allowUnidentified && !mesh.metadata?.partId) ||
      mesh.metadata?.hullDecal ||
      mesh.metadata?.decal ||
      mesh.alphaIndex !== Number.MAX_VALUE ||
      (material !== options.seeThrough &&
        material.needAlphaBlendingForMesh(geom)) ||
      material.needAlphaTestingForMesh(geom) ||
      material.zOffset !== 0 ||
      material.zOffsetUnits !== 0 ||
      material.disableDepthWrite ||
      material.stencil.enabled ||
      vertexKinds.some((k) => !supported.has(k))
    )
      continue;
    let materialKey = materialKeys.get(material);
    if (!materialKey) {
      materialKey = insetNativeMaterialKey(material);
      materialKeys.set(material, materialKey);
    }
    const seePlayer =
      mesh.metadata?.seePlayer ?? geom.metadata?.seePlayer ?? null;
    const key = JSON.stringify([
      materialKey,
      mesh.metadata?.role ?? geom.metadata?.role ?? null,
      seePlayer,
      geom.sideOrientation,
      mesh.renderingGroupId,
      mesh.layerMask,
      mesh.receiveShadows,
      geom.useVertexColors,
      mesh.isPickable,
      vertexKinds.sort(),
      hasPackedLight(geom),
    ]);
    const group = groups.get(key) ?? [];
    group.push({ mesh, geom });
    groups.set(key, group);
  }
  const meshes: Mesh[] = [],
    acceptedSet = new Set<AbstractMesh>();
  const batches: {
    mesh: Mesh;
    members: {
      mesh: AbstractMesh;
      partId: string;
      start: number;
      count: number;
      far?: { start: number; count: number };
    }[];
    indices: Uint16Array | Uint32Array;
    buffer: Uint16Array | Uint32Array;
    last: string;
    /** False while it is so small on the screen that what has a far version shows it. */
    near: boolean;
  }[] = [];
  let disposed = false,
    finished = false,
    vertexBudget = 0;
  const show = (batch: (typeof batches)[number]) => {
    if (batch.mesh.isDisposed()) return;
    const active = batch.members.filter(
      (m) =>
        !m.mesh.isDisposed() &&
        isEnabledWithin(m.mesh, parent) &&
        m.mesh.visibility === 1,
    );
    const key =
      active.map((m) => m.mesh.uniqueId).join(",") + (batch.near ? "" : ":far");
    if (key === batch.last) return;
    batch.last = key;
    let offset = 0;
    const placements: {
      start: number;
      count: number;
      placementId: string;
    }[] = [];
    for (const m of active) {
      const { start, count } = (!batch.near && m.far) || m;
      batch.buffer.set(batch.indices.subarray(start, start + count), offset);
      if (m.partId)
        placements.push({
          start: offset / 3,
          count: count / 3,
          placementId: m.partId,
        });
      offset += count;
    }
    batch.mesh.metadata.trianglePlacements = placements;
    batch.mesh.setEnabled(offset > 0);
    if (offset)
      batch.mesh.updateIndices(batch.buffer.subarray(0, offset), 0, false);
  };
  try {
    parent.computeWorldMatrix(true);
    const inverse = Matrix.Invert(parent.getWorldMatrix());
    const isShown = options.shown ?? ((mesh) => mesh.isEnabled(false));
    const tileSizeM =
      options.tileSizeM && options.tileSizeM > 0 ? options.tileSizeM : 0;
    const emitBatch = function* (
      items: Item[],
      tileTag = "",
    ): Generator<void, void> {
      if (!items.length) return;
      const vertices = items.reduce((n, item) => n + verticesOf(item), 0);
      if (
        !vertices ||
        vertices > 1_000_000 ||
        vertexBudget + vertices > 4_000_000 ||
        (!scene.getEngine().getCaps().uintIndices && vertices > 65535)
      )
        return;
      let start = 0;
      const members = items.map(({ mesh, points }) => {
        const member = {
          mesh,
          partId: mesh.metadata?.partId ? String(mesh.metadata.partId) : "",
          start,
          count: points.indices.length,
        };
        start += member.count;
        return member as (typeof batches)[number]["members"][number];
      });
      const nearIndices = start;
      // The far versions lie behind all near ones.
      const fars = items.flatMap(({ far }, i) => {
        if (!far) return [];
        members[i]!.far = { start, count: far.indices.length };
        start += far.indices.length;
        return [far];
      });
      const { channels, indices } = joinedPoints([
        ...items.map(({ points }) => points),
        ...fars,
      ]);
      yield;
      const { mesh: source, geom: sourceGeom } = items[0]!,
        name = `${prefix}${tileTag}--${source.name}`,
        raw = channels[0]!.format !== "float";
      // The corners change with what is shown, so they come below in their own buffer.
      const batch = raw
        ? meshOfChannels(name, scene, channels, vertices)
        : createCompactMesh(
            name,
            scene,
            Object.assign(
              new VertexData(),
              Object.fromEntries(
                channels.map(({ kind, data }) => [kind, data]),
              ),
            ),
            { light: hasPackedLight(sourceGeom) ? "keep" : undefined },
          );
      meshes.push(batch);
      batch.parent = parent;
      batch.setEnabled(false);
      yield;
      batch.setIndices(indices, null, true);
      batch.material = source.material ?? sourceGeom.material;
      batch.sideOrientation = sourceGeom.sideOrientation;
      batch.renderingGroupId = source.renderingGroupId;
      batch.layerMask = source.layerMask;
      batch.receiveShadows = source.receiveShadows;
      batch.useVertexColors = sourceGeom.useVertexColors;
      batch.hasVertexAlpha = sourceGeom.hasVertexAlpha;
      batch.isPickable = source.isPickable;
      batch.cullingStrategy = sourceGeom.cullingStrategy;
      batch.isVisible = true;
      const seePlayer =
        source.metadata?.seePlayer ?? sourceGeom.metadata?.seePlayer;
      batch.metadata = {
        role: source.metadata?.role ?? sourceGeom.metadata?.role,
        ...(seePlayer !== undefined ? { seePlayer } : {}),
        nativeBatch: true,
        physicalQualification: "unqualified",
        trianglePlacements: [],
        nativeKeys: [
          ...new Set(items.map(({ mesh }) => mesh.metadata?.nativeKey)),
        ],
      };
      for (const { mesh } of members) acceptedSet.add(mesh);
      const made: (typeof batches)[number] = {
        mesh: batch,
        members,
        indices,
        buffer: indices.slice(0, nearIndices),
        last: "uninitialized",
        near: true,
      };
      batches.push(made);
      if (fars.length)
        watchDetail(scene, batch, (near) => {
          made.near = near;
          show(made);
        });
      vertexBudget += vertices;
      yield;
    };
    /** From here on the batches draw the piece. */
    const takeOver = (mesh: AbstractMesh) => {
      mesh.isVisible = false;
      controls.set(mesh, (visibility) => {
        const v =
          visibility >= 0.995 ? 1 : visibility <= 0.005 ? 0 : visibility;
        mesh.visibility = v;
        mesh.setEnabled(v > 0);
        mesh.isVisible = v > 0 && v < 1;
        if (mesh.isVisible) returnToScene(mesh);
        if (mesh.isVisible && mesh instanceof Mesh) uploadGeometry(mesh);
      });
    };
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const valid: { mesh: AbstractMesh; geom: Mesh; matrix: Matrix }[] = [];
      for (const { mesh, geom } of group) {
        const matrix = mesh.computeWorldMatrix(true).multiply(inverse);
        const det = matrix.determinant();
        if (Number.isFinite(det) && det > 1e-12)
          valid.push({ mesh, geom, matrix });
      }
      if (valid.length < 2) continue;
      const totalVertices = valid.reduce(
        (n, g) => n + g.geom.getTotalVertices(),
        0,
      );
      if (
        totalVertices > 1_000_000 ||
        vertexBudget + totalVertices > 4_000_000 ||
        (!tileSizeM &&
          !scene.getEngine().getCaps().uintIndices &&
          totalVertices > 65535)
      )
        continue;
      const extracted: Item[] = [],
        // A far version is worked out as floats, and lies in the same buffers.
        still = valid.every(
          ({ geom, matrix }) => isStill(matrix) && !farOfJoined(geom),
        ),
        kinds = still ? valid[0]!.geom.getVerticesDataKinds() : [],
        raw = still && valid.map(({ geom }) => rawPoints(geom, kinds)),
        // All of one form can be laid side by side as they are.
        alike =
          raw &&
          raw.every(
            (points) => points && formatOf(points) === formatOf(raw[0]!),
          );
      let copied = 0;
      for (const [i, { mesh, geom, matrix }] of valid.entries()) {
        const points = alike
            ? raw[i]!
            : movedPoints(VertexData.ExtractFromMesh(geom, true, true), matrix),
          plain = farOfJoined(geom),
          far = plain && movedPoints(plain, matrix, true);
        extracted.push({
          mesh,
          geom,
          points,
          // What it has to say must be the same as in the near version, or it does not join it.
          far: far && formatOf(far) === formatOf(points) ? far : undefined,
        });
        if (alike || (copied += points.vertices) < STEP_VERTICES) continue;
        copied = 0;
        yield;
      }
      const tiles = yield* tilePoints(
        extracted,
        ({ mesh }) => isShown(mesh),
        tileSizeM,
      );
      if (tiles.length > 1) {
        const total = tiles.map(({ items }) =>
          items.reduce((n, item) => n + verticesOf(item), 0),
        );
        const uintIndices = scene.getEngine().getCaps().uintIndices;
        if (
          vertexBudget + total.reduce((n, v) => n + v, 0) > 4_000_000 ||
          total.some((v) => v > 1_000_000 || (!uintIndices && v > 65535))
        )
          continue;
      }
      for (const { tag, items } of tiles) yield* emitBatch(items, tag);
    }
    const update = () => {
      if (!disposed) batches.forEach(show);
    };
    before?.dispose();
    for (const mesh of acceptedSet) takeOver(mesh);
    update();
    if (options.leaveScene)
      for (const mesh of acceptedSet) {
        offList.add(mesh);
        scene.removeMesh(mesh);
      }
    // Accepted pieces are never drawn by themselves; these are.
    for (const mesh of sources)
      if (!acceptedSet.has(mesh) && mesh instanceof Mesh) uploadGeometry(mesh);
    const observer = options.manualUpdate
      ? null
      : scene.onBeforeRenderObservable.add(update);
    finished = true;
    return {
      meshes,
      update,
      holds: (mesh) => !disposed && acceptedSet.has(mesh),
      metrics: {
        fallbackMeshes: acceptedSet.size,
        batchMeshes: meshes.length,
        unbatchedMeshes: sources.length - acceptedSet.size,
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        if (observer) scene.onBeforeRenderObservable.remove(observer);
        for (const mesh of acceptedSet) {
          controls.delete(mesh);
          if (!mesh.isDisposed()) mesh.isVisible = true;
          returnToScene(mesh);
        }
        for (const mesh of meshes) mesh.dispose(false, false);
      },
    };
  } catch {
    before?.dispose();
    for (const mesh of acceptedSet) {
      controls.delete(mesh);
      if (!mesh.isDisposed()) mesh.isVisible = true;
    }
    for (const mesh of sources) if (mesh instanceof Mesh) uploadGeometry(mesh);
    // Unsupported batching cannot replace working native rendering with a failure.
    return {
      meshes: [] as Mesh[],
      update() {},
      holds: () => false,
      metrics: {
        fallbackMeshes: 0,
        batchMeshes: 0,
        unbatchedMeshes: sources.length,
      },
      dispose() {},
    };
  } finally {
    // It failed, or nobody wants it any more.
    if (!finished) for (const mesh of meshes) mesh.dispose(false, false);
  }
}
