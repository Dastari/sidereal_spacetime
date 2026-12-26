/**
 * What somebody who looks at a rock may be told about its ore (#1786). Place, size and outline of a rock
 * are open to all. What is in it, and where, comes from a secret of the server (`rock-contents.ts`), and
 * only this much of it leaves the server while the rock is in sight.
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

const LETTERS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** The squares of the skin as 24 letters, for a row of a view. */
export function packSkin(skin: ArrayLike<number>) {
  let out = "";
  for (let k = 0; k < skin.length; k += 6) {
    let six = 0;
    for (let i = 0; i < 6; i++) if (skin[k + i]) six |= 1 << i;
    out += LETTERS[six];
  }
  return out;
}
/** No ore anywhere if this is no skin. */
export function unpackSkin(packed = "") {
  const skin = new Uint8Array(ROCK_SIGHT.squares ** 2);
  if (packed.length * 6 === skin.length)
    for (let k = 0; k < skin.length; k++)
      skin[k] = (LETTERS.indexOf(packed[Math.floor(k / 6)]!) >> (k % 6)) & 1;
  return skin;
}
/** What `oreInCuts` tells, as text: a letter for each kind of cell and how many of them follow. */
export function packOre(seen: ArrayLike<number>) {
  let out = "";
  for (let k = 0, from = 0; k < seen.length; k++)
    if (seen[k + 1] !== seen[k]) {
      out += LETTERS[seen[k]! + 2]! + (k + 1 - from);
      from = k + 1;
    }
  return out;
}
/** What a row of a view says of the ore of a massive rock. */
export const toldOre = (
  vein: ArrayLike<number>,
  { n, solid }: { n: number; solid: ArrayLike<number> },
  left: ArrayLike<number>,
) => ({
  skin: packSkin(oreOnSkin(vein, n)),
  ore: packOre(oreInCuts(vein, solid, left, n)),
});
/** Nothing is to be seen where it says nothing. */
export function unpackOre(packed = "", n: number) {
  const seen = new Int8Array(n * n).fill(-2);
  let k = 0;
  for (const [, letter, many] of packed.matchAll(/([A-Z])(\d+)/g)) {
    seen.fill(LETTERS.indexOf(letter!) - 2, k, k + Number(many));
    k += Number(many);
  }
  return seen;
}
