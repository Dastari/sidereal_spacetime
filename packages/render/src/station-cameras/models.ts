/** The security cameras of a station: arms that stand still and heads that turn
 * (#728). One mesh for each look and part, one matrix for each camera: rooms
 * whose paint and power make a camera look the same share their meshes. */
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import { CAMERA_LENS_M, type CameraEye } from "@sidereal/sim/station-cameras";
import { buildWhenQuiet } from "../shader-keeping";
import { setMeshRole } from "../mesh-roles";
import {
  createStationGeometry,
  STATION_PALETTE_COLUMNS,
  STATION_SLOTS,
  STATION_TABLE_ROWS,
  type StationSlot,
} from "../station/geometry";
import { stationRoomRow, type StationMaterials } from "../station/materials";
import type { StationKit } from "../station-kit/kit-file";
import { sendThinInstances } from "../thin-instance-send";

export const STATION_CAMERAS_URL = "/assets/station/cameras-r001/cameras.glb";
/** Lit by the deck's own light, not by the sun (cabin-lighting). */
const COVERED = 0x10000000;
const AMBIENT = 0.7;

export interface CameraPose {
  eye: CameraEye;
  yaw: number;
  /** Colour of its lamp, or none: it does not work and its head hangs. */
  lamp?: readonly [number, number, number];
  /** Shot to pieces this many seconds ago. Without: only out of power. */
  fell?: number;
}
/** How a head hangs from its arm after a shot: it drops, swings and comes to
 * rest, askew. Radians and metres. */
