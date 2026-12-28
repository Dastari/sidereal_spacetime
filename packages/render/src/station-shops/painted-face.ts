import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

/** A small picture, its rows in the order of its texture. */
export interface FacePicture {
  size: number;
  rgba: Uint8Array;
}

/**
 * The plate of a face with its picture in the points: a face is a few blocks of colour, and as such it can
 * be part of the body instead of a draw with a texture of its own. `plate`: rectangles of four points each.
 */
export function paintedFace(
  plate: VertexData,
  { size, rgba }: FacePicture,
  /** So much lighter than its picture: a finish with some metal in it gives back less light than skin. */
  lighter = 1,
): VertexData {
  const { positions: from, normals, uvs } = plate;
  if (!from || !normals || !uvs) throw Error("A face without its places");
  const at = (x: number, y: number) => (y * size + x) * 4,
    differs = (a: number, b: number) =>
      [0, 1, 2].some((k) => rgba[a + k] !== rgba[b + k]);
  /** The lines between the dots at which any colour ends. All blocks end there, so there is no gap. */
  const lines = (line: (i: number, along: number) => number) =>
    Array.from({ length: size - 1 }, (_, i) => i + 1).filter((i) =>
      Array.from({ length: size }, (_, along) => along).some((along) =>
        differs(line(i, along), line(i - 1, along)),
      ),
    );
  const across = lines((x, y) => at(x, y)),
    up = lines((y, x) => at(x, y));
  const out = {
    positions: [] as number[],
    normals: [] as number[],
    colors: [] as number[],
    indices: [] as number[],
  };
  for (let first = 0; first < from.length / 3; first += 4) {
    const point = (i: number) =>
        [0, 1, 2].map((k) => from[(first + i) * 3 + k]!),
      place = (i: number) =>
        [0, 1].map((k) => uvs[(first + i) * 2 + k]! * size) as [number, number],
      corner = place(0),
      // The two sides that meet in its first point.
      sides = [1, 3].map((i) => ({
        point: point(i),
        place: place(i),
      }));
    const wide = sides.find((s) => Math.abs(s.place[0] - corner[0]) > 1e-4)!,
      high = sides.find((s) => s !== wide)!;
    const cuts = (k: 0 | 1, end: number, all: readonly number[]) => {
      const [low, top] = [corner[k], end].sort((a, b) => a - b) as [
        number,
        number,
      ];
      return [low, ...all.filter((c) => c > low && c < top), top];
    };
    const us = cuts(0, wide.place[0], across),
      vs = cuts(1, high.place[1], up),
      start = out.positions.length / 3,
      origin = point(0);
    const share = (value: number, k: 0 | 1, end: number) =>
      (value - corner[k]) / (end - corner[k]);
    let n = start;
    for (let y = 0; y + 1 < vs.length; y++)
      for (let x = 0; x + 1 < us.length; x++) {
        const dot = at(
          Math.min(size - 1, Math.floor((us[x]! + us[x + 1]!) / 2)),
          Math.min(size - 1, Math.floor((vs[y]! + vs[y + 1]!) / 2)),
        );
        // As a texture is read: from what a screen shows to light.
        const light = [0, 1, 2].map((k) =>
          Math.min(1, lighter * (rgba[dot + k]! / 255) ** 2.2),
        );
        for (const [u, v] of [
          [us[x]!, vs[y]!],
          [us[x + 1]!, vs[y]!],
          [us[x + 1]!, vs[y + 1]!],
          [us[x]!, vs[y + 1]!],
        ] as const) {
          const a = share(u, 0, wide.place[0]),
            b = share(v, 1, high.place[1]);
          for (let k = 0; k < 3; k++)
            out.positions.push(
              origin[k]! +
                a * (wide.point[k]! - origin[k]!) +
                b * (high.point[k]! - origin[k]!),
            );
          out.normals.push(...[0, 1, 2].map((k) => normals[first * 3 + k]!));
          out.colors.push(...light, 1);
        }
        out.indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
        n += 4;
      }
  }
  return Object.assign(new VertexData(), out);
}
