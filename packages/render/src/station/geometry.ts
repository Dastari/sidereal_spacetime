/**
 * Merged station geometry. A piece draws itself in its own metres with Z up and
 * its origin where the caller put it; the sink turns that into one mesh for a
 * whole room. Nothing here knows what a piece is.
 */
import type { Scene } from "@babylonjs/core/scene";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { createCompactMesh } from "../compact-geometry";
import { finishSteps } from "../steps";
import {
  createStationGeometryCore,
  LAMP_REACH_M,
  OUTSIDE_PART_M,
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_COLUMNS,
  STATION_PALETTE_ROWS,
  STATION_PART_M,
  STATION_SLOTS,
  STATION_TABLE_BLOCKS,
  STATION_TABLE_ROWS,
  type PackedRawPart,
  type PackedStationMesh,
  type Point3,
  type StationGeometryBase,
  type StationGeometryOptions,
  type StationGlow,
  type StationLamp,
  type StationLight,
  type StationSink,
  type StationSlot,
  type StationWallCullPlane,
} from "./geometry-core";

export {
  LAMP_REACH_M,
  OUTSIDE_PART_M,
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_COLUMNS,
  STATION_PALETTE_ROWS,
  STATION_PART_M,
  STATION_SLOTS,
  STATION_TABLE_BLOCKS,
  STATION_TABLE_ROWS,
  finishSteps,
  type PackedStationMesh,
  type Point3,
  type StationGeometryOptions,
  type StationGlow,
  type StationLamp,
  type StationLight,
  type StationSink,
  type StationSlot,
  type StationWallCullPlane,
};

/** Uploads a pre-packed station mesh directly to Babylon without re-packing or re-sorting. */
export function createPrepackedStationMesh(
  name: string,
  scene: Scene,
  packed: PackedStationMesh,
  held = false,
): Mesh {
  const mesh = new Mesh(name, scene);
  const engine = scene.getEngine();
  const geometry = new Geometry(Geometry.RandomId(), scene);
  const put = (
    kind: string,
    size: number,
    data: Float32Array | Int16Array | Uint16Array | Uint8Array,
    type: number,
    stride: number,
    normalized: boolean,
  ) => {
    geometry.setVerticesBuffer(
      new VertexBuffer(
        engine,
        data,
        kind,
        false,
        true,
        stride,
        false,
        0,
        size,
        type,
        normalized,
        true,
      ),
    );
  };
  put(
    VertexBuffer.PositionKind,
    3,
    packed.positions,
    VertexBuffer.FLOAT,
    12,
    false,
  );
  put(VertexBuffer.NormalKind, 3, packed.normals, VertexBuffer.SHORT, 8, true);
  put(
    VertexBuffer.UV2Kind,
    2,
    packed.uvs2,
    VertexBuffer.UNSIGNED_SHORT,
    4,
    true,
  );
  put(
    VertexBuffer.ColorKind,
    4,
    packed.packedLight,
    VertexBuffer.UNSIGNED_BYTE,
    4,
    true,
  );
  geometry.setIndices(packed.indices, packed.positions.length / 3, false);
  if (!held) {
    geometry.applyToMesh(mesh);
  } else {
    geometry.delayLoadState = Constants.DELAYLOADSTATE_NOTLOADED;
    geometry.applyToMesh(mesh);
    geometry.delayLoadState = Constants.DELAYLOADSTATE_NONE;
    geometry._rebuild = () => {};
    mesh.setBoundingInfo(
      new BoundingInfo(
        new Vector3(packed.min[0], packed.min[1], packed.min[2]),
        new Vector3(packed.max[0], packed.max[1], packed.max[2]),
      ),
    );
    mesh.subMeshes = [];
    new SubMesh(
      0,
      0,
      packed.positions.length / 3,
      0,
      packed.indices.length,
      mesh,
    );
  }
  mesh.isPickable = false;
  mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
  return mesh;
}

export interface StationGeometry extends StationGeometryBase {
  partSteps(
    ...args: Parameters<StationGeometry["parts"]>
  ): Generator<void, (() => Mesh)[]>;
  /** `held` meshes wait for `uploadGeometry`: for the sources of a batch. */
  build(name: string, scene: Scene, held?: boolean): Mesh | undefined;
  /** Prepare CPU buffers only. An abandoned generator owns no Babylon resources. */
  packSteps(): Generator<
    void,
    (name: string, scene: Scene, held?: boolean) => Mesh | undefined
  >;
  buildParts(name: string, scene: Scene, turn?: number, held?: boolean): Mesh[];
  /** The same, one mesh with each call, to spread them over frames. */
  parts(
    name: string,
    scene: Scene,
    turn?: number,
    held?: boolean,
    partM?: number,
  ): (() => Mesh)[];
}

function meshOfRaw(
  name: string,
  scene: Scene,
  raw: PackedRawPart,
  held: boolean,
) {
  const data = new VertexData();
  data.positions = raw.positions;
  data.normals = raw.normals;
  data.uvs2 = raw.uvs2;
  data.indices = raw.indices;
  const mesh = createCompactMesh(name, scene, data, {
    packedLight: raw.packedLight,
    held,
  });
  mesh.isPickable = false;
  mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
  return mesh;
}

/** `palette` is the row of the paint table: one row for each district. Other
 * paints are taken from the same block, so they go dark with the same power. */
export function createStationGeometry(
  palette: number,
  options: StationGeometryOptions = {},
): StationGeometry {
  const core = createStationGeometryCore(palette, options);
  return {
    ...core,
    get triangles() {
      return core.triangles;
    },
    *packSteps() {
      const data = yield* core._packAllRaw();
      return (name, scene, held = false) =>
        data && meshOfRaw(name, scene, data, held);
    },
    build(name, scene, held = false) {
      const data = finishSteps(core._packAllRaw());
      return data ? meshOfRaw(name, scene, data, held) : undefined;
    },
    parts(...args) {
      return finishSteps(this.partSteps(...args));
    },
    *partSteps(name, scene, turn = 0, held = false, partM = STATION_PART_M) {
      const parts = yield* core._partsRaw(turn, partM);
      return parts.map(
        ({ index, part }) =>
          () =>
            meshOfRaw(index ? `${name}#${index}` : name, scene, part, held),
      );
    },
    buildParts(...args) {
      return this.parts(...args).map((make) => make());
    },
  };
}
