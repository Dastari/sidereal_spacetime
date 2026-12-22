/**
 * Merged station geometry. A piece draws itself in its own metres with Z up and
 * its origin where the caller put it; the sink turns that into one mesh for a
 * whole room. Nothing here knows what a piece is.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

/** The nine paint slots of the station kit, in palette order, then the
 * two lamp colours dimmed: vertex colour does not dim a glowing surface. */
export const STATION_SLOTS = [
  "primary",
  "secondary",
  "accent",
  "trim",
  "metal",
  "dark",
  "emit_a",
  "emit_b",
  "glass",
  "emit_a_mid",
  "emit_a_low",
  "emit_b_mid",
  "emit_b_low",
] as const;
export type StationSlot = (typeof STATION_SLOTS)[number];
export type Point3 = [number, number, number];

export interface StationSink {
  /** A box between two corners. `skip` leaves out faces nobody can see. */
  box(
    slot: StationSlot,
    from: Point3,
    to: Point3,
    options?: { shade?: number; skip?: string },
  ): void;
  /** A flat polygon at one height, counter-clockwise, facing up. */
  plate(
    slot: StationSlot,
    points: readonly [number, number][],
    z: number,
    shade?: number,
  ): void;
  /** An upright column with `sides` faces. */
  drum(
    slot: StationSlot,
    center: Point3,
    radius: number,
    height: number,
    options?: { sides?: number; shade?: number; topRadius?: number },
  ): void;
  /** Ready-made triangles, for kit meshes: positions and normals in metres. */
  mesh(part: {
    slot: StationSlot;
    positions: ArrayLike<number>;
    normals: ArrayLike<number>;
    uvs?: ArrayLike<number>;
    shades?: ArrayLike<number>;
    /** Row of the paint table, when it is not the one of the room. */
    palette?: number;
    indices: ArrayLike<number>;
  }): void;
  /** The same sink with its origin moved and turned (radians, about Z). */
  at(x: number, y: number, z?: number, turn?: number): StationSink;
}

export interface StationGeometry extends StationSink {
  readonly triangles: number;
  build(name: string, scene: Scene): Mesh | undefined;
}

