/** Which triangles of a merged mesh hang together: the same corner, to a millimetre. */
export interface TriangleSoup {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
}
const known = new WeakMap<TriangleSoup, Int32Array>();
function piecesOf(soup: TriangleSoup): Int32Array {
  let piece = known.get(soup);
  if (piece) return piece;
  const { positions: p, indices } = soup,
    corners = new Map<string, number>(),
    up = new Int32Array(p.length / 3).fill(-1),
    top = (i: number) => {
      while (up[i] !== i) i = up[i] = up[up[i]!]!;
      return i;
    };
  for (let at = 0; at < indices.length; at++) {
    const i = indices[at]!;
    if (up[i] !== -1) continue;
    up[i] = i;
    const key = `${Math.round(p[i * 3]! * 1000)},${Math.round(p[i * 3 + 1]! * 1000)},${Math.round(p[i * 3 + 2]! * 1000)}`,
      first = corners.get(key);
    if (first === undefined) corners.set(key, i);
    else up[i] = first;
  }
  for (let i = 0; i < indices.length; i += 3)
    for (const other of [indices[i + 1]!, indices[i + 2]!])
      up[top(other)] = top(indices[i]!);
  piece = new Int32Array(indices.length / 3).map((_, t) =>
    top(indices[t * 3]!),
  );
  known.set(soup, piece);
  return piece;
}
/** The triangles of all pieces that lie for the most part in a place, whole. A wall whose foot
 * is under the floor is not torn there, and a neighbour that only reaches in stays out. */
export function wholePieces(
  soup: TriangleSoup,
  /** Whether the middle of a triangle lies in the place. */
  inside: (triangle: number) => boolean,
): number[] {
  const count = soup.indices.length / 3,
    held: number[] = [];
  for (let t = 0; t < count; t++) if (inside(t)) held.push(t);
  if (!held.length) return [];
  const piece = piecesOf(soup),
    all = new Map<number, number>(),
    here = new Map<number, number>();
  for (const id of piece) all.set(id, (all.get(id) ?? 0) + 1);
  for (const t of held) here.set(piece[t]!, (here.get(piece[t]!) ?? 0) + 1);
  const whole = new Set(
      [...here].filter(([id, n]) => n * 2 >= all.get(id)!).map(([id]) => id),
    ),
    triangles: number[] = [];
  for (let t = 0; t < count; t++) if (whole.has(piece[t]!)) triangles.push(t);
  return triangles;
}