export function hangs(fell: number) {
  const swing = (rate: number, calm: number) =>
    fell === Infinity ? 1 : 1 - Math.cos(rate * fell) * Math.exp(-calm * fell);
  return {
    pitch: 0.95 * swing(6.5, 2.2),
    roll: 0.85 * swing(4.6, 1.6),
    drop: 0.24 * Math.min(1, (fell / 0.16) ** 2),
  };
}
/** A drawn piece of one camera, kept where it is drawn. */
export interface CameraPart {
  mesh: Mesh;
  instance: Matrix;
  /** Colour of each vertex, linear, four numbers. */
  paint: Float32Array;
  /** The arm with its cable down the wall, which no shot counts on. */
  arm: boolean;
}
type Part = "arm" | "head" | "lamp";
/** Every paint that the pieces wear, from the row of their room. */
export const CAMERA_SLOTS: readonly StationSlot[] = [
  "primary",
  "secondary",
  "accent",
  "metal",
  "dark",
];
const WORN = CAMERA_SLOTS.map((slot) => STATION_SLOTS.indexOf(slot));
const FULL = 32;
const DARK = [0.02, 0.022, 0.03] as const;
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
  first?: CameraEye,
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
      mesh.computeWorldMatrix(true);
      mesh.freezeWorldMatrix();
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
  // The kit and palette are fixed for this station. Lamps share a batch
  // across rows, while arms and heads use the room's palette.
  function group(row: number, lod: number) {
    return {
      arm: batch("arm", row, lod),
      head: batch("head", row, lod),
      lamp: batch("lamp", row, lod),
    };
  }
  const byRow = new Map<number, ReturnType<typeof group>[]>();
  /** The row whose meshes a row uses: the first with the same look. */
  let shared = new Map<number, number>(),
    revision = -1;
  function share() {
    if (revision === materials.revision()) return;
    revision = materials.revision();
    const first = new Map<string, number>();
    shared = new Map();
    for (const row of new Set(rows.values())) {
      const look = materials.look(row, WORN);
      if (!first.has(look)) first.set(look, row);
      shared.set(row, first.get(look)!);
    }
  }
  // The arm and the head share a shader. Ask for one real, disabled
  // batch of each kind before anyone has walked up to a camera.
  let samples: Mesh[] | undefined;
  const forget = buildWhenQuiet(scene, () => {
    if (!first || byRow.size || !parent.isEnabled()) return [];
    if (samples) return samples;
    share();
    const own = rows.get(first.room) ?? 0,
      row = shared.get(own) ?? own;
    samples = [];
    for (const part of ["arm", "lamp"] as const) {
      const b = batch(part, row, 0);
      if (b) {
        b.mesh._resyncLightSources();
        samples.push(b.mesh);
      }
    }
    return samples;
  });
  /** Pieces of cameras somebody looks at, by camera. */
  const kept = new Map<string, { parts: CameraPart[]; asked: boolean }>(),
    paints = new WeakMap<Mesh, Float32Array>();
  function paintOf(mesh: Mesh) {
    let paint = paints.get(mesh);
    if (!paint) {
      const uvs = mesh.getVerticesData(VertexBuffer.UV2Kind),
        size = mesh.getTotalVertices();
      paint = new Float32Array(size * 4).fill(1);
      for (let i = 0; uvs && i < size; i++)
        paint.set(
          materials.paint(
            Math.floor(uvs[i * 2]! * STATION_PALETTE_COLUMNS),
            Math.floor(uvs[i * 2 + 1]! * STATION_TABLE_ROWS),
          ),
          i * 4,
        );
      paints.set(mesh, paint);
    }
    return paint;
  }
  /** The same list while its meshes stay, with the places of this frame. */
  function keep(id: string, parts: ReturnType<typeof group>) {
    const seen = kept.get(id);
    if (!seen) return;
    const now: [Batch | undefined, Matrix][] = [
      [parts.arm, arm],
      [parts.head, matrix],
    ];
    const drawn = now.flatMap(([b, at]) => (b ? [{ mesh: b.mesh, at }] : []));
    if (
      drawn.length !== seen.parts.length ||
      drawn.some(({ mesh }, i) => mesh !== seen.parts[i]!.mesh)
    )
      seen.parts = drawn.map(({ mesh }) => ({
        mesh,
        arm: mesh.name === "station camera arm",
        instance: new Matrix(),
        paint: paintOf(mesh),
      }));
    drawn.forEach(({ at }, i) => seen.parts[i]!.instance.copyFrom(at));
  }
  const arm = new Matrix(),
    matrix = new Matrix(),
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
    // Alpha stays at the initial 1.
    if (colour) b.colours?.set(colour, b.count * 4);
    b.count++;
  }
  return {
    /** Once per frame. Names what is drawn, for "did other meshes appear". */
    update(cameras: readonly CameraPose[], floorM: number, lod: number) {
      for (const b of batches.values()) b.count = 0;
      for (const [id, seen] of kept)
        if (seen.asked && cameras.some(({ eye }) => eye.id === id))
          seen.asked = false;
        else kept.delete(id);
      share();
      for (const { eye, yaw, lamp, fell } of cameras) {
        const own = rows.get(eye.room) ?? 0,
          row = shared.get(own) ?? own;
        let levels = byRow.get(row);
        if (!levels) byRow.set(row, (levels = []));
        const parts = (levels[lod] ??= group(row, lod));
        Quaternion.RotationAxisToRef(
          Vector3.UpReadOnly,
          turnOf(eye.wallYaw),
          turn,
        );
        Matrix.ComposeToRef(
          one,
          turn,
          place.set(eye.wallX, floorM, -eye.wallY),
          arm,
        );
        put(parts.arm, arm);
        Quaternion.RotationAxisToRef(Vector3.UpReadOnly, turnOf(yaw), turn);
        const fallen = fell === undefined ? undefined : hangs(fell);
        if (!lamp) {
          // Without power it nods down where it stopped.
          Quaternion.RotationYawPitchRollToRef(
            0,
            fallen?.pitch ?? 0.35,
            fallen?.roll ?? 0,
            hang,
          );
          turn.multiplyInPlace(hang);
        }
        Matrix.ComposeToRef(
          one,
          turn,
          place.set(
            eye.x,
            floorM + CAMERA_LENS_M - (fallen?.drop ?? 0),
            -eye.y,
          ),
          matrix,
        );
        put(parts.head, matrix);
        put(parts.lamp, matrix, lamp ?? DARK);
        keep(eye.id, parts);
      }
      let drawn = "";
      for (const [key, b] of batches) {
        b.mesh.setEnabled(b.count > 0);
        if (!b.count) continue;
        b.mesh.thinInstanceCount = b.count;
        sendThinInstances(b.mesh, "matrix", b.matrices, 16, b.count);
        if (b.colours)
          sendThinInstances(b.mesh, "color", b.colours, 4, b.count);
        drawn += `${key}x${b.count} `;
      }
      return drawn;
    },
    /** What one camera is drawn from, for its outline. Ask in every frame to
     * keep it; undefined before it is drawn again. */
    parts(id: string): readonly CameraPart[] | undefined {
      const seen = kept.get(id);
      if (seen) seen.asked = true;
      else kept.set(id, { parts: [], asked: true });
      return seen?.parts.length ? seen.parts : undefined;
    },
    dispose() {
      forget();
      for (const { mesh } of batches.values()) mesh.dispose();
      batches.clear();
      byRow.clear();
      glow?.dispose();
    },
  };
}