/** `palette` is the row of the paint table: one row for each district. */
export function createStationGeometry(palette: number): StationGeometry {
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    paints: number[] = [],
    colors: number[] = [],
    indices: number[] = [];

  function sink(ox: number, oy: number, oz: number, turn: number): StationSink {
    const c = Math.cos(turn),
      s = Math.sin(turn);
    const vertex = (
      slot: StationSlot,
      x: number,
      y: number,
      z: number,
      nx: number,
      ny: number,
      nz: number,
      u: number,
      v: number,
      shade: number,
      row = palette,
    ) => {
      // Station (x, y, up z) is (x, z, -y) in the renderer.
      positions.push(ox + x * c - y * s, oz + z, -(oy + x * s + y * c));
      normals.push(nx * c - ny * s, nz, -(nx * s + ny * c));
      uvs.push(u, v);
      paints.push(STATION_SLOTS.indexOf(slot), row);
      colors.push(shade, shade, shade, 1);
      return positions.length / 3 - 1;
    };
    /** Counter-clockwise from outside; the scene is right-handed. */
    const fan = (corners: number[]) => {
      for (let i = 2; i < corners.length; i++)
        indices.push(corners[0]!, corners[i]!, corners[i - 1]!);
    };
    const face = (
      slot: StationSlot,
      points: Point3[],
      n: Point3,
      shade: number,
    ) => {
      const [nx, ny, nz] = n;
      fan(
        points.map(([x, y, z]) =>
          vertex(
            slot,
            x,
            y,
            z,
            nx,
            ny,
            nz,
            Math.abs(nx) > 0.7 ? y : x,
            Math.abs(nz) > 0.7 ? y : z,
            shade,
          ),
        ),
      );
    };
    return {
      box(slot, [x0, y0, z0], [x1, y1, z1], { shade = 1, skip = "" } = {}) {
        // u(p) d(own) f(ront, -y) b(ack, +y) l(eft, -x) r(ight, +x)
        const faces: [string, Point3[], Point3][] = [
          [
            "u",
            [
              [x0, y0, z1],
              [x1, y0, z1],
              [x1, y1, z1],
              [x0, y1, z1],
            ],
            [0, 0, 1],
          ],
          [
            "d",
            [
              [x0, y1, z0],
              [x1, y1, z0],
              [x1, y0, z0],
              [x0, y0, z0],
            ],
            [0, 0, -1],
          ],
          [
            "f",
            [
              [x0, y0, z0],
              [x1, y0, z0],
              [x1, y0, z1],
              [x0, y0, z1],
            ],
            [0, -1, 0],
          ],
          [
            "b",
            [
              [x1, y1, z0],
              [x0, y1, z0],
              [x0, y1, z1],
              [x1, y1, z1],
            ],
            [0, 1, 0],
          ],
          [
            "l",
            [
              [x0, y1, z0],
              [x0, y0, z0],
              [x0, y0, z1],
              [x0, y1, z1],
            ],
            [-1, 0, 0],
          ],
          [
            "r",
            [
              [x1, y0, z0],
              [x1, y1, z0],
              [x1, y1, z1],
              [x1, y0, z1],
            ],
            [1, 0, 0],
          ],
        ];
        for (const [key, points, n] of faces)
          if (!skip.includes(key)) face(slot, points, n, shade);
      },
      plate(slot, points, z, shade = 1) {
        face(
          slot,
          points.map(([x, y]) => [x, y, z]),
          [0, 0, 1],
          shade,
        );
      },
      drum(slot, [x, y, z], radius, height, options = {}) {
        const { sides = 12, shade = 1, topRadius = radius } = options;
        const ring = (r: number, i: number, h: number): Point3 => [
          x + r * Math.cos((i * 2 * Math.PI) / sides),
          y + r * Math.sin((i * 2 * Math.PI) / sides),
          h,
        ];
        for (let i = 0; i < sides; i++) {
          const middle = ((i + 0.5) * 2 * Math.PI) / sides;
          face(
            slot,
            [
              ring(radius, i, z),
              ring(radius, i + 1, z),
              ring(topRadius, i + 1, z + height),
              ring(topRadius, i, z + height),
            ],
            [Math.cos(middle), Math.sin(middle), 0],
            shade,
          );
        }
        if (topRadius > 0)
          face(
            slot,
            Array.from({ length: sides }, (_, i) =>
              ring(topRadius, i, z + height),
            ),
            [0, 0, 1],
            shade,
          );
      },
      mesh(part) {
        const first = positions.length / 3;
        for (let i = 0; i < part.positions.length / 3; i++)
          vertex(
            part.slot,
            part.positions[i * 3]!,
            part.positions[i * 3 + 1]!,
            part.positions[i * 3 + 2]!,
            part.normals[i * 3]!,
            part.normals[i * 3 + 1]!,
            part.normals[i * 3 + 2]!,
            part.uvs?.[i * 2] ?? 0,
            part.uvs?.[i * 2 + 1] ?? 0,
            part.shades?.[i] ?? 1,
            part.palette,
          );
        for (let i = 0; i < part.indices.length; i += 3)
          indices.push(
            first + part.indices[i]!,
            first + part.indices[i + 2]!,
            first + part.indices[i + 1]!,
          );
      },
      at: (x, y, z = 0, by = 0) =>
        sink(ox + x * c - y * s, oy + x * s + y * c, oz + z, turn + by),
    };
  }
  return {
    ...sink(0, 0, 0, 0),
    get triangles() {
      return indices.length / 3;
    },
    build(name, scene) {
      if (!indices.length) return undefined;
      const mesh = new Mesh(name, scene),
        data = new VertexData();
      data.positions = new Float32Array(positions);
      data.normals = new Float32Array(normals);
      data.uvs = new Float32Array(uvs);
      // The second UV set picks the paint: column is the slot, row the district.
      data.uvs2 = new Float32Array(
        paints.map(
          (value, i) =>
            (value + 0.5) /
            (i % 2 ? STATION_PALETTE_ROWS : STATION_PALETTE_COLUMNS),
        ),
      );
      data.colors = new Float32Array(colors);
      data.indices =
        positions.length / 3 < 65_536
          ? new Uint16Array(indices)
          : new Uint32Array(indices);
      data.applyToMesh(mesh);
      mesh.isPickable = false;
      return mesh;
    },
  };
}
export const STATION_PALETTE_COLUMNS = 16;
export const STATION_PALETTE_ROWS = 64;
/** The first row after the districts: paint sets of the kit and furniture. */
export const STATION_PAINT_SET_ROW = 16;
