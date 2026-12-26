/**
 * What somebody who looks at a rock may be told about its ore (#1786). A proposal: nothing uses this yet.
 * Place, size and outline of a rock are open to all. Where its ore lies has to come from a secret of the
 * server, and only this much of it leaves the server while the rock is in sight.
 */
export const ROCK_SIGHT = {
  /** The skin of a rock is told in so many squares either way. */
  squares: 12,
  /** A square shows ore from this share of its cells on. */
  share: 0.15,
} as const;

/** Per square of the skin, 1 where the first ore of the rock comes up to it: 144 bits. */
export function oreOnSkin(vein: ArrayLike<number>, n: number) {
  const { squares, share } = ROCK_SIGHT,
    ore = new Float32Array(squares * squares),
    all = new Float32Array(squares * squares);
  for (let k = 0; k < n * n; k++) {
    const at =
      Math.floor((Math.floor(k / n) * squares) / n) * squares +
      Math.floor(((k % n) * squares) / n);
    all[at]!++;
    if (vein[k] === 0) ore[at]!++;
  }
  return Uint8Array.from(ore, (some, i) => (some >= share * all[i]! ? 1 : 0));
}
/** Per cell the number of its vein, -1 for bare rock, and -2 for "not to be seen": only cells that were
 * cut and those around them are told. */
export function oreInCuts(
  vein: ArrayLike<number>,
  solid: ArrayLike<number>,
  left: ArrayLike<number>,
  n: number,
) {
  const seen = new Int8Array(n * n).fill(-2);
  for (let k = 0; k < n * n; k++) {
    if (!solid[k] || left[k]) continue;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const x = (k % n) + i,
          y = Math.floor(k / n) + j,
          to = y * n + x;
        if (x >= 0 && y >= 0 && x < n && y < n && solid[to])
          seen[to] = vein[to]!;
      }
  }
  return seen;
}
