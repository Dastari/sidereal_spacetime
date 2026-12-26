import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

/** The skin of a sun: about 10·n² plates with six sides (twelve with five), each with a flat top and a
 * sloped edge down to the seam it shares with its neighbours. `normal` holds the middle of the plate, so
 * that the shader moves and colours a plate as one; `uv.x` is 0 in the middle, 1 in the seam. */
export function starTiles(n: number): VertexData {
  const t = (1 + Math.sqrt(5)) / 2,
    ico = [
      [-1, t, 0],
      [1, t, 0],
      [-1, -t, 0],
      [1, -t, 0],
      [0, -1, t],
      [0, 1, t],
      [0, -1, -t],
      [0, 1, -t],
      [t, 0, -1],
      [t, 0, 1],
      [-t, 0, -1],
      [-t, 0, 1],
    ].map(([x, y, z]) => new Vector3(x, y, z).normalize()),
    faces = [
      ...[0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4],
      ...[11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8],
      ...[3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1],
    ],
    middles: Vector3[] = [],
    known = new Map<string, number>(),
    round: Vector3[][] = [];
  const middle = (p: Vector3) => {
    const key = p
      .asArray()
      .map((v) => Math.round(v * 1e5))
      .join();
    let at = known.get(key);
    if (at === undefined) {
      known.set(key, (at = middles.length));
      middles.push(p);
      round.push([]);
    }
    return at;
  };
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map((i) => ico[faces[f + i]!]!) as [
        Vector3,
        Vector3,
        Vector3,
      ],
      grid = (i: number, j: number) =>
        middle(
          a
            .scale(n - i - j)
            .add(b.scale(i))
            .add(c.scale(j))
            .normalize(),
        ),
      corner = (...ids: number[]) => {
        const p = ids
          .reduce((sum, id) => sum.add(middles[id]!), Vector3.Zero())
          .normalize();
        for (const id of ids) round[id]!.push(p);
      };
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n - i; j++) {
        corner(grid(i, j), grid(i + 1, j), grid(i, j + 1));
        if (i + j < n - 1)
          corner(grid(i + 1, j), grid(i + 1, j + 1), grid(i, j + 1));
      }
  }
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  middles.forEach((m, id) => {
    const side = Vector3.Cross(
        m,
        Math.abs(m.y) > 0.9 ? Vector3.Right() : Vector3.Up(),
      ).normalize(),
      up = Vector3.Cross(m, side),
      way = (p: Vector3) =>
        Math.atan2(Vector3.Dot(p, up), Vector3.Dot(p, side)),
      corners = round[id]!.sort((a, b) => way(a) - way(b)),
      first = positions.length / 3,
      put = (p: Vector3, edge: number) => {
        positions.push(p.x, p.y, p.z);
        normals.push(m.x, m.y, m.z);
        uvs.push(edge, (id * 0.61803398875) % 1);
      };
    put(m, 0);
    for (const c of corners) put(Vector3.Lerp(m, c, 0.8), 0.8);
    for (const c of corners) put(c, 1);
    const k = corners.length;
    for (let i = 0; i < k; i++) {
      const inner = first + 1 + i,
        next = first + 1 + ((i + 1) % k);
      indices.push(first, next, inner);
      indices.push(inner, next, next + k, inner, next + k, inner + k);
    }
  });
  const data = new VertexData();
  Object.assign(data, { positions, normals, uvs, indices });
  return data;
}
