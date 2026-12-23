/** The security cameras of a station: arms that stand still and heads that turn
 * (#728). One mesh for each paint and part, one matrix for each camera. */
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import { CAMERA_LENS_M, type CameraEye } from "@sidereal/sim/station-cameras";
import { setMeshRole } from "../mesh-roles";
import { createStationGeometry } from "../station/geometry";
import { stationRoomRow, type StationMaterials } from "../station/materials";
import type { StationKit } from "../station-kit/kit-file";

export const STATION_CAMERAS_URL = "/assets/station/cameras-r001/cameras.glb";
/** Lit by the deck's own light, not by the sun (cabin-lighting). */
const COVERED = 0x10000000;
const AMBIENT = 0.7;

export interface CameraPose {
  eye: CameraEye;
  yaw: number;
  /** Colour of its lamp, or none: it does not work and its head hangs. */
  lamp?: readonly [number, number, number];
  /** Shot to pieces, not only without power. */
  broken: boolean;
}
type Part = "arm" | "head" | "lamp";
const FULL = 32;
interface Batch {
  mesh: Mesh;
  matrices: Float32Array;
  colours?: Float32Array;
  count: number;
}
/** Pieces look to -Y: the turn that makes one look along an aim angle. */
const turnOf = (yaw: number) => Math.PI - yaw;

export function createCameraModels(
  scene: Scene,
  parent: TransformNode,
  kit: StationKit,
  plan: StationPlan,
  materials: StationMaterials,
) {
  const batches = new Map<string, Batch>(),
    rows = new Map(
      plan.rooms.map((room) => [room.id, stationRoomRow(plan, room)]),
    );
  let glow: StandardMaterial | undefined;
  function build(part: Part, row: number, lod: number): Mesh | undefined {
    const name = `station camera ${part}`;
    if (part !== "lamp") {
      const geometry = createStationGeometry(row);
      kit.stamp(geometry, `camera.${part}`, 0, 0, 0, 0, { lod });
      geometry.light([], AMBIENT);
      const mesh = geometry.build(name, scene);
      if (!mesh) return undefined;
      mesh.material = materials.solid;
      mesh.receiveShadows = true;
      return setMeshRole(mesh, "wall");
    }
    const lods = kit.piece("camera.head")?.lods,
      parts = (lods?.[lod] ?? lods?.[0])?.signal;
    if (!parts?.length) return undefined;
    const positions: number[] = [],
      indices: number[] = [];
    for (const p of parts) {
      const from = positions.length / 3;
      for (let i = 0; i < p.positions.length; i += 3)
        positions.push(
          p.positions[i]!,
          p.positions[i + 2]!,
          -p.positions[i + 1]!,
        );
      indices.push(...p.indices.map((i) => i + from));
    }
    if (!glow) {
      glow = new StandardMaterial("station camera lamp", scene);
      glow.disableLighting = true;
      glow.emissiveColor = Color3.White();
    }
    const mesh = new Mesh(name, scene),
      data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.applyToMesh(mesh);
    mesh.material = glow;
    return setMeshRole(mesh, "effect");
  }
  function batch(part: Part, row: number, lod: number) {
    const key = `${part}|${part === "lamp" ? "" : row}|${lod}`;
    let b = batches.get(key);
    if (!b) {
      const mesh = build(part, row, lod);
      if (!mesh) return undefined;
      mesh.parent = parent;
      mesh.isPickable = false;
      mesh.hasVertexAlpha = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.layerMask |= COVERED;
      b = { mesh, matrices: new Float32Array(FULL * 16), count: 0 };
      mesh.thinInstanceSetBuffer("matrix", b.matrices, 16, false);
      if (part === "lamp") {
        b.colours = new Float32Array(FULL * 4).fill(1);
        mesh.thinInstanceSetBuffer("color", b.colours, 4, false);
      }
      mesh.thinInstanceCount = 1;
      mesh.setEnabled(false);
      batches.set(key, b);
    }
    return b;
  }
  const matrix = new Matrix(),
    one = Vector3.One(),
    place = new Vector3(),
    turn = new Quaternion(),
    hang = new Quaternion();
  function put(
    b: Batch | undefined,
    m: Matrix,
    colour?: readonly [number, number, number],
  ) {
    if (!b || b.count >= FULL) return;
    m.copyToArray(b.matrices, b.count * 16);
    if (colour) b.colours?.set([...colour, 1], b.count * 4);
    b.count++;
  }
  return {
    /** Once per frame. Names what is drawn, for "did other meshes appear". */
    update(cameras: readonly CameraPose[], floorM: number, lod: number) {
      for (const b of batches.values()) b.count = 0;
      for (const { eye, yaw, lamp, broken } of cameras) {
        const row = rows.get(eye.room) ?? 0;
        Quaternion.RotationAxisToRef(
          Vector3.UpReadOnly,
          turnOf(eye.wallYaw),
          turn,
        );
        Matrix.ComposeToRef(
          one,
          turn,
          place.set(eye.wallX, floorM, -eye.wallY),
          matrix,
        );
        put(batch("arm", row, lod), matrix);
        Quaternion.RotationAxisToRef(Vector3.UpReadOnly, turnOf(yaw), turn);
        if (!lamp) {
          // It nods down where it stopped; one that was shot hangs askew.
          Quaternion.RotationYawPitchRollToRef(
            0,
            broken ? 0.75 : 0.35,
            broken ? 0.4 : 0,
            hang,
          );
          turn.multiplyInPlace(hang);
        }
        Matrix.ComposeToRef(
          one,
          turn,
          place.set(eye.x, floorM + CAMERA_LENS_M, -eye.y),
          matrix,
        );
        put(batch("head", row, lod), matrix);
        put(batch("lamp", row, lod), matrix, lamp ?? [0.02, 0.022, 0.03]);
      }
      let drawn = "";
      for (const [key, b] of batches) {
        b.mesh.setEnabled(b.count > 0);
        if (!b.count) continue;
        b.mesh.thinInstanceCount = b.count;
        b.mesh.thinInstanceBufferUpdated("matrix");
        if (b.colours) b.mesh.thinInstanceBufferUpdated("color");
        drawn += `${key}x${b.count} `;
      }
      return drawn;
    },
    dispose() {
      for (const { mesh } of batches.values()) mesh.dispose();
      batches.clear();
      glow?.dispose();
    },
  };
}
