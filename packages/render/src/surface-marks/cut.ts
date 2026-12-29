/**
 * (#3024) The places of a mesh that marks lie on, cut out of its triangles in small strips. No place is cut out twice,
 * so many hits on one spot cost no more than one, and marks on glass do not add up.
 */
/** A flat round mark in the metres of the mesh. */
export interface Disc {
  at: readonly number[];
  normal: readonly number[];
  radius: number;
  reach: number;
}
/** A corner of a strip: shares of the three corners of its triangle. */
export type Corner = readonly [number, number, number];
export interface Strip {
  /** Number of the triangle. */
  triangle: number;
  corners: readonly Corner[];
}
const TILE_M = 1 / 16;
/** Marks lie on faces that look nearly the same way; a wall ends at its corner. */
const FACING = 0.35;

export function cutUnder(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  discs: readonly Disc[],
  /** Metres of the world in one of the mesh. */
  scale = 1,
): Strip[] {
  const out: Strip[] = [],
    tile = TILE_M / scale,
    over = tile * 0.01,
    boxes = discs.map(({ at, normal, radius, reach }) => {
      const half = normal.map(
        (n) => radius * Math.sqrt(Math.max(0, 1 - n * n)) + Math.abs(n) * reach,
      );
      return [
        ...half.map((h, i) => at[i]! - h),
        ...half.map((h, i) => at[i]! + h),
      ] as const;
    }),
    all = [0, 1, 2, 3, 4, 5].map((k) =>
      boxes.reduce(
        (v, box) => (k < 3 ? Math.min(v, box[k]!) : Math.max(v, box[k]!)),
        k < 3 ? Infinity : -Infinity,
      ),
    );
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i]! * 3,
      b = indices[i + 1]! * 3,
      c = indices[i + 2]! * 3;
    let near = true;
    for (let k = 0; k < 3 && near; k++) {
      const p = positions[a + k]!,
        q = positions[b + k]!,
        r = positions[c + k]!;
      near = Math.max(p, q, r) >= all[k]! && Math.min(p, q, r) <= all[k + 3]!;
    }
    if (!near) continue;
    const corner = [a, b, c].map((at) =>
        [0, 1, 2].map((k) => positions[at + k]!),
      ) as [number[], number[], number[]],
      u = corner[1].map((v, k) => v - corner[0][k]!) as [
        number,
        number,
        number,
      ],
      v = corner[2].map((v, k) => v - corner[0][k]!) as [
        number,
        number,
        number,
      ],
      face = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ],
      size = Math.hypot(...face);
    if (!size) continue;
    const under = discs.filter(({ normal }, d) => {
      const box = boxes[d]!;
      return (
        Math.abs(face.reduce((sum, n, k) => sum + n * normal[k]!, 0)) >
          FACING * size &&
        [0, 1, 2].every(
          (k) =>
            Math.max(...corner.map((p) => p[k]!)) >= box[k]! &&
            Math.min(...corner.map((p) => p[k]!)) <= box[k + 3]!,
        )
      );
    });
    if (!under.length) continue;
    // Tiles on the plane that the face looks out of.
    const steep = face.map(Math.abs),
      out3 = steep.indexOf(Math.max(...steep)),
      [s, t] = [
        [1, 2],
        [2, 0],
        [0, 1],
      ][out3] as [number, number],
      rows = new Map<number, Set<number>>();
    for (const { at, normal, radius, reach } of under) {
      const wide = radius + reach * Math.hypot(normal[s]!, normal[t]!);
      for (
        let row = Math.floor((at[t]! - wide) / tile);
        row <= Math.floor((at[t]! + wide) / tile);
        row++
      ) {
        const off = Math.max(0, row * tile - at[t]!, at[t]! - (row + 1) * tile),
          half = Math.sqrt(Math.max(0, wide * wide - off * off));
        let columns = rows.get(row);
        if (!columns) rows.set(row, (columns = new Set()));
        for (
          let column = Math.floor((at[s]! - half) / tile);
          column <= Math.floor((at[s]! + half) / tile);
          column++
        )
          columns.add(column);
      }
    }
    const flat = corner.map((p) => [p[s]!, p[t]!] as const),
      place = (q: Corner, k: 0 | 1) =>
        q[0] * flat[0]![k] + q[1] * flat[1]![k] + q[2] * flat[2]![k];
    for (const [row, columns] of rows) {
      const sorted = [...columns].sort((a, b) => a - b);
      for (let from = 0; from < sorted.length;) {
        let to = from + 1;
        while (to < sorted.length && sorted[to] === sorted[to - 1]! + 1) to++;
        let corners: Corner[] = [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ];
        for (const [axis, sign, end] of [
          [0, -1, sorted[from]! * tile - over],
          [0, 1, (sorted[to - 1]! + 1) * tile + over],
          [1, -1, row * tile - over],
          [1, 1, (row + 1) * tile + over],
        ] as const) {
          const before = corners;
          corners = [];
          for (let k = 0; k < before.length; k++) {
            const p = before[k]!,
              q = before[(k + 1) % before.length]!,
              dp = sign * (end - place(p, axis)),
              dq = sign * (end - place(q, axis));
            if (dp >= 0) corners.push(p);
            if (dp * dq < 0) {
              const w = dp / (dp - dq);
              corners.push(
                p.map((x, n) => x + (q[n]! - x) * w) as unknown as Corner,
              );
            }
          }
          if (corners.length < 3) break;
        }
        if (corners.length > 2) out.push({ triangle: i / 3, corners });
        from = to;
      }
    }
  }
  return out;
}
