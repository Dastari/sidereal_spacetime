/** Pieces of the station kit that stand in any direction, for the machines of jump gates (#248). */
import type { Point3, StationSink } from "../station/geometry";

export const add = (a: Point3, b: Point3, k = 1): Point3 => [
    a[0] + b[0] * k,
    a[1] + b[1] * k,
    a[2] + b[2] * k,
  ],
  cross = (a: Point3, b: Point3): Point3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export interface Frame {
  o: Point3;
  x: Point3;
  y: Point3;
  z: Point3;
}
export const QUAD = [0, 1, 2, 0, 2, 3];
/** The kit only turns about the vertical; this sink stands in any direction. */
export function framed(base: StationSink, f: Frame): StationSink {
  const dir = ([a, b, c]: Point3) =>
      add(add(add([0, 0, 0], f.x, a), f.y, b), f.z, c),
    pos = (p: Point3) => add(f.o, dir(p)),
    each = (list: ArrayLike<number>, turn: (p: Point3) => Point3) => {
      const out: number[] = [];
      for (let i = 0; i < list.length; i += 3)
        out.push(...turn([list[i]!, list[i + 1]!, list[i + 2]!]));
      return out;
    };
  return {
    mesh: (part) =>
      base.mesh({
        ...part,
        positions: each(part.positions, pos),
        normals: each(part.normals, dir),
      }),
    box(slot, a, b, { shade = 1 } = {}) {
      const positions: number[] = [],
        normals: number[] = [],
        indices: number[] = [];
      for (const axis of [0, 1, 2] as const)
        for (const end of [a, b]) {
          const u = (axis + 1) % 3,
            v = (axis + 2) % 3,
            n: Point3 = [0, 0, 0],
            at = positions.length / 3;
          n[axis] = end === b ? 1 : -1;
          for (const [i, j] of [
            [a, a],
            [b, a],
            [b, b],
            [a, b],
          ] as const) {
            const p: Point3 = [0, 0, 0];
            p[axis] = end[axis];
            p[u] = i[u]!;
            p[v] = j[v]!;
            positions.push(...p);
            normals.push(...n);
          }
          indices.push(
            ...(end === b ? QUAD : [0, 2, 1, 0, 3, 2]).map((k) => at + k),
          );
        }
      this.mesh({
        slot,
        positions,
        normals,
        indices,
        shades: Array<number>(24).fill(shade),
      });
    },
    // Not used by the pieces of a gate.
    plate() {},
    drum(slot, [cx, cy, cz], r, h, options = {}) {
      const { sides = 12, topRadius = r, shade = 1 } = options,
        positions: number[] = [],
        normals: number[] = [],
        indices: number[] = [];
      const face = (corners: readonly Point3[], n: Point3) => {
        const at = positions.length / 3;
        for (const p of corners) {
          positions.push(...p);
          normals.push(...n);
        }
        for (let k = 2; k < corners.length; k++)
          indices.push(at, at + k - 1, at + k);
      };
      const rim = (i: number, radius: number, z: number): Point3 => {
          const a = (i / sides) * 2 * Math.PI;
          return [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, z];
        },
        ends = Array.from({ length: sides }, (_, i) => i);
      for (const i of ends) {
        const m = ((i + 0.5) / sides) * 2 * Math.PI;
        face(
          [
            rim(i, r, cz),
            rim(i + 1, r, cz),
            rim(i + 1, topRadius, cz + h),
            rim(i, topRadius, cz + h),
          ],
          [Math.cos(m), Math.sin(m), 0],
        );
      }
      face(
        ends.map((i) => rim(i, topRadius, cz + h)),
        [0, 0, 1],
      );
      face(
        ends.map((i) => rim(-i, r, cz)),
        [0, 0, -1],
      );
      this.mesh({
        slot,
        positions,
        normals,
        indices,
        shades: Array<number>(positions.length / 3).fill(shade),
      });
    },
    lamp: (at, watts, slot, palette) =>
      base.lamp?.(pos(at), watts, slot, palette),
    glow: ({ at, u, v, ...rest }, palette) =>
      base.glow?.({ ...rest, at: pos(at), u: dir(u), v: dir(v) }, palette),
    at: (x, y, z = 0, turn = 0) =>
      framed(base, {
        o: pos([x, y, z]),
        x: dir([Math.cos(turn), Math.sin(turn), 0]),
        y: dir([-Math.sin(turn), Math.cos(turn), 0]),
        z: f.z,
      }),
  };
}
