/**
 * Over a chest-high obstacle: how long it takes, and where the body is on the way. The server puts
 * the body on its landing place at once and keeps this record; everybody who sees it works out the
 * same way across from it, so nothing is written while it lasts.
 */
export interface Vault {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** The obstacle on that way: metres from the start to its near and its far side, and its top. */
  nearM: number;
  farM: number;
  heightM: number;
  /** Its highest part, on the same way: the back of a couch, or all of it. Hands go there. */
  highNearM: number;
  highFarM: number;
  /** From a sprint: over in one leap on one hand. Otherwise climbed with both. */
  quick: boolean;
}

/** Points of a curve through (time, value), without overshoot, as a function of time. */
export function vaultCurve(keys: readonly (readonly [number, number])[]) {
  const slope = keys.map(([t, v], i) => {
    if (i === 0 || i === keys.length - 1) return 0;
    const [t0, v0] = keys[i - 1]!,
      [t1, v1] = keys[i + 1]!,
      a = (v - v0) / (t - t0),
      b = (v1 - v) / (t1 - t);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (t: number) => {
    let i = 1;
    while (i < keys.length - 1 && t > keys[i]![0]) i++;
    const [t0, v0] = keys[i - 1]!,
      [t1, v1] = keys[i]!,
      w = t1 - t0,
      x = Math.min(1, Math.max(0, (t - t0) / w)),
      y = x * x * (3 - 2 * x),
      m0 = slope[i - 1]! * w,
      m1 = slope[i]! * w;
    return (
      v0 + (v1 - v0) * y + m0 * x * (1 - x) * (1 - x) - m1 * x * x * (1 - x)
    );
  };
}

/** How far past the obstacle the body lands: on its feet, or running on. */
export const VAULT_LANDING_M = { climb: 0.4, leap: 0.7 } as const;

export const vaultLengthM = (v: Vault) =>
  Math.hypot(v.toX - v.fromX, v.toY - v.fromY);

/** Too thin on top to stand on, as the back of a couch: the legs swing over it. */
export const vaultSwings = (v: Vault) =>
  !v.quick && v.highFarM - v.highNearM < 0.45;
/** Too deep for one move: with a step on the top. */
export const vaultSteps = (v: Vault) =>
  !v.quick && !vaultSwings(v) && v.farM - v.nearM > 1.4;

/** Seconds from the first step to standing on the other side. */
export function vaultSeconds(v: Vault) {
  const over = v.farM - v.nearM;
  return v.quick
    ? Math.min(
        0.85 + 0.2 * Math.max(0, over - 1.3),
        Math.max(0.6, vaultLengthM(v) / 3.7),
      )
    : (vaultSwings(v) ? 0.85 : vaultSteps(v) ? 1.15 : 1.02) +
        0.15 * Math.min(2, over);
}

/** Metres along the way at a share `u` (0 to 1) of that time. */
export function vaultAlong(v: Vault, u: number): number {
  const length = vaultLengthM(v);
  if (u <= 0) return 0;
  if (u >= 1) return length;
  // A leap keeps the pace of the run.
  if (v.quick) return length * u;
  if (vaultSwings(v)) {
    // Its moves go by the way, so it waits where it rises and where it comes down.
    const up = Math.max(0.12 * length, v.nearM - 0.3),
      down = Math.min(0.88 * length, v.farM + 0.14);
    return vaultCurve([
      [0, 0],
      [0.14, up * 0.55],
      [0.34, up],
      [0.5, (up + down) / 2],
      [0.66, down],
      [0.9, down + (length - down) * 0.7],
      [1, length],
    ])(u);
  }
  if (vaultSteps(v))
    return vaultCurve([
      [0, 0],
      [0.18, Math.max(0.02, v.nearM - 0.24)],
      [0.38, v.highNearM + 0.2],
      [0.62, v.highFarM - 0.1],
      [0.78, v.farM + 0.1],
      [0.9, length - 0.05],
      [1, length],
    ])(u);
  const on = Math.min(0.28, (v.highFarM - v.highNearM) / 2);
  return vaultCurve([
    [0, 0],
    [0.16, Math.max(0, v.nearM - 0.3) * 0.7],
    [0.28, Math.max(0.02, v.nearM - 0.24)],
    [0.47, v.highNearM + on],
    [0.62, v.highFarM - on + 0.01],
    [0.74, v.farM + (length - v.farM) * 0.3],
    [0.88, v.farM + (length - v.farM) * 0.85],
    [1, length],
  ])(u);
}

/** Where the body is, `seconds` after the start. */
export function vaultPlace(v: Vault, seconds: number) {
  const u = Math.min(1, Math.max(0, seconds / vaultSeconds(v))),
    length = vaultLengthM(v) || 1,
    s = vaultAlong(v, u) / length;
  return {
    u,
    x: v.fromX + (v.toX - v.fromX) * s,
    y: v.fromY + (v.toY - v.fromY) * s,
  };
}
